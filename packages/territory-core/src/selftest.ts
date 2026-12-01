import assert from "node:assert/strict";
import {
  DEFAULT_PEGS_PER_SIDE,
  createLesson,
  drawLottery,
  kidIdsOnOtherTablets,
  plantedOf,
  reduceMatch,
  replayBoardAt,
  startGame,
  stickOf
} from "./index";

let now = 1_700_000_000_000;
const tick = () => {
  now += 200;
  return now;
};

// 1. 默认 20 颗插钉 + 一步入座防撞测试
let lesson = createLesson(tick());
assert.equal(lesson.pegsPerSide, 20);
assert.equal(DEFAULT_PEGS_PER_SIDE, 20);

lesson = startGame(lesson, 1, tick());
let m1 = lesson.matches[1];
assert.equal(m1.phase, "seat");
assert.equal(m1.sides[0].dishCount, 20);
assert.equal(m1.sides[1].dishCount, 20);
assert.equal(m1.sides[0].holes.length, 20);

// 左席选 kid_01，右席若也点 kid_01 会被拦截
let r = reduceMatch(m1, { type: "pick_kid", side: 0, kidId: "kid_01" }, { now: tick(), rng: Math.random, kids: lesson.kids });
assert.equal(r.error, undefined);
m1 = r.state;
r = reduceMatch(m1, { type: "pick_kid", side: 1, kidId: "kid_01" }, { now: tick(), rng: Math.random, kids: lesson.kids });
assert.ok(r.error?.includes("旁边座位"));

// 另一台平板若点 kid_01 也会被拦截
lesson.matches[1] = m1;
const takenOn2 = kidIdsOnOtherTablets(lesson, 2);
assert.equal(takenOn2.has("kid_01"), true);
const rOther = reduceMatch(
  lesson.matches[2],
  { type: "pick_kid", side: 0, kidId: "kid_01" },
  { now: tick(), rng: Math.random, kids: lesson.kids, kidIdsTakenElsewhere: takenOn2 }
);
assert.ok(rOther.error?.includes("别的平板"));

// 右席选 kid_02 -> 直接进入 play，无需选角色/选颜色/定先手！
r = reduceMatch(m1, { type: "pick_kid", side: 1, kidId: "kid_02" }, { now: tick(), rng: Math.random, kids: lesson.kids });
m1 = r.state;
assert.equal(m1.phase, "play");

// 2. 自主掷骰 + 从旁边盘子移到木棍 + 散插到指定地盘孔 + 输方收回盘子 + 回放验证
m1 = reduceMatch(m1, { type: "roll", forcedValue: 5 }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
for (let i = 0; i < 5; i += 1) {
  m1 = reduceMatch(
    m1,
    { type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } },
    { now: tick(), rng: Math.random, kids: lesson.kids }
  ).state;
}
m1 = reduceMatch(m1, { type: "roll", forcedValue: 3 }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
for (let i = 0; i < 3; i += 1) {
  m1 = reduceMatch(
    m1,
    { type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: i } },
    { now: tick(), rng: Math.random, kids: lesson.kids }
  ).state;
}
assert.equal(stickOf(m1.sides[0]), 5);
assert.equal(stickOf(m1.sides[1]), 3);
assert.equal(m1.sides[0].dishCount, 15);
assert.equal(m1.sides[1].dishCount, 17);

// 左方把 5 颗插钉散插到地盘指定孔位 [2, 5, 11, 14, 19]，右方把 3 颗拿回自己盘子
const customHoles = [2, 5, 11, 14, 19];
for (let i = 0; i < 5; i += 1) {
  m1 = reduceMatch(
    m1,
    { type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "hole", index: customHoles[i] } },
    { now: tick(), rng: Math.random, kids: lesson.kids }
  ).state;
}
for (let i = 2; i >= 0; i -= 1) {
  m1 = reduceMatch(
    m1,
    { type: "move_peg", side: 1, from: { zone: "stick", index: i }, to: { zone: "dish" } },
    { now: tick(), rng: Math.random, kids: lesson.kids }
  ).state;
}

assert.equal(plantedOf(m1.sides[0]), 5);
assert.equal(m1.sides[1].dishCount, 20); // 输方全部收回盘子！
for (const h of customHoles) assert.equal(m1.sides[0].holes[h], true);
assert.equal(m1.rounds.length, 1);
assert.equal(m1.rounds[0].outcome, 0);
assert.deepEqual(m1.rounds[0].peakStick, [5, 3]);

// 验证任意步数 3D 格子回放 100% 吻合
const midSnap = replayBoardAt(m1, 10); // 5+3 刚摆满木棍时刻
assert.deepEqual(midSnap.stickCount, [5, 3]);
assert.deepEqual(midSnap.dishCount, [15, 17]);

const endSnap = replayBoardAt(m1, m1.timeline.length);
assert.deepEqual(endSnap.plantedCount, [5, 0]);
assert.deepEqual(endSnap.dishCount, [15, 20]);
for (const h of customHoles) assert.equal(endSnap.holes[0][h], true);

// 3. 抽签换对手验证
lesson.matches[1] = m1;
lesson = drawLottery(lesson, Math.random, tick());
assert.ok(lesson.lottery && lesson.lottery.pairs.length >= 1);

console.log("territory-core v2 selftest passed!");
