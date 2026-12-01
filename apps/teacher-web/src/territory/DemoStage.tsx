import { useEffect, useState } from "react";
import {
  createMatch,
  gameConfigFor,
  numberVoiceKey,
  plantedOf,
  reduceMatch,
  stickOf,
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
}

interface DemoStageProps {
  pegsPerSide: number;
  onSync?: (payload: DemoSyncPayload) => void;
  onStartGame1?: () => void;
  onStartGame2?: () => void;
  readOnly?: boolean;
  externalState?: DemoSyncPayload | null;
}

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
 * 环节1：集体 3D 师生同台真示范（完全按照教材 P78 教学过程设计！）
 * - 请 1 名幼儿走上触屏一体机前，与老师一左一右同台对玩：
 *   左边红钉盘（派派） vs 右边黄钉盘（麦麦），顶部共用小碟掷 3D 数字骰子 (1–6) 或转盘 (1–7)。
 * - 无死板动画锁：直接用手点小碟掷数、从左右两侧木盘把插钉真实拖到中间木棍旁对齐、
 *   多的一方拖进自己地盘任意空孔、少的一方（或平局双方）亲手拖回侧边木盘！
 */
export function DemoStage({
  pegsPerSide,
  onSync,
  onStartGame1,
  onStartGame2,
  readOnly = false,
  externalState = null
}: DemoStageProps) {
  const [roller, setRoller] = useState<RollerKind>("dice");
  const [demoMatch, setDemoMatch] = useState<MatchState>(() => makeFreshDemoMatch("dice", pegsPerSide));
  const [nextForcedRoll, setNextForcedRoll] = useState<number | null>(null);
  const [alignCompare, setAlignCompare] = useState(false);
  const [showRecap, setShowRecap] = useState(false);

  // 当老师在设置里切换 10/20 颗时自动同步新棋盘
  useEffect(() => {
    if (demoMatch.config.pegsPerSide !== pegsPerSide) {
      setDemoMatch(makeFreshDemoMatch(roller, pegsPerSide));
      setAlignCompare(false);
    }
  }, [pegsPerSide, roller, demoMatch.config.pegsPerSide]);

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
      alignTerritoryCompare: alignCompare
    });
  }, [demoMatch, roller, alignCompare, readOnly, onSync]);

  function switchRoller(next: RollerKind) {
    teacherSound.unlock();
    setRoller(next);
    setNextForcedRoll(null);
    setAlignCompare(false);
    setDemoMatch(makeFreshDemoMatch(next, pegsPerSide));
    if (next === "spinner") {
      teacherSound.speakKeys(["game2_intro"]);
    }
  }

  function resetBoard() {
    teacherSound.unlock();
    setNextForcedRoll(null);
    setAlignCompare(false);
    setDemoMatch(makeFreshDemoMatch(roller, pegsPerSide));
  }

  function handleRoll(bySide: SideIndex | null, explicitForced?: number) {
    teacherSound.unlock();
    const forced = explicitForced ?? nextForcedRoll ?? undefined;
    if (nextForcedRoll != null) setNextForcedRoll(null);

    const res = reduceMatch(
      demoMatch,
      { type: "roll", bySide, forcedValue: forced },
      { now: Date.now(), rng: Math.random, kids: [] }
    );
    setDemoMatch(res.state);

    if (roller === "dice") {
      teacherSound.sfxDiceClatter();
    } else {
      for (let i = 0; i < 6; i += 1) {
        window.setTimeout(() => teacherSound.sfxTick(i), i * 115);
      }
    }
    const val = res.state.rollerValue;
    if (val != null) {
      const delay = roller === "spinner" ? 950 : 620;
      window.setTimeout(() => {
        const prefix: VoiceKey = roller === "spinner" ? "spun_prefix" : "rolled_prefix";
        const nk = numberVoiceKey(val);
        teacherSound.speakKeys(nk ? [prefix, nk] : [prefix]);
      }, delay);
    }
  }

  function handleMovePeg(side: SideIndex, from: PegZone, to: PegZone) {
    teacherSound.unlock();
    const res = reduceMatch(
      demoMatch,
      { type: "move_peg", side, from, to },
      { now: Date.now(), rng: Math.random, kids: [] }
    );
    if (res.error) return;
    setDemoMatch(res.state);
    if (to.zone === "stick") {
      teacherSound.sfxStickSnap(stickOf(res.state.sides[side]));
    } else if (to.zone === "hole") {
      teacherSound.sfxHolePlug(plantedOf(res.state.sides[side]));
    } else if (to.zone === "dish") {
      teacherSound.sfxReturnDish();
    }
    if (res.state.phase === "finished" && demoMatch.phase !== "finished") {
      teacherSound.sfxFanfare();
      teacherSound.speakKeys(["final_start"]);
    }
  }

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
          alignTerritoryCompare: alignCompare
        };

  const p0 = active.holes[0].filter(Boolean).length;
  const p1 = active.holes[1].filter(Boolean).length;
  const s0 = active.stickSlots[0].filter(Boolean).length;
  const s1 = active.stickSlots[1].filter(Boolean).length;
  const maxRoll = active.roller === "spinner" ? 7 : 6;

  // 根据当前真实棋盘状态生成不挡画面的课堂引导语
  let guideText = "请一位小朋友上台，和老师一左一右商量谁先掷，直接点顶部小碟掷骰子、从两侧木盘拖插钉！";
  if (p0 >= active.pegsPerSide || p1 >= active.pegsPerSide) {
    guideText = `🎉 插钉用完啦！左方派派 ${p0} 格 vs 右方麦麦 ${p1} 格，点下方「✨排队比地盘」一起看看谁大！`;
  } else if (s0 > 0 && s1 > 0) {
    guideText =
      s0 === s1
        ? `木棍两边都是 ${s0} 颗（一样多）！问问全班怎么办？→ 都不插，各自把插钉拖回旁边自己的盘子里！`
        : `左红 ${s0} 颗 vs 右黄 ${s1} 颗！请全班看谁多？→ 多的一方拖进自己地盘孔里，少的一方拖回旁边盘子！`;
  } else if (active.rollerValue != null) {
    guideText = `刚${active.roller === "spinner" ? "转到了" : "掷出了"}数字 ${active.rollerValue}！请从旁边的木盘里拖出 ${active.rollerValue} 颗插钉摆到中间木棍旁！`;
  }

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
        interactive={!readOnly}
        onPickupSfx={() => teacherSound.sfxPickup()}
        onRoll={(bySide) => handleRoll(bySide)}
        onMovePeg={handleMovePeg}
      />

      {/* 顶部清爽状态条 */}
      <div className="th-3d-hud-top">
        <div className="th-demo-score">
          <span className="pill red">
            👈 左席·派派(红)：盘剩 {active.dishCount[0]} · 地盘 <b>{p0}</b>/{active.pegsPerSide}
          </span>
          <span className="pill center-roll" onClick={() => !readOnly && handleRoll(null)}>
            {active.roller === "spinner" ? "🎡 共用转盘" : "🎲 共用骰子"}
            {active.rollerValue != null ? `：${active.rollerValue}` : "（点小碟掷）"}
          </span>
          <span className="pill yellow">
            右席·麦麦(黄)：盘剩 {active.dishCount[1]} · 地盘 <b>{p1}</b>/{active.pegsPerSide} 👉
          </span>
        </div>
        <div className="th-demo-banner">{guideText}</div>
      </div>

      {/* 底部教师迷你助教工具栏（零阻塞、无毛玻璃开销） */}
      {!readOnly && (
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
                <p>多的一方把插钉拖进自己的地盘孔里，少的一方拖回自己旁边的盘子里；一样多都拖回盘子重掷！</p>
              </div>
              <div className="th-recap-item">
                <div className="step">4</div>
                <div className="icon">🏆</div>
                <h3>用完停止 · 比比地盘</h3>
                <p>等其中一人的插钉全部用完就停止游戏，最后比一比谁占的地盘大！</p>
              </div>
            </div>
            <div className="th-modal-foot">
              <button type="button" className="th-btn-hero" onClick={() => setShowRecap(false)}>
                记住啦，开始挑战！
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
