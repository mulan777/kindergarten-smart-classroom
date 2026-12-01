import assert from "node:assert/strict";
import {
  buildReport,
  checkIdle,
  correctJudgement,
  createLesson,
  drawLottery,
  game1Partners,
  kidIdsOnOtherTablets,
  reduceMatch,
  reportCsv,
  requiredTake,
  startGame,
  swapLotteryKids,
  type MatchAction,
  type MatchState,
  type SideIndex
} from "./index";

function makeRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function runAction(
  state: MatchState,
  action: MatchAction,
  kids: ReturnType<typeof createLesson>["kids"],
  rng: () => number,
  now: number,
  takenElsewhere?: Set<string>
): MatchState {
  const res = reduceMatch(state, action, { now, rng, kids, kidIdsTakenElsewhere: takenElsewhere });
  assert.equal(res.error, undefined, `unexpected error for ${action.type}: ${res.error}`);
  return res.state;
}

function playToFinish(
  initial: MatchState,
  kids: ReturnType<typeof createLesson>["kids"],
  rng: () => number,
  injectMistakes: boolean
): { state: MatchState; seenRolls: Set<number> } {
  let m = initial;
  let now = initial.startedAt + 1000;
  const seenRolls = new Set<number>();

  if (m.phase === "pick_kid") {
    const k0 = m.sides[0].kidId;
    const k1 = m.sides[1].kidId;
    assert(k0 && k1, "kids should be set before playToFinish");
    m = runAction(m, { type: "pick_kid", side: 0, kidId: k0 }, kids, rng, now++);
    m = runAction(m, { type: "pick_kid", side: 1, kidId: k1 }, kids, rng, now++);
  }
  assert.equal(m.phase, "pick_role");
  m = runAction(m, { type: "pick_role", side: 0, role: "paipai" }, kids, rng, now++);
  // Conflict check
  const conflict = reduceMatch(m, { type: "pick_role", side: 1, role: "paipai" }, { now: now++, rng, kids });
  assert(conflict.error, "role conflict should fail");
  m = runAction(m, { type: "pick_role", side: 1, role: "maimai" }, kids, rng, now++);

  assert.equal(m.phase, "pick_color");
  m = runAction(m, { type: "pick_color", side: 0, color: "red" }, kids, rng, now++);
  const cConflict = reduceMatch(m, { type: "pick_color", side: 1, color: "red" }, { now: now++, rng, kids });
  assert(cConflict.error, "color conflict should fail");
  m = runAction(m, { type: "pick_color", side: 1, color: "yellow" }, kids, rng, now++);

  assert.equal(m.phase, "pick_first");
  m = runAction(m, { type: "pick_first", side: 0 }, kids, rng, now++);

  let safety = 0;
  let didTakeMistake = false;
  let didJudgeMistake = false;

  while (m.phase !== "finished" && safety < 400) {
    safety += 1;
    if (m.phase === "roll") {
      const side = m.turn!;
      m = runAction(m, { type: "roll", side }, kids, rng, now++);
      seenRolls.add(m.sides[side].roll!);
      assert(m.sides[side].roll! >= 1 && m.sides[side].roll! <= m.config.maxRoll);
    } else if (m.phase === "take") {
      const side = m.turn!;
      const need = requiredTake(m, side);
      if (injectMistakes && !didTakeMistake && need >= 2) {
        // intentionally take 1 less and confirm -> must fail with feedback take_wrong
        for (let i = 0; i < need - 1; i += 1) m = runAction(m, { type: "take_add", side }, kids, rng, now++);
        m = runAction(m, { type: "take_confirm", side }, kids, rng, now++);
        assert.equal(m.phase, "take");
        assert.equal(m.feedback?.kind, "take_wrong");
        assert.equal(m.sides[side].stats.takeWrong, 1);
        didTakeMistake = true;
        // add the missing peg and confirm
        m = runAction(m, { type: "take_add", side }, kids, rng, now++);
        m = runAction(m, { type: "take_confirm", side }, kids, rng, now++);
      } else {
        for (let i = 0; i < need; i += 1) m = runAction(m, { type: "take_add", side }, kids, rng, now++);
        m = runAction(m, { type: "take_confirm", side }, kids, rng, now++);
      }
    } else if (m.phase === "judge") {
      const a = m.sides[0].taken;
      const b = m.sides[1].taken;
      if (injectMistakes && !didJudgeMistake && a !== b) {
        // side 0 answers wrong on first try -> showMatchLines becomes true and stays in judge
        const wrong = correctJudgement(a, b) === "me_more" ? "me_less" : "me_more";
        m = runAction(m, { type: "judge", side: 0, judgement: wrong }, kids, rng, now++);
        m = runAction(m, { type: "judge", side: 1, judgement: correctJudgement(b, a) }, kids, rng, now++);
        assert.equal(m.phase, "judge");
        assert.equal(m.showMatchLines, true);
        assert.equal(m.feedback?.kind, "judge_wrong");
        didJudgeMistake = true;
      } else {
        m = runAction(m, { type: "judge", side: 0, judgement: correctJudgement(a, b) }, kids, rng, now++);
        m = runAction(m, { type: "judge", side: 1, judgement: correctJudgement(b, a) }, kids, rng, now++);
      }
    } else if (m.phase === "tie") {
      m = runAction(m, { type: "next_round", side: 0 }, kids, rng, now++);
    } else if (m.phase === "plant") {
      const side = m.turn!;
      m = runAction(m, { type: "plant", side }, kids, rng, now++);
    } else if (m.phase === "final_judge") {
      const a = m.sides[0].planted;
      const b = m.sides[1].planted;
      m = runAction(m, { type: "final_judge", side: 0, judgement: correctJudgement(a, b) }, kids, rng, now++);
      m = runAction(m, { type: "final_judge", side: 1, judgement: correctJudgement(b, a) }, kids, rng, now++);
    }
  }
  assert.equal(m.phase, "finished", `match did not finish in 400 steps (phase=${m.phase})`);
  assert(
    m.sides[0].planted === m.config.pegsPerSide || m.sides[1].planted === m.config.pegsPerSide,
    "one side should reach pegsPerSide"
  );
  return { state: m, seenRolls };
}

// === Full 16-kid, 8-tablet, 2-game classroom simulation ===
const rng = makeRng(20261201);
let now = 1_700_000_000_000;
let lesson = createLesson(now);

// Game 1 (dice 1-6)
lesson = startGame(lesson, 1, (now += 1000));
assert.equal(lesson.stage, "game1");
assert.equal(Object.keys(lesson.matches).length, 8);

const g1Rolls = new Set<number>();
for (let t = 1; t <= 8; t += 1) {
  let m = lesson.matches[t];
  assert.equal(m.config.roller, "dice");
  assert.equal(m.config.maxRoll, 6);
  const k0 = lesson.kids[(t - 1) * 2].id;
  const k1 = lesson.kids[(t - 1) * 2 + 1].id;
  const elsewhere = kidIdsOnOtherTablets(lesson, t);
  if (t === 2) {
    // verify cross-tablet uniqueness check
    const dup = reduceMatch(m, { type: "pick_kid", side: 0, kidId: lesson.kids[0].id }, { now: now++, rng, kids: lesson.kids, kidIdsTakenElsewhere: elsewhere });
    assert(dup.error, "duplicate kid on another tablet should be rejected");
  }
  m = runAction(m, { type: "pick_kid", side: 0, kidId: k0 }, lesson.kids, rng, now++, elsewhere);
  m = runAction(m, { type: "pick_kid", side: 1, kidId: k1 }, lesson.kids, rng, now++, elsewhere);
  const { state: done, seenRolls } = playToFinish(m, lesson.kids, rng, t === 1);
  for (const r of seenRolls) g1Rolls.add(r);
  lesson.matches[t] = done;
}
assert(!g1Rolls.has(7), "Game 1 dice should never roll 7");
assert(g1Rolls.has(1) && g1Rolls.has(6), "Game 1 should cover 1..6");

// Check idle detection on an active match
const g1Pairs = new Set(game1Partners(lesson).map(([a, b]) => [a, b].sort().join("|")));
assert.equal(g1Pairs.size, 8);

// Lottery (no repeats from game 1)
lesson = drawLottery(lesson, rng, (now += 1000));
assert.equal(lesson.stage, "lottery");
assert.equal(lesson.lottery?.pairs.length, 8);
for (const p of lesson.lottery!.pairs) {
  const key = [...p.kidIds].sort().join("|");
  assert(!g1Pairs.has(key), `lottery repeated game 1 pair: ${key}`);
}
// Manual swap
const swapA = lesson.lottery!.pairs[0].kidIds[0];
const swapB = lesson.lottery!.pairs[1].kidIds[0];
lesson = swapLotteryKids(lesson, swapA, swapB, (now += 100));
assert.equal(lesson.lottery!.pairs[0].kidIds[0], swapB);
assert.equal(lesson.lottery!.pairs[1].kidIds[0], swapA);

// Game 2 (spinner 1-7)
lesson = startGame(lesson, 2, (now += 1000));
assert.equal(lesson.stage, "game2");
assert.equal(lesson.archive.game1.length, 8);

const g2Rolls = new Set<number>();
for (let t = 1; t <= 8; t += 1) {
  const m = lesson.matches[t];
  assert.equal(m.config.roller, "spinner");
  assert.equal(m.config.maxRoll, 7);
  assert.equal(m.preassigned, true);
  // idle check before start
  const idle = checkIdle(m, m.lastActionAt + 70_000, 60_000);
  assert(idle && idle.alerts.some((a) => a.kind === "idle"), "idle alert should trigger");
  const { state: done, seenRolls } = playToFinish(m, lesson.kids, rng, t === 2);
  for (const r of seenRolls) g2Rolls.add(r);
  lesson.matches[t] = done;
}
assert(g2Rolls.has(7), "Game 2 spinner should be able to land on 7");

// Report + CSV
const report = buildReport(lesson);
assert.equal(report.length, 16);
for (const row of report) {
  assert.equal(row.games.length, 2, `${row.name} should have 2 games in report`);
}
const csv = reportCsv(lesson);
assert(csv.split("\r\n").length === 17, "CSV should have header + 16 kids");

console.log(
  `[territory-core selftest] PASS! 16 kids x 8 tablets x 2 games | G1 rolls=${[...g1Rolls].sort().join(",")} | G2 rolls=${[...g2Rolls].sort().join(",")}`
);
