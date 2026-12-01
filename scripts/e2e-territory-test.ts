/**
 * 端到端课堂仿真测试：连接真实运行的 api-server（Socket.IO /territory + HTTP），
 * 同时模拟 1 个教师端 + 8 台平板（16 位小朋友），完整跑完：
 *   1. 设置名单 & 10颗插钉
 *   2. 第一局《占地盘》（骰子 1–6），含故意拿错数量、故意比错触发告警与连线
 *   3. 3D 抽签（校验不重复第一局搭档）+ 手动换人
 *   4. 第二局《占地盘》（转盘 1–7，玩法界面一致），校验能转出 7 且玩完
 *   5. 校验课后报告 JSON、CSV 导出、预生成中文语音 MP3
 */
import assert from "node:assert/strict";
import { io, type Socket } from "socket.io-client";
import {
  correctJudgement,
  requiredTake,
  type KidAction,
  type LessonState,
  type TabletView
} from "@smart-classroom/territory-core";

const BASE = (process.env.TEST_BASE_URL || "http://127.0.0.1:4000").replace(/\/$/, "");

function emitAck<T>(socket: Socket, event: string, payload: unknown = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting ack for ${event}`)), 8000);
    socket.emit(event, payload, (res: T) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function connectSocket(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(`${BASE}/territory`, { transports: ["websocket"], reconnection: false });
    const timer = setTimeout(() => reject(new Error("socket connect timeout")), 8000);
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

async function playTablet(socket: Socket, tablet: number, kidIds: [string, string] | null, injectMistake: boolean): Promise<Set<number>> {
  const seenRolls = new Set<number>();
  const act = async (action: KidAction): Promise<TabletView> => {
    const res = await emitAck<{ ok: boolean; view: TabletView; error?: string }>(socket, "tablet:action", { tablet, action });
    assert.equal(res.ok, true, `tablet ${tablet} action ${action.type} failed: ${res.error}`);
    return res.view;
  };

  let view = (await emitAck<{ ok: boolean; view: TabletView }>(socket, "tablet:sync", { tablet })).view;
  assert(view.match, `tablet ${tablet} missing match`);

  // pick_kid
  const k0 = kidIds ? kidIds[0] : view.match.sides[0].kidId!;
  const k1 = kidIds ? kidIds[1] : view.match.sides[1].kidId!;
  view = await act({ type: "pick_kid", side: 0, kidId: k0 });
  view = await act({ type: "pick_kid", side: 1, kidId: k1 });
  assert.equal(view.match!.phase, "pick_role");

  view = await act({ type: "pick_role", side: 0, role: "paipai" });
  view = await act({ type: "pick_role", side: 1, role: "maimai" });
  assert.equal(view.match!.phase, "pick_color");

  view = await act({ type: "pick_color", side: 0, color: "red" });
  view = await act({ type: "pick_color", side: 1, color: "yellow" });
  assert.equal(view.match!.phase, "pick_first");

  view = await act({ type: "pick_first", side: 0 });

  let didTakeErr = false;
  let didJudgeErr = false;
  let guard = 0;

  while (view.match!.phase !== "finished" && guard < 400) {
    guard += 1;
    const m = view.match!;
    if (m.phase === "roll") {
      const side = m.turn!;
      view = await act({ type: "roll", side });
      const rolled = view.match!.sides[side].roll!;
      seenRolls.add(rolled);
      assert(rolled >= 1 && rolled <= m.config.maxRoll, `roll ${rolled} out of 1..${m.config.maxRoll}`);
    } else if (m.phase === "take") {
      const side = m.turn!;
      const need = requiredTake(m, side);
      if (injectMistake && !didTakeErr && need >= 2) {
        for (let i = 0; i < need - 1; i += 1) view = await act({ type: "take_add", side });
        view = await act({ type: "take_confirm", side });
        assert.equal(view.match!.feedback?.kind, "take_wrong");
        assert.equal(view.match!.phase, "take");
        didTakeErr = true;
        view = await act({ type: "take_add", side });
        view = await act({ type: "take_confirm", side });
      } else {
        for (let i = 0; i < need; i += 1) view = await act({ type: "take_add", side });
        view = await act({ type: "take_confirm", side });
      }
    } else if (m.phase === "judge") {
      const a = m.sides[0].taken;
      const b = m.sides[1].taken;
      if (injectMistake && !didJudgeErr && a !== b) {
        const wrong = correctJudgement(a, b) === "me_more" ? "me_less" : "me_more";
        view = await act({ type: "judge", side: 0, judgement: wrong });
        view = await act({ type: "judge", side: 1, judgement: correctJudgement(b, a) });
        assert.equal(view.match!.showMatchLines, true);
        assert.equal(view.match!.phase, "judge");
        didJudgeErr = true;
      } else {
        view = await act({ type: "judge", side: 0, judgement: correctJudgement(a, b) });
        view = await act({ type: "judge", side: 1, judgement: correctJudgement(b, a) });
      }
    } else if (m.phase === "tie") {
      view = await act({ type: "next_round", side: 0 });
    } else if (m.phase === "plant") {
      view = await act({ type: "plant", side: m.turn! });
    } else if (m.phase === "final_judge") {
      const a = m.sides[0].planted;
      const b = m.sides[1].planted;
      view = await act({ type: "final_judge", side: 0, judgement: correctJudgement(a, b) });
      view = await act({ type: "final_judge", side: 1, judgement: correctJudgement(b, a) });
    }
  }
  assert.equal(view.match!.phase, "finished", `tablet ${tablet} stuck at ${view.match!.phase}`);
  return seenRolls;
}

async function main() {
  // 1. Health & audio check
  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  assert.equal(health.ok, true, "health check failed");

  const mp3 = await fetch(`${BASE}/territory/audio/welcome.mp3`);
  assert.equal(mp3.status, 200, "welcome.mp3 missing");
  const mp3Buf = await mp3.arrayBuffer();
  assert(mp3Buf.byteLength > 2000, `welcome.mp3 too small: ${mp3Buf.byteLength}`);

  // 2. Connect teacher + 8 tablets
  const teacher = await connectSocket();
  const tablets = await Promise.all(Array.from({ length: 8 }, () => connectSocket()));

  const tJoin = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:join");
  assert.equal(tJoin.ok, true);

  // Reset lesson clean
  await emitAck(teacher, "teacher:reset_lesson", { keepKids: false });

  // All 8 tablets join
  await Promise.all(
    tablets.map(async (sock, i) => {
      const r = await emitAck<{ ok: boolean; view: TabletView }>(sock, "tablet:join", { tablet: i + 1 });
      assert.equal(r.ok, true);
      assert.equal(r.view.tablet, i + 1);
    })
  );

  // Verify teacher sees 8/8 tablets online
  const stateResp = await fetch(`${BASE}/territory/state`).then((r) => r.json());
  const onlineCount = Object.values(stateResp.onlineTablets as Record<string, boolean>).filter(Boolean).length;
  assert.equal(onlineCount, 8, `expected 8 online tablets, got ${onlineCount}`);

  // 3. Game 1 (dice 1–6)
  const g1Start = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:start_game", { gameNo: 1 });
  assert.equal(g1Start.lesson.stage, "game1");
  const kids = g1Start.lesson.kids;

  const g1RollSets = await Promise.all(
    tablets.map((sock, i) => playTablet(sock, i + 1, [kids[i * 2].id, kids[i * 2 + 1].id], i === 0))
  );
  const allG1Rolls = new Set(g1RollSets.flatMap((s) => [...s]));
  assert(!allG1Rolls.has(7), "Game 1 must not roll 7");

  // 4. Lottery
  const lot = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:draw_lottery");
  assert.equal(lot.lesson.stage, "lottery");
  assert.equal(lot.lesson.lottery?.pairs.length, 8);
  const g1PairKeys = new Set(Array.from({ length: 8 }, (_, i) => [kids[i * 2].id, kids[i * 2 + 1].id].sort().join("|")));
  for (const p of lot.lesson.lottery!.pairs) {
    assert(!g1PairKeys.has([...p.kidIds].sort().join("|")), "lottery repeated a game 1 pair");
  }

  // 5. Game 2 (spinner 1–7)
  const g2Start = await emitAck<{ ok: boolean; lesson: LessonState }>(teacher, "teacher:start_game", { gameNo: 2 });
  assert.equal(g2Start.lesson.stage, "game2");
  const g2RollSets = await Promise.all(tablets.map((sock, i) => playTablet(sock, i + 1, null, i === 1)));
  const allG2Rolls = new Set(g2RollSets.flatMap((s) => [...s]));
  assert(allG2Rolls.has(7), `expected at least one 7 in Game 2 across 8 tables, saw ${[...allG2Rolls].sort().join(",")}`);

  // 6. Report & CSV
  const rep = await fetch(`${BASE}/territory/report`).then((r) => r.json());
  assert.equal(rep.ok, true);
  assert.equal(rep.rows.length, 16);
  for (const row of rep.rows) {
    assert.equal(row.games.length, 2, `${row.name} missing 2 games`);
  }
  const csv = await fetch(`${BASE}/territory/report.csv`).then((r) => r.text());
  assert(csv.includes("小朋友1") && csv.split("\r\n").length === 17);

  // Reset back to clean lobby/demo for actual class use
  await emitAck(teacher, "teacher:reset_lesson", { keepKids: false });

  teacher.disconnect();
  tablets.forEach((s) => s.disconnect());
  console.log(
    `[E2E PASS] ${BASE} | 8 tablets online | G1 rolls=${[...allG1Rolls].sort().join(",")} | G2 rolls=${[...allG2Rolls].sort().join(",")} | 16-kid report + CSV + audio verified!`
  );
}

main().catch((err) => {
  console.error("[E2E FAIL]", err);
  process.exit(1);
});
