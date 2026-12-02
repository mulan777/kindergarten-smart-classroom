import { useEffect, useRef, useState } from "react";
import {
  createMatch,
  gameConfigFor,
  numberVoiceKey,
  plantedOf,
  reduceMatch,
  stickOf,
  type GridEvent,
  type MatchState,
  type PegColor,
  type PegZone,
  type RollerKind,
  type SideIndex,
  type VoiceKey
} from "@smart-classroom/territory-core";
import { TactileBoard3D } from "./TactileBoard3D";
import { teacherSound } from "./sound";

export interface DemoSyncPayload {
  roller: RollerKind;
  pegsPerSide: number;
  colors: [PegColor, PegColor];
  dishCount: [number, number];
  stickSlots: [boolean[], boolean[]];
  holes: [boolean[], boolean[]];
  rollerValue: number | null;
  rollSeq: number;
  showStickBeams: boolean;
  alignTerritoryCompare: boolean;
  replayEvent?: GridEvent | null;
  replayStepKey?: number;
  bannerText?: string;
}

interface DemoStageProps {
  pegsPerSide: number;
  onSync?: (payload: DemoSyncPayload) => void;
  onStartGame1?: () => void;
  onStartGame2?: () => void;
  readOnly?: boolean;
  externalState?: DemoSyncPayload | null;
}

type SubMode = "rules" | "practice";

/**
 * 方案A 分步规则微动画阶段机：
 * - idle: 准备开始第1步
 * - s1_done: 第1步（认学具·商量先后）播完定格
 * - s2_ask: 第2步A（5颗红 vs 3颗黄摆好）→ 自动定格提问全班“谁多？怎么看出来的？”
 * - s2_done: 第2步B（点亮一一对应连线 → 5颗红插进地盘、3颗黄收回盘子）播完定格
 * - s3_ask: 第3步A（4颗红 vs 4颗黄摆好）→ 自动定格提问全班“一样多怎么办？”
 * - s3_done: 第3步B（平局都不插收回盘子 + 演示一方用完排队比地盘）全部完成！
 */
type RuleStage = "idle" | "s1_done" | "s2_ask" | "s2_done" | "s3_ask" | "s3_done";
type PropCallout = "none" | "dishes" | "dice" | "stick" | "negotiate";

function makeFreshDemoMatch(roller: RollerKind, pegsPerSide: number): MatchState {
  const cfg = gameConfigFor(roller === "spinner" ? 2 : 1, pegsPerSide);
  const m = createMatch({ tablet: 0, config: cfg, now: Date.now() });
  m.sides[0].kidId = "paipai_demo";
  m.sides[1].kidId = "maimai_demo";
  m.sides[0].seated = true;
  m.sides[1].seated = true;
  m.phase = "play";
  return m;
}

/**
 * 环节 ②：规则与示范（方案A）
 * 1) 「📖 分步规则揭秘」：与正式对局 100% 同视角的 3D 棋盘分步微动画，每到关键处自动停顿把提问权交给老师；
 * 2) 「🎮 师生上台试玩」：请 1 名幼儿上台与老师一左一右真实拖拽对玩，带预设点数与四步规则复述卡。
 */
export function DemoStage({
  pegsPerSide,
  onSync,
  onStartGame1,
  onStartGame2,
  readOnly = false,
  externalState = null
}: DemoStageProps) {
  const [subMode, setSubMode] = useState<SubMode>("rules");
  const [roller, setRoller] = useState<RollerKind>("dice");
  const [demoMatch, setDemoMatch] = useState<MatchState>(() => makeFreshDemoMatch("dice", pegsPerSide));
  const [nextForcedRoll, setNextForcedRoll] = useState<number | null>(null);
  const [alignCompare, setAlignCompare] = useState(false);
  const [showRecap, setShowRecap] = useState(false);

  // 分步规则微动画专用状态
  const [ruleStage, setRuleStage] = useState<RuleStage>("idle");
  const [ruleBusy, setRuleBusy] = useState(false);
  const [callout, setCallout] = useState<PropCallout>("none");
  const [ruleBanner, setRuleBanner] = useState(
    "刚才猫头鹰送来了神奇的《占地盘》！点下方「▶ 第1步：认学具·商量先后」一步步揭秘玩法吧"
  );
  const [replayEv, setReplayEv] = useState<GridEvent | null>(null);
  const [replayKey, setReplayKey] = useState(0);

  const timersRef = useRef<number[]>([]);
  const matchRef = useRef<MatchState>(demoMatch);
  matchRef.current = demoMatch;

  function clearRuleTimers() {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }

  function later(ms: number, fn: () => void) {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
  }

  useEffect(() => {
    return () => {
      clearRuleTimers();
      teacherSound.stopVoice();
    };
  }, []);

  // 当老师在设置里切换 10/20 颗时同步新棋盘
  useEffect(() => {
    if (demoMatch.config.pegsPerSide !== pegsPerSide) {
      clearRuleTimers();
      setRuleBusy(false);
      setCallout("none");
      setRuleStage("idle");
      setAlignCompare(false);
      setDemoMatch(makeFreshDemoMatch(roller, pegsPerSide));
    }
  }, [pegsPerSide, roller, demoMatch.config.pegsPerSide]);

  function applyStepAction(
    action:
      | { type: "roll"; bySide: SideIndex | null; forcedValue?: number }
      | { type: "move_peg"; side: SideIndex; from: PegZone; to: PegZone }
      | { type: "toggle_beams"; on?: boolean }
  ) {
    const res = reduceMatch(matchRef.current, action, { now: Date.now(), rng: Math.random, kids: [] });
    matchRef.current = res.state;
    setDemoMatch(res.state);
    const lastEv = res.state.timeline[res.state.timeline.length - 1] ?? null;
    if (lastEv && (action.type === "roll" || action.type === "move_peg")) {
      setReplayEv(lastEv);
      setReplayKey((k) => k + 1);
    }
    return res.state;
  }

  function switchSubMode(next: SubMode) {
    teacherSound.unlock();
    teacherSound.stopVoice();
    clearRuleTimers();
    setRuleBusy(false);
    setCallout("none");
    setAlignCompare(false);
    setReplayEv(null);
    setSubMode(next);
    const fresh = makeFreshDemoMatch(next === "rules" ? "dice" : roller, pegsPerSide);
    if (next === "rules") {
      setRoller("dice");
      setRuleStage("idle");
      setRuleBanner("点下方「▶ 第1步：认学具·商量先后」，分 3 步带小朋友看懂《占地盘》规则！");
    }
    matchRef.current = fresh;
    setDemoMatch(fresh);
  }

  // ==================== 方案A：3步可停顿规则微动画 ====================

  /** 第 1 步：认学具 · 友好商量先后（约 11.5 秒 → 自动定格） */
  function playRuleStep1() {
    teacherSound.unlock();
    teacherSound.stopVoice();
    clearRuleTimers();
    setRoller("dice");
    setAlignCompare(false);
    setReplayEv(null);
    const fresh = makeFreshDemoMatch("dice", pegsPerSide);
    matchRef.current = fresh;
    setDemoMatch(fresh);

    setRuleBusy(true);
    setCallout("dishes");
    setRuleBanner("👀 第1步：认识左红钉盘（派派）与右黄钉盘（麦麦）…");
    teacherSound.speakKeys(["rule_step1"]);

    later(4800, () => {
      setCallout("dice");
      teacherSound.sfxPop(2);
      setRuleBanner("🎲 上面小碟里是共用的数字骰子（1–6）…");
    });

    later(7600, () => {
      setCallout("stick");
      applyStepAction({ type: "toggle_beams", on: true });
      teacherSound.sfxReveal();
      setRuleBanner("🪵 中间是分界长木棍（从红旗🚩起点排起），上下是两片果园地盘！");
    });

    later(11600, () => {
      applyStepAction({ type: "toggle_beams", on: false });
      setCallout("negotiate");
      teacherSound.sfxPop(4);
      setRuleBanner("🤝 游戏开始前：两个好朋友先友好商量，谁坐左边红方、谁坐右边黄方、谁先掷！");
    });

    later(19200, () => {
      setCallout("none");
      setRuleBusy(false);
      setRuleStage("s1_done");
      setRuleBanner("✅ 第1步完成！小朋友认识学具后，点「▶ 第2步：按数取钉·比多少」");
    });
  }

  /** 第 2 步 A：派派掷5摆5颗、麦麦掷3摆3颗 → 自动停顿让全班观察回答！ */
  function playRuleStep2Ask() {
    teacherSound.unlock();
    teacherSound.stopVoice();
    clearRuleTimers();
    setCallout("none");
    setAlignCompare(false);
    setRoller("dice");
    const fresh = makeFreshDemoMatch("dice", pegsPerSide);
    matchRef.current = fresh;
    setDemoMatch(fresh);

    setRuleBusy(true);
    setRuleBanner("🎲 派派先掷骰子…");

    // 0.2s: 派派掷出 5
    later(200, () => {
      applyStepAction({ type: "roll", bySide: 0, forcedValue: 5 });
      teacherSound.sfxDiceClatter();
    });
    later(900, () => {
      setRuleBanner("🎲 派派掷出了 5！从左盘拿 5 颗红钉，沿红旗起点排在木棍旁…");
      teacherSound.speakKeys(["rolled_prefix", "n5"]);
    });

    // 1.9s ~ 3.6s: 5 颗红钉依次抛物线飞上木棍
    for (let i = 0; i < 5; i += 1) {
      later(1950 + i * 380, () => {
        applyStepAction({ type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } });
        teacherSound.sfxStickSnap(i);
        const nk = numberVoiceKey(i + 1);
        if (nk) teacherSound.speakKeys([nk]);
      });
    }

    // 4.3s: 麦麦掷出 3
    later(4350, () => {
      setRuleBanner("🎲 轮到麦麦掷骰子…");
      applyStepAction({ type: "roll", bySide: 1, forcedValue: 3 });
      teacherSound.sfxDiceClatter();
    });
    later(5050, () => {
      setRuleBanner("🎲 麦麦掷出了 3！拿 3 颗黄钉，在木棍另一侧一个对一个排齐…");
      teacherSound.speakKeys(["rolled_prefix", "n3"]);
    });

    // 6.0s ~ 6.9s: 3 颗黄钉依次飞上木棍
    for (let j = 0; j < 3; j += 1) {
      later(6050 + j * 400, () => {
        applyStepAction({ type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: j } });
        teacherSound.sfxStickSnap(j);
        const nk = numberVoiceKey(j + 1);
        if (nk) teacherSound.speakKeys([nk]);
      });
    }

    // 7.7s: 语音提问并定格等待全班回答！
    later(7700, () => {
      setRuleBusy(false);
      setRuleStage("s2_ask");
      setRuleBanner("🤔 停一停问全班：红钉 5 颗 vs 黄钉 3 颗，谁多谁少？你是怎么一眼看出来的？");
      teacherSound.speakKeys(["rule_step2_ask"]);
    });
  }

  /** 第 2 步 B：老师点揭晓 → 点亮一一对应连线，5颗红钉插进地盘，3颗黄钉收回右盘！ */
  function playRuleStep2Reveal() {
    teacherSound.unlock();
    teacherSound.stopVoice();
    clearRuleTimers();
    setRuleBusy(true);

    // 点亮木棍一一对应光束
    applyStepAction({ type: "toggle_beams", on: true });
    teacherSound.sfxReveal();
    setRuleBanner("💡 一个对一个连起来：红钉多出 2 颗！多的一方全部插进地盘，少的一方收回盘子！");
    teacherSound.speakKeys(["rule_step2_ans"]);

    // 5.2s 起：5 颗红钉依次插进派派地盘孔
    for (let i = 0; i < 5; i += 1) {
      later(5200 + i * 360, () => {
        applyStepAction({ type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "hole", index: i } });
        teacherSound.sfxHolePlug(i + 1);
      });
    }

    // 10.2s 起：关闭光束，3 颗黄钉依次飞回右边黄盘
    later(10200, () => {
      applyStepAction({ type: "toggle_beams", on: false });
    });
    for (let j = 0; j < 3; j += 1) {
      later(10400 + j * 360, () => {
        applyStepAction({ type: "move_peg", side: 1, from: { zone: "stick", index: j }, to: { zone: "dish" } });
        teacherSound.sfxReturnDish();
      });
    }

    later(15000, () => {
      setRuleBusy(false);
      setRuleStage("s2_done");
      setRuleBanner("✅ 第2步完成！那如果两边掷得一样多怎么办？点「▶ 第3步：平局与结束规则」");
    });
  }

  /** 第 3 步 A：双方都掷出 4（一样多！）→ 自动停顿提问全班！ */
  function playRuleStep3Ask() {
    teacherSound.unlock();
    teacherSound.stopVoice();
    clearRuleTimers();
    setCallout("none");
    setAlignCompare(false);
    setRoller("dice");

    // 保留第2步派派已插的 5 颗地盘钉，衔接更连贯！
    const base = makeFreshDemoMatch("dice", pegsPerSide);
    for (let i = 0; i < 5; i += 1) {
      base.sides[0].holes[i] = true;
      base.sides[0].dishCount -= 1;
    }
    matchRef.current = base;
    setDemoMatch(base);

    setRuleBusy(true);
    setRuleBanner("🎲 下一回合：派派掷骰子…");

    later(200, () => {
      applyStepAction({ type: "roll", bySide: 0, forcedValue: 4 });
      teacherSound.sfxDiceClatter();
    });
    later(900, () => {
      setRuleBanner("🎲 派派掷出了 4！摆上 4 颗红钉…");
      teacherSound.speakKeys(["rolled_prefix", "n4"]);
    });
    for (let i = 0; i < 4; i += 1) {
      later(1850 + i * 330, () => {
        applyStepAction({ type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } });
        teacherSound.sfxStickSnap(i);
      });
    }

    later(3500, () => {
      setRuleBanner("🎲 麦麦也来掷骰子…");
      applyStepAction({ type: "roll", bySide: 1, forcedValue: 4 });
      teacherSound.sfxDiceClatter();
    });
    later(4200, () => {
      setRuleBanner("🎲 咦！麦麦也掷出了 4！摆上 4 颗黄钉…");
      teacherSound.speakKeys(["rolled_prefix", "n4"]);
    });
    for (let j = 0; j < 4; j += 1) {
      later(5100 + j * 330, () => {
        applyStepAction({ type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: j } });
        teacherSound.sfxStickSnap(j);
      });
    }

    later(6750, () => {
      setRuleBusy(false);
      setRuleStage("s3_ask");
      setRuleBanner("🤔 停一停问全班：红钉 4 颗、黄钉也是 4 颗（一样多）！这时候该怎么办呢？");
      teacherSound.speakKeys(["rule_step3_ask"]);
    });
  }

  /** 第 3 步 B：揭晓平局都不插收回盘子 + 演示一方插钉用完排队比地盘！ */
  function playRuleStep3Reveal() {
    teacherSound.unlock();
    teacherSound.stopVoice();
    clearRuleTimers();
    setRuleBusy(true);

    applyStepAction({ type: "toggle_beams", on: true });
    teacherSound.sfxReveal();
    setRuleBanner("🤝 一样多：两边都不插进地盘！全部收回各自盘子里，重新再掷一次！");
    teacherSound.speakKeys(["rule_step3_ans"]);

    later(4200, () => {
      applyStepAction({ type: "toggle_beams", on: false });
    });

    for (let i = 0; i < 4; i += 1) {
      later(4400 + i * 280, () => {
        applyStepAction({ type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "dish" } });
        applyStepAction({ type: "move_peg", side: 1, from: { zone: "stick", index: i }, to: { zone: "dish" } });
        teacherSound.sfxReturnDish();
      });
    }

    // 9.6s（等 rule_step3_ans 播完）：展示终局（一方盘子用完 → 排队比地盘！）
    later(9600, () => {
      const endState = makeFreshDemoMatch("dice", pegsPerSide);
      const redFill = pegsPerSide;
      const yelFill = Math.max(4, pegsPerSide - 4);
      for (let i = 0; i < redFill; i += 1) endState.sides[0].holes[i] = true;
      endState.sides[0].dishCount = 0;
      for (let j = 0; j < yelFill; j += 1) endState.sides[1].holes[j] = true;
      endState.sides[1].dishCount = pegsPerSide - yelFill;
      endState.rollerValue = null;
      matchRef.current = endState;
      setDemoMatch(endState);
      setAlignCompare(true);
      teacherSound.sfxFanfare();
      setRuleBanner(
        `🏆 结束规则：只要有一方盘子里的插钉全部用完（左盘剩 0），游戏结束！排排队比谁占的地盘大（${redFill}格 vs ${yelFill}格）！`
      );
      teacherSound.speakKeys(["rule_step3_end"]);
    });

    later(21000, () => {
      setRuleBusy(false);
      setRuleStage("s3_done");
      setRuleBanner("🎉 规则全部揭秘完毕！可以请小朋友上台试玩 1 回合，或弹出「四步规则卡」全班复述！");
    });
  }

  function handleRulePrimary() {
    if (ruleBusy) return;
    if (ruleStage === "idle") playRuleStep1();
    else if (ruleStage === "s1_done") playRuleStep2Ask();
    else if (ruleStage === "s2_ask") playRuleStep2Reveal();
    else if (ruleStage === "s2_done") playRuleStep3Ask();
    else if (ruleStage === "s3_ask") playRuleStep3Reveal();
    else switchSubMode("practice");
  }

  const rulePrimaryLabel =
    ruleStage === "idle"
      ? "▶ 第1步：认学具 · 商量先后"
      : ruleStage === "s1_done"
        ? "▶ 第2步：按数取钉 · 比多少"
        : ruleStage === "s2_ask"
          ? "✨ 点亮连线 · 揭晓多的插孔"
          : ruleStage === "s2_done"
            ? "▶ 第3步：平局与结束规则"
            : ruleStage === "s3_ask"
              ? "✨ 揭晓平局处理 & 终局比地盘"
              : "🎮 请小朋友上台试玩 →";

  // ==================== 自由拖拽真示范操作 ====================
  function switchRoller(next: RollerKind) {
    teacherSound.unlock();
    clearRuleTimers();
    setRoller(next);
    setNextForcedRoll(null);
    setAlignCompare(false);
    const fresh = makeFreshDemoMatch(next, pegsPerSide);
    matchRef.current = fresh;
    setDemoMatch(fresh);
    if (next === "spinner") {
      teacherSound.speakKeys(["game2_intro"]);
    }
  }

  function resetBoard() {
    teacherSound.unlock();
    clearRuleTimers();
    setNextForcedRoll(null);
    setAlignCompare(false);
    const fresh = makeFreshDemoMatch(roller, pegsPerSide);
    matchRef.current = fresh;
    setDemoMatch(fresh);
  }

  function handleRoll(bySide: SideIndex | null, explicitForced?: number) {
    teacherSound.unlock();
    clearRuleTimers();
    const forced = explicitForced ?? nextForcedRoll ?? undefined;
    if (nextForcedRoll != null) setNextForcedRoll(null);

    const cur = matchRef.current;
    const res = reduceMatch(
      cur,
      { type: "roll", bySide, forcedValue: forced },
      { now: Date.now(), rng: Math.random, kids: [] }
    );
    matchRef.current = res.state;
    setDemoMatch(res.state);

    const rollerKind = cur.config.roller;
    if (rollerKind === "dice") {
      teacherSound.sfxDiceClatter();
    } else {
      for (let i = 0; i < 6; i += 1) {
        later(i * 115, () => teacherSound.sfxTick(i));
      }
    }
    const val = res.state.rollerValue;
    if (val != null) {
      const delay = rollerKind === "spinner" ? 950 : 620;
      later(delay, () => {
        const prefix: VoiceKey = rollerKind === "spinner" ? "spun_prefix" : "rolled_prefix";
        const nk = numberVoiceKey(val);
        teacherSound.speakKeys(nk ? [prefix, nk] : [prefix]);
      });
    }
  }

  function handleMovePeg(side: SideIndex, from: PegZone, to: PegZone) {
    teacherSound.unlock();
    const cur = matchRef.current;
    const res = reduceMatch(
      cur,
      { type: "move_peg", side, from, to },
      { now: Date.now(), rng: Math.random, kids: [] }
    );
    if (res.error) return;
    matchRef.current = res.state;
    setDemoMatch(res.state);
    if (to.zone === "stick") {
      const sc = stickOf(res.state.sides[side]);
      teacherSound.sfxStickSnap(sc);
      if (from.zone !== "stick") {
        const nk = numberVoiceKey(sc);
        if (nk) teacherSound.speakKeys([nk]);
      }
    } else if (to.zone === "hole") {
      teacherSound.sfxHolePlug(plantedOf(res.state.sides[side]));
    } else if (to.zone === "dish") {
      teacherSound.sfxReturnDish();
    }
    if (res.state.phase === "finished" && cur.phase !== "finished") {
      teacherSound.sfxFanfare();
      teacherSound.speakKeys(["final_start"]);
    }
  }

  // 计算自由试玩模式的动态引导语
  const p0Local = demoMatch.sides[0].holes.filter(Boolean).length;
  const p1Local = demoMatch.sides[1].holes.filter(Boolean).length;
  const s0Local = demoMatch.sides[0].stickSlots.filter(Boolean).length;
  const s1Local = demoMatch.sides[1].stickSlots.filter(Boolean).length;
  const c0Label = demoMatch.sides[0].color === "red" ? "红" : "黄";
  const c1Label = demoMatch.sides[1].color === "red" ? "红" : "黄";

  let practiceGuideText = "请一位小朋友上台，和老师一左一右商量谁先掷，直接点顶部小碟掷骰子、从两侧木盘拖插钉！";
  if (p0Local >= demoMatch.config.pegsPerSide || p1Local >= demoMatch.config.pegsPerSide) {
    practiceGuideText = `🎉 插钉用完啦！左方派派 ${p0Local} 格 vs 右方麦麦 ${p1Local} 格，点下方「✨排队比地盘」一起看看谁大！`;
  } else if (s0Local > 0 && s1Local > 0) {
    practiceGuideText =
      s0Local === s1Local
        ? `木棍两边都是 ${s0Local} 颗（一样多）！问问全班怎么办？→ 都不插，各自把插钉拖回旁边自己的盘子里！`
        : `左${c0Label} ${s0Local} 颗 vs 右${c1Label} ${s1Local} 颗！请全班看谁多？→ 多的一方拖进自己地盘孔里，少的一方拖回旁边盘子！`;
  } else if (demoMatch.rollerValue != null) {
    practiceGuideText = `刚${roller === "spinner" ? "转到了" : "掷出了"}数字 ${demoMatch.rollerValue}！请从旁边的木盘里拖出 ${demoMatch.rollerValue} 颗插钉摆到中间木棍旁！`;
  }

  const localBanner = subMode === "rules" ? ruleBanner : practiceGuideText;

  // 同步给可选副屏 (?screen=1)
  useEffect(() => {
    if (readOnly || !onSync) return;
    onSync({
      roller,
      pegsPerSide: demoMatch.config.pegsPerSide,
      colors: [demoMatch.sides[0].color, demoMatch.sides[1].color],
      dishCount: [demoMatch.sides[0].dishCount, demoMatch.sides[1].dishCount],
      stickSlots: [demoMatch.sides[0].stickSlots, demoMatch.sides[1].stickSlots],
      holes: [demoMatch.sides[0].holes, demoMatch.sides[1].holes],
      rollerValue: demoMatch.rollerValue,
      rollSeq: demoMatch.rollSeq,
      showStickBeams: demoMatch.showGuideBeams,
      alignTerritoryCompare: alignCompare,
      replayEvent: replayEv,
      replayStepKey: replayKey,
      bannerText: localBanner
    });
  }, [demoMatch, roller, alignCompare, replayEv, replayKey, localBanner, readOnly, onSync]);

  const active: DemoSyncPayload =
    readOnly && externalState
      ? externalState
      : {
          roller,
          pegsPerSide: demoMatch.config.pegsPerSide,
          colors: [demoMatch.sides[0].color, demoMatch.sides[1].color],
          dishCount: [demoMatch.sides[0].dishCount, demoMatch.sides[1].dishCount],
          stickSlots: [demoMatch.sides[0].stickSlots, demoMatch.sides[1].stickSlots],
          holes: [demoMatch.sides[0].holes, demoMatch.sides[1].holes],
          rollerValue: demoMatch.rollerValue,
          rollSeq: demoMatch.rollSeq,
          showStickBeams: demoMatch.showGuideBeams,
          alignTerritoryCompare: alignCompare,
          replayEvent: replayEv,
          replayStepKey: replayKey,
          bannerText: localBanner
        };

  const p0 = active.holes[0].filter(Boolean).length;
  const p1 = active.holes[1].filter(Boolean).length;
  const maxRoll = active.roller === "spinner" ? 7 : 6;
  const isAsking = subMode === "rules" && (ruleStage === "s2_ask" || ruleStage === "s3_ask");

  return (
    <div className="th-stage-full">
      <TactileBoard3D
        roller={active.roller}
        pegsPerSide={active.pegsPerSide}
        colors={active.colors}
        dishCount={active.dishCount}
        stickSlots={active.stickSlots}
        holes={active.holes}
        rollerValue={active.rollerValue}
        rollSeq={active.rollSeq}
        showStickBeams={active.showStickBeams}
        alignTerritoryCompare={active.alignTerritoryCompare}
        interactive={!readOnly && subMode === "practice"}
        replayEvent={active.replayEvent}
        replayStepKey={active.replayStepKey}
        onPickupSfx={() => teacherSound.sfxPickup()}
        onRoll={(bySide) => handleRoll(bySide)}
        onMovePeg={handleMovePeg}
      />

      {/* 第1步认学具时的悬浮高亮指引签 */}
      {subMode === "rules" && callout !== "none" && (
        <div className="th-rule-callouts" aria-hidden="true">
          {callout === "dishes" && (
            <>
              <div className="th-callout left">👈 左席：派派红钉盘（{pegsPerSide}颗）</div>
              <div className="th-callout right">右席：麦麦黄钉盘（{pegsPerSide}颗） 👉</div>
            </>
          )}
          {callout === "dice" && <div className="th-callout top">🎲 共用数字骰子小碟（1～6）</div>}
          {callout === "stick" && <div className="th-callout center">🚩 中间分界长木棍 · 上下两片果园地盘</div>}
          {callout === "negotiate" && (
            <div className="th-callout center warm">🤝 先友好商量：谁红方、谁黄方、谁先掷！</div>
          )}
        </div>
      )}

      {/* 顶部清爽状态条 + 模式切换 */}
      <div className="th-3d-hud-top">
        <div className="th-demo-score">
          {!readOnly && (
            <div className="th-submode-switch">
              <button
                type="button"
                className={`th-submode-btn ${subMode === "rules" ? "active" : ""}`}
                onClick={() => switchSubMode("rules")}
              >
                📖 分步规则揭秘
              </button>
              <button
                type="button"
                className={`th-submode-btn ${subMode === "practice" ? "active" : ""}`}
                onClick={() => switchSubMode("practice")}
              >
                🎮 师生上台试玩
              </button>
            </div>
          )}

          <span className={`pill ${active.colors[0]}`}>
            👈 派派({active.colors[0] === "red" ? "红" : "黄"})：盘剩 {active.dishCount[0]} · 地盘 <b>{p0}</b>/{active.pegsPerSide}
          </span>
          <span
            className="pill center-roll"
            onClick={() => !readOnly && subMode === "practice" && handleRoll(null)}
          >
            {active.roller === "spinner" ? "🎡 共用转盘" : "🎲 共用骰子"}
            {active.rollerValue != null ? `：${active.rollerValue}` : subMode === "practice" ? "（点小碟掷）" : ""}
          </span>
          <span className={`pill ${active.colors[1]}`}>
            麦麦({active.colors[1] === "red" ? "红" : "黄"})：盘剩 {active.dishCount[1]} · 地盘 <b>{p1}</b>/{active.pegsPerSide} 👉
          </span>
        </div>

        <div className={`th-demo-banner ${isAsking ? "asking" : ""}`}>{active.bannerText ?? localBanner}</div>
      </div>

      {/* 底部工具栏：根据「分步规则揭秘」与「师生上台试玩」智能切换 */}
      {!readOnly && subMode === "rules" && (
        <div className="th-3d-hud-bottom">
          <div className="th-hud-group">
            <button
              type="button"
              className={`th-chip ${ruleStage === "s1_done" ? "active" : ""}`}
              disabled={ruleBusy}
              onClick={playRuleStep1}
            >
              ① 认学具·商量
            </button>
            <button
              type="button"
              className={`th-chip ${ruleStage === "s2_ask" || ruleStage === "s2_done" ? "active" : ""}`}
              disabled={ruleBusy}
              onClick={playRuleStep2Ask}
            >
              ② 比多少(5 vs 3)
            </button>
            <button
              type="button"
              className={`th-chip ${ruleStage === "s3_ask" || ruleStage === "s3_done" ? "active" : ""}`}
              disabled={ruleBusy}
              onClick={playRuleStep3Ask}
            >
              ③ 平局与结束
            </button>
          </div>

          <div className="th-hud-group">
            <button
              type="button"
              className={`th-btn-hero ${isAsking ? "reveal-pulse" : ""}`}
              disabled={ruleBusy}
              onClick={handleRulePrimary}
            >
              {ruleBusy ? "✨ 规则演示中…" : rulePrimaryLabel}
            </button>
          </div>

          <div className="th-hud-group">
            <button type="button" className="th-chip" onClick={() => setShowRecap(true)}>
              📋 四步规则卡
            </button>
            <button type="button" className="th-chip" onClick={() => switchSubMode("practice")}>
              🎮 直接上台试玩
            </button>
            {onStartGame1 && (
              <button type="button" className="th-btn-go" onClick={onStartGame1}>
                开始第一局 →
              </button>
            )}
          </div>
        </div>
      )}

      {!readOnly && subMode === "practice" && (
        <div className="th-3d-hud-bottom">
          <div className="th-hud-group">
            <button
              type="button"
              className={`th-chip ${roller === "dice" ? "active" : ""}`}
              onClick={() => switchRoller("dice")}
            >
              🎲 第一局骰子(1-6)
            </button>
            <button
              type="button"
              className={`th-chip ${roller === "spinner" ? "active" : ""}`}
              onClick={() => switchRoller("spinner")}
            >
              🎡 第二局转盘(1-7)
            </button>
            <button
              type="button"
              className="th-chip"
              onClick={() => {
                const res = reduceMatch(demoMatch, { type: "swap_colors" }, { now: Date.now(), rng: Math.random, kids: [] });
                matchRef.current = res.state;
                setDemoMatch(res.state);
              }}
            >
              🔄 互换红黄
            </button>
          </div>

          <div className="th-hud-group">
            <div className="th-pick-num" title="预设下一次点小碟出现的数字（方便故意演示平局！）">
              <span>预设下次点数：</span>
              {Array.from({ length: maxRoll }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`th-num-dot ${nextForcedRoll === n ? "armed" : ""}`}
                  onClick={() => setNextForcedRoll((prev) => (prev === n ? null : n))}
                >
                  {n}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`th-chip ${demoMatch.showGuideBeams ? "active" : ""}`}
              onClick={() => {
                const res = reduceMatch(demoMatch, { type: "toggle_beams" }, { now: Date.now(), rng: Math.random, kids: [] });
                matchRef.current = res.state;
                setDemoMatch(res.state);
                if (res.state.showGuideBeams) teacherSound.sfxReveal();
              }}
            >
              💡 木棍一一对应线
            </button>

            <button
              type="button"
              className={`th-chip ${alignCompare ? "active" : ""}`}
              onClick={() => {
                setAlignCompare((v) => !v);
                teacherSound.sfxReveal();
              }}
            >
              ✨ 排队比地盘
            </button>
          </div>

          <div className="th-hud-group">
            <button type="button" className="th-chip" onClick={() => setShowRecap(true)}>
              📋 四步规则卡
            </button>
            <button type="button" className="th-chip" onClick={resetBoard}>
              🔄 清空重摆
            </button>
            {roller === "dice" && onStartGame1 && (
              <button type="button" className="th-btn-go" onClick={onStartGame1}>
                开始第一局 →
              </button>
            )}
            {roller === "spinner" && onStartGame2 && (
              <button type="button" className="th-btn-go" onClick={onStartGame2}>
                去抽签开第二局 →
              </button>
            )}
          </div>
        </div>
      )}

      {/* 教材 P78 复述规则四步图卡 */}
      {showRecap && (
        <div className="th-modal-backdrop" onClick={() => setShowRecap(false)}>
          <div className="th-modal-card wide" onClick={(e) => e.stopPropagation()}>
            <h2>《占地盘》合作游戏四步口诀</h2>
            <div className="th-recap-grid">
              <div className="th-recap-item">
                <div className="step">1</div>
                <div className="icon">🤝</div>
                <h3>友好入座 · 商量先后</h3>
                <p>两人左右坐好（左红派派、右黄麦麦），自己开口商量谁先掷！</p>
              </div>
              <div className="th-recap-item">
                <div className="step">2</div>
                <div className="icon">{roller === "spinner" ? "🎡" : "🎲"}</div>
                <h3>按数取钉 · 木棍对齐</h3>
                <p>掷到几就从旁边自己的盘子里拖几个插钉，沿木棍红旗起点一个对一个摆好。</p>
              </div>
              <div className="th-recap-item">
                <div className="step">3</div>
                <div className="icon">📌</div>
                <h3>多的插孔 · 少的收回</h3>
                <p>比一比谁多：多的一方全插进自己地盘孔里，少的一方收回自己盘子；一样多都不插，重掷一次！</p>
              </div>
              <div className="th-recap-item">
                <div className="step">4</div>
                <div className="icon">🏆</div>
                <h3>用完结束 · 比谁地盘大</h3>
                <p>一方盘子里的插钉全部用完就停止游戏，最后比一比谁占的地盘更大！</p>
              </div>
            </div>
            <div className="th-modal-foot">
              <button type="button" className="th-btn-hero" onClick={() => setShowRecap(false)}>
                小朋友都记住啦！关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
