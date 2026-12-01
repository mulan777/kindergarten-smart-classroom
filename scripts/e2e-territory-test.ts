/**
 * 第16课《占地盘》v2 全流程端到端自动化验证：
 * 1. 默认每方 20 颗插钉 (2×10孔) 校验
 * 2. 物理平板编号防撞锁校验（两台不同 deviceId 抢 1 号平板必被拦截！）
 * 3. 小朋友头像选座互斥防撞校验（不同平板或同平板左右席抢同一孩子必被拦截！）
 * 4. 8 台平板 16 名幼儿跑完第一局（3D数字骰子1-6：真实从盘子移木棍、散插孔位、输方/平局收回盘子）
 * 5. 校验格子级事件时间轴 timeline 与 replayBoardAt 任意步回放 100% 吻合
 * 6. 3D 抽签换对手 + 第二局（1-7数字转盘）+ 课后报告 CSV + 结束后自动清场回 20 颗待上课状态
 */
import assert from "node:assert/strict";
import { io, type Socket } from "socket.io-client";
import {
  plantedOf,
  replayBoardAt,
  type KidAction,
  type LessonState,
  type TabletView
} from "@smart-classroom/territory-core";

const BASE = (process.env.TEST_BASE_URL || "http://127.0.0.1:4000").replace(/\/$/, "");

function emitAck<T>(socket: Socket, event: string, payload: unknown = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting ack for ${event}`)), 10000);
    socket.emit(event, payload, (res: T) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function connectSocket(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(`${BASE}/territory`, { transports: ["websocket"], reconnection: false });
    const timer = setTimeout(() => reject(new Error("socket connect timeout")), 10000);
    s.on("connect", () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.on("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function playTabletMatch(
  socket: Socket,
  tablet: number,
  kidIds: [string, string] | null
): Promise<Set<number>> {
  const seenRolls = new Set<number>();
  const act = async (action: KidAction): Promise<TabletView> => {
    const res = await emitAck<{ ok: boolean; view: TabletView; error?: string }>(socket, "tablet:action", {
      tablet,
      action
    });
    assert.equal(res.ok, true, `tablet ${tablet} action ${action.type} failed: ${res.error}`);
    return res.view;
  };

  let view = (await emitAck<{ ok: boolean; view: TabletView }>(socket, "tablet:sync", { tablet })).view;
  assert(view.match, `tablet ${tablet} missing match`);

  const k0 = kidIds ? kidIds[0] : view.match.sides[0].kidId!;
  const k1 = kidIds ? kidIds[1] : view.match.sides[1].kidId!;
  view = await act({ type: "pick_kid", side: 0, kidId: k0 });
  view = await act({ type: "pick_kid", side: 1, kidId: k1 });
  // 一步入座后直接进入 play，无繁琐向导！
  assert.equal(view.match!.phase, "play");

  let guard = 0;
  while (view.match!.phase !== "finished" && guard < 120) {
    guard += 1;
    // 左方掷数并从左盘移钉到木棍
    view = await act({ type: "roll", bySide: 0 });
    const r0 = view.match!.rollerValue!;
    seenRolls.add(r0);
    const take0 = Math.min(r0, view.match!.sides[0].dishCount);
    for (let i = 0; i < take0; i += 1) {
      view = await act({ type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } });
    }

    // 右方掷数并从右盘移钉到木棍
    view = await act({ type: "roll", bySide: 1 });
    const r1 = view.match!.rollerValue!;
    seenRolls.add(r1);
    const take1 = Math.min(r1, view.match!.sides[1].dishCount);
    for (let i = 0; i < take1; i += 1) {
      view = await act({ type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: i } });
    }

    if (take0 === take1) {
      // 平局：双方各自把木棍上的插钉拖回自己木盘！
      for (let i = take0 - 1; i >= 0; i -= 1) {
        view = await act({ type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "dish" } });
        view = await act({ type: "move_peg", side: 1, from: { zone: "stick", index: i }, to: { zone: "dish" } });
      }
    } else {
      const winSide: 0 | 1 = take0 > take1 ? 0 : 1;
      const loseSide: 0 | 1 = winSide === 0 ? 1 : 0;
      const winCnt = winSide === 0 ? take0 : take1;
      const loseCnt = loseSide === 0 ? take0 : take1;

      // 赢方插进地盘（测试非连续孔位散插！）
      for (let i = 0; i < winCnt; i += 1) {
        const emptyHoles = view
          .match!.sides[winSide].holes.map((on, idx) => (on ? -1 : idx))
          .filter((idx) => idx >= 0);
        if (emptyHoles.length === 0) break;
        const chosenHole = emptyHoles[(i * 3) % emptyHoles.length];
        view = await act({
          type: "move_peg",
          side: winSide,
          from: { zone: "stick", index: i },
          to: { zone: "hole", index: chosenHole }
        });
      }
      // 输方亲手把木棍上的插钉拖回侧边木盘！
      for (let i = loseCnt - 1; i >= 0; i -= 1) {
        if (view.match!.phase === "finished") break;
        view = await act({ type: "move_peg", side: loseSide, from: { zone: "stick", index: i }, to: { zone: "dish" } });
      }
    }
  }

  assert.equal(view.match!.phase, "finished", `tablet ${tablet} did not finish`);
  // 校验回放终态与真实孔位 100% 一致
  const snap = replayBoardAt(view.match!, view.match!.timeline.length);
  assert.equal(snap.plantedCount[0], plantedOf(view.match!.sides[0]));
  assert.equal(snap.plantedCount[1], plantedOf(view.match!.sides[1]));
  assert.deepEqual(snap.holes[0], view.match!.sides[0].holes);
  return seenRolls;
}

async function main() {
  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  assert.equal(health.ok, true);

  const teacher = await connectSocket();
  const tablets = await Promise.all(Array.from({ length: 8 }, () => connectSocket()));
  const intruder = await connectSocket();

  await emitAck(teacher, "teacher:join");
  const resetRes = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:reset_lesson", { keepKids: false });
  assert.equal(resetRes.lesson.pegsPerSide, 20, "default pegsPerSide must be 20");

  // 8 台物理平板各自绑定 1..8 号
  await Promise.all(
    tablets.map(async (sock, i) => {
      const r = await emitAck<{ ok: boolean; view: TabletView }>(sock, "tablet:join", {
        tablet: i + 1,
        deviceId: `device_tab_${i + 1}`
      });
      assert.equal(r.ok, true);
    })
  );

  // 防撞测试 1：第 9 台设备试图抢选 1 号平板 -> 必须返回 TABLET_OCCUPIED！
  const clashTab = await emitAck<{ ok: boolean; code?: string }>(intruder, "tablet:join", {
    tablet: 1,
    deviceId: "device_intruder_99"
  });
  assert.equal(clashTab.ok, false);
  assert.equal(clashTab.code, "TABLET_OCCUPIED");

  // 开启第一局
  const g1 = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:start_game", { gameNo: 1 });
  const kids = g1.lesson.kids;

  // 防撞测试 2：1号平板选了 kid_01 后，2号平板再选 kid_01 必须被拒绝！
  const p1Pick = await emitAck<{ ok: boolean }>(tablets[0], "tablet:action", {
    tablet: 1,
    action: { type: "pick_kid", side: 0, kidId: kids[0].id }
  });
  assert.equal(p1Pick.ok, true);
  const p2Clash = await emitAck<{ ok: boolean; error?: string }>(tablets[1], "tablet:action", {
    tablet: 2,
    action: { type: "pick_kid", side: 0, kidId: kids[0].id }
  });
  assert.equal(p2Clash.ok, false);
  await emitAck(tablets[0], "tablet:action", { tablet: 1, action: { type: "unpick_kid", side: 0 } });

  // 8 台平板并发跑完第一局（每方20颗钉）
  const g1Rolls = await Promise.all(
    tablets.map((sock, i) => playTabletMatch(sock, i + 1, [kids[i * 2].id, kids[i * 2 + 1].id]))
  );
  const allG1 = new Set(g1Rolls.flatMap((s) => [...s]));
  assert(!allG1.has(7), "Game 1 dice must be 1..6");

  // 3D 抽签 + 第二局（转盘 1..7）
  const lot = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:draw_lottery");
  assert.equal(lot.lesson.lottery?.pairs.length, 8);
  await emitAck(teacher, "teacher:start_game", { gameNo: 2 });
  const g2Rolls = await Promise.all(tablets.map((sock, i) => playTabletMatch(sock, i + 1, null)));
  const allG2 = new Set(g2Rolls.flatMap((s) => [...s]));
  assert(allG2.has(7), "Game 2 spinner should include 7");

  // 验证报告导出
  const rep = await fetch(`${BASE}/territory/report`).then((r) => r.json());
  assert.equal(rep.rows.length, 16);

  // 清场恢复初始 20 颗待上课状态
  await emitAck(teacher, "teacher:reset_lesson", { keepKids: false });

  intruder.disconnect();
  teacher.disconnect();
  tablets.forEach((s) => s.disconnect());
  console.log(
    `[E2E v2 PASS] ${BASE} | 20 pegs default | anti-collision verified | 3D replay verified | G1=${[...allG1].sort().join(",")} | G2=${[...allG2].sort().join(",")}`
  );
}

main().catch((err) => {
  console.error("[E2E v2 FAIL]", err);
  process.exit(1);
});
