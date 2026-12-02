import assert from "node:assert/strict";
import {
  DEFAULT_PEGS_PER_SIDE,
  applyTimerAction,
  checkInLotterySeat,
  clearAllRecords,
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

let lesson = createLesson(tick());
assert.equal(lesson.pegsPerSide, 20);
assert.equal(DEFAULT_PEGS_PER_SIDE, 20);
assert.equal(lesson.stage, "intro");
assert.equal(lesson.timer.durationSec, 300);

// 校验倒计时状态流转
let tState = applyTimerAction(lesson.timer, { type: "start" }, now);
assert.equal(tState.status, "running");
assert.equal(tState.curtain, "none");
tState = applyTimerAction(tState, { type: "pause" }, now + 5000);
assert.equal(tState.status, "paused");
assert.equal(tState.curtain, "paused");
tState = applyTimerAction(tState, { type: "timeup_curtain" }, now + 6000);
assert.equal(tState.status, "ended");
assert.equal(tState.curtain, "timeup");

// 第一局选人防撞
lesson = startGame(lesson, 1, tick());
let m1 = lesson.matches[1];
assert.equal(m1.phase, "seat");
let r = reduceMatch(m1, { type: "pick_kid", side: 0, kidId: "kid_01" }, { now: tick(), rng: Math.random, kids: lesson.kids });
m1 = r.state;
lesson.matches[1] = m1;
assert.equal(kidIdsOnOtherTablets(lesson, 2).has("kid_01"), true);
m1 = reduceMatch(m1, { type: "pick_kid", side: 1, kidId: "kid_02" }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
assert.equal(m1.phase, "play");

// 移动与回放测试
m1 = reduceMatch(m1, { type: "roll", forcedValue: 4 }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
for (let i = 0; i < 4; i += 1) {
  m1 = reduceMatch(m1, { type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
}
m1 = reduceMatch(m1, { type: "roll", forcedValue: 2 }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
for (let i = 0; i < 2; i += 1) {
  m1 = reduceMatch(m1, { type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: i } }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
}
assert.equal(stickOf(m1.sides[0]), 4);
assert.equal(stickOf(m1.sides[1]), 2);
for (let i = 0; i < 4; i += 1) {
  m1 = reduceMatch(m1, { type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "hole", index: i * 3 } }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
}
for (let i = 1; i >= 0; i -= 1) {
  m1 = reduceMatch(m1, { type: "move_peg", side: 1, from: { zone: "stick", index: i }, to: { zone: "dish" } }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
}
assert.equal(plantedOf(m1.sides[0]), 4);
assert.equal(replayBoardAt(m1, m1.timeline.length).plantedCount[0], 4);

// 验证填满全部 20 孔触发自动终局时，胜方木盘余量必须归零（不能残余 maxRoll 颗）
let mFull = m1;
for (let h = 0; h < 20; h += 1) {
  if (!mFull.sides[0].holes[h]) {
    mFull = reduceMatch(mFull, { type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "hole", index: h } }, { now: tick(), rng: Math.random, kids: lesson.kids }).state;
  }
}
assert.equal(mFull.phase, "finished");
assert.equal(plantedOf(mFull.sides[0]), 20);
assert.equal(mFull.sides[0].dishCount, 0);
assert.equal(replayBoardAt(mFull, mFull.timeline.length).dishCount[0], 0);

// 抽签 + 平板实时签到 -> 第二局直接进入 play 无需再弹选人框！
lesson.matches[1] = m1;
lesson = drawLottery(lesson, Math.random, tick());
lesson = checkInLotterySeat(lesson, 1, 0, true, tick());
lesson = checkInLotterySeat(lesson, 1, 1, true, tick());
assert.deepEqual(lesson.lottery!.pairs[0].checkedIn, [true, true]);

lesson = startGame(lesson, 2, tick(), true);
assert.equal(lesson.matches[1].phase, "play");
assert.equal(lesson.timer.status, "running");

lesson.kids[0].name = "自定义乐乐";
const cleared = clearAllRecords(lesson, tick());
assert.equal(Object.keys(cleared.matches).length, 0);
assert.equal(cleared.archive.game1.length, 0);
assert.equal(cleared.archive.game2.length, 0);
assert.equal(cleared.lottery, null);
assert.equal(cleared.kids[0].name, "自定义乐乐");
assert.equal(cleared.pegsPerSide, 20);

console.log("territory-core v4 selftest passed!");
