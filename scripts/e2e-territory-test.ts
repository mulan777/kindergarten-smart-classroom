/**
 * 第16课《占地盘》v3 整课脉络端到端自动化验证：
 * ① intro 情境开场 -> ② demo -> ③ game1 (含倒计时暂停锁屏帘校验 + 0ms本地点数同步)
 * -> ④ review1 一局回放校验 -> ⑤ lottery 抽签 + 16人平板现场签到校验
 * -> ⑥ game2 签到后免选人直进 3D 转盘棋盘 -> ⑦ review2 -> ⑧ finale 总结升华 + 报告导出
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
  kidIds: [string, string] | null,
  expectAlreadyPlaying: boolean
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

  if (expectAlreadyPlaying) {
    // 第二局签到后必须免选人直接处在 play 状态！
    assert.equal(view.match!.phase, "play", `tablet ${tablet} game 2 should jump straight into play`);
  } else {
    const k0 = kidIds![0];
    const k1 = kidIds![1];
    view = await act({ type: "pick_kid", side: 0, kidId: k0 });
    view = await act({ type: "pick_kid", side: 1, kidId: k1 });
    assert.equal(view.match!.phase, "play");
  }

  let guard = 0;
  while (view.match!.phase !== "finished" && guard < 120) {
    guard += 1;
    const maxR = view.match!.config.maxRoll;
    const localR0 = 1 + ((tablet + guard) % maxR);
    view = await act({ type: "roll", bySide: 0, forcedValue: localR0 });
    seenRolls.add(view.match!.rollerValue!);
    const take0 = localR0;
    for (let i = 0; i < take0; i += 1) {
      view = await act({ type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } });
    }

    const localR1 = 1 + ((tablet * 3 + guard * 2 + 1) % maxR);
    view = await act({ type: "roll", bySide: 1, forcedValue: localR1 });
    seenRolls.add(view.match!.rollerValue!);
    const take1 = localR1;
    for (let i = 0; i < take1; i += 1) {
      view = await act({ type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: i } });
    }

    if (take0 === take1) {
      for (let i = take0 - 1; i >= 0; i -= 1) {
        view = await act({ type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "dish" } });
        view = await act({ type: "move_peg", side: 1, from: { zone: "stick", index: i }, to: { zone: "dish" } });
      }
    } else {
      const winSide: 0 | 1 = take0 > take1 ? 0 : 1;
      const loseSide: 0 | 1 = winSide === 0 ? 1 : 0;
      const winCnt = winSide === 0 ? take0 : take1;
      const loseCnt = loseSide === 0 ? take0 : take1;

      for (let i = 0; i < winCnt; i += 1) {
        if (view.match!.phase === "finished") break;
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
      for (let i = loseCnt - 1; i >= 0; i -= 1) {
        if (view.match!.phase === "finished") break;
        view = await act({ type: "move_peg", side: loseSide, from: { zone: "stick", index: i }, to: { zone: "dish" } });
      }
    }
  }

  assert.equal(view.match!.phase, "finished");
  const snap = replayBoardAt(view.match!, view.match!.timeline.length);
  assert.equal(snap.plantedCount[0], plantedOf(view.match!.sides[0]));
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
  assert.equal(resetRes.lesson.pegsPerSide, 20);
  assert.equal(resetRes.lesson.stage, "intro");

  // 8 台预置平板依次锁定 1..8 号
  await Promise.all(
    tablets.map(async (sock, i) => {
      const r = await emitAck<{ ok: boolean; view: TabletView }>(sock, "tablet:join", {
        tablet: i + 1,
        deviceId: `preset_tab_${i + 1}`
      });
      assert.equal(r.ok, true);
    })
  );

  // 防撞校验
  const clashTab = await emitAck<{ ok: boolean; code?: string }>(intruder, "tablet:join", {
    tablet: 1,
    deviceId: "other_dev_99"
  });
  assert.equal(clashTab.ok, false);
  assert.equal(clashTab.code, "TABLET_OCCUPIED");

  // 环节 ② 示范 -> 环节 ③ 第一局 + 倒计时测试
  await emitAck(teacher, "teacher:set_stage", { stage: "demo" });
  const g1 = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:start_game", { gameNo: 1 });
  const kids = g1.lesson.kids;

  // 启动倒计时 -> 暂停锁屏（校验锁屏期间学生无法操作）-> 恢复计时
  await emitAck(teacher, "teacher:timer_action", { action: { type: "start" } });
  const pausedRes = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:timer_action", {
    action: { type: "pause" }
  });
  assert.equal(pausedRes.lesson.timer.curtain, "paused");
  const blockedDuringCurtain = await emitAck<{ ok: boolean; error?: string }>(tablets[0], "tablet:action", {
    tablet: 1,
    action: { type: "pick_kid", side: 0, kidId: kids[0].id }
  });
  assert.equal(blockedDuringCurtain.ok, false);

  const resumedRes = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:timer_action", {
    action: { type: "resume" }
  });
  assert.equal(resumedRes.lesson.timer.curtain, "none");

  // 8 台平板完成第一局
  const g1Rolls = await Promise.all(
    tablets.map((sock, i) => playTabletMatch(sock, i + 1, [kids[i * 2].id, kids[i * 2 + 1].id], false))
  );
  const allG1 = new Set(g1Rolls.flatMap((s) => [...s]));
  assert(!allG1.has(7));

  // 倒计时收屏 -> 环节 ④ 一局回放解析
  const timeup1 = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:timer_action", {
    action: { type: "timeup_curtain" }
  });
  assert.equal(timeup1.lesson.timer.curtain, "timeup");
  const rev1 = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:set_stage", { stage: "review1" });
  assert.equal(rev1.lesson.archive.game1.length, 8);

  // 环节 ⑤ 3D 抽签 + 16 位孩子在各自平板现场签到！
  const lot = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:draw_lottery");
  assert.equal(lot.lesson.lottery?.pairs.length, 8);
  await Promise.all(
    tablets.map(async (sock, i) => {
      await emitAck(sock, "tablet:lottery_checkin", { tablet: i + 1, side: 0, checked: true });
      await emitAck(sock, "tablet:lottery_checkin", { tablet: i + 1, side: 1, checked: true });
    })
  );
  const stateAfterCheckin = await fetch(`${BASE}/territory/state`).then((r) => r.json());
  const checkedCount = (stateAfterCheckin.lesson.lottery.pairs as Array<{ checkedIn: [boolean, boolean] }>).reduce(
    (acc, p) => acc + Number(p.checkedIn[0]) + Number(p.checkedIn[1]),
    0
  );
  assert.equal(checkedCount, 16, "all 16 kids should be checked in on lottery cards");

  // 环节 ⑥ 第二局：免选人直进 3D 1-7 转盘棋盘 + 自动启动倒计时
  const g2 = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:start_game", {
    gameNo: 2,
    autoStartTimer: true
  });
  assert.equal(g2.lesson.timer.status, "running");
  const g2Rolls = await Promise.all(tablets.map((sock, i) => playTabletMatch(sock, i + 1, null, true)));
  const allG2 = new Set(g2Rolls.flatMap((s) => [...s]));
  assert(allG2.has(7));

  // 环节 ⑦ 二局回放 -> 环节 ⑧ 总结升华
  const rev2 = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:set_stage", { stage: "review2" });
  assert.equal(rev2.lesson.archive.game2.length, 8);
  const fin = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:set_stage", { stage: "finale" });
  assert.equal(fin.lesson.stage, "finale");

  // 验证网页原生无边框开场动效静态资源全部 200 OK
  for (const media of ["scene1.webp", "scene2.webp", "scene3.webp", "scene4.webp", "s1_a.mp3", "s4_a.mp3"]) {
    const r = await fetch(`${BASE}/territory/intro-media/${media}`);
    assert.equal(r.status, 200, `intro-media ${media} should return 200`);
    const buf = await r.arrayBuffer();
    assert(buf.byteLength > 5000, `intro-media ${media} should be non-empty`);
  }

  // 验证管理端「清除所有记录」：彻底清空一局/二局对局、归档回放与抽签，保留16位名单与20颗配置，并使线上保持净空待上课状态
  const cleared = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:clear_records", {});
  assert.equal(cleared.ok, true);
  assert.equal(Object.keys(cleared.lesson.matches).length, 0);
  assert.equal(cleared.lesson.archive.game1.length, 0);
  assert.equal(cleared.lesson.archive.game2.length, 0);
  assert.equal(cleared.lesson.lottery, null);
  assert.equal(cleared.lesson.reviewFocus, null);
  assert.equal(cleared.lesson.kids.length, 16);
  assert.equal(cleared.lesson.pegsPerSide, 20);
  assert.equal(cleared.lesson.stage, "intro");

  intruder.disconnect();
  teacher.disconnect();
  tablets.forEach((s) => s.disconnect());
  console.log(
    `[E2E v4 PASS] ${BASE} | borderless intro-media OK | 8-stage flow | clear_records verified | G1=${[...allG1].sort().join(",")} | G2=${[...allG2].sort().join(",")}`
  );
}

main().catch((err) => {
  console.error("[E2E v3 FAIL]", err);
  process.exit(1);
});
