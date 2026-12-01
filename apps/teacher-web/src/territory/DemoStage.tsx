import { useEffect, useRef, useState } from "react";
import { numberVoiceKey, type PegColor, type RollerKind } from "@smart-classroom/territory-core";
import { Scene3DCanvas, type CameraPreset } from "./Scene3DCanvas";
import { teacherSound } from "./sound";

export interface DemoSyncPayload {
  roller: RollerKind;
  planted: [number, number];
  taken: [number, number];
  colors: [PegColor, PegColor];
  showCompareLines: boolean;
  rollerValue: number | null;
  rollTrigger: number;
  cheerSide: 0 | 1 | null;
  cameraPreset: CameraPreset;
  banner: string;
}

type DemoStep = "idle" | "p0_rolled" | "p0_taken" | "p1_rolled" | "p1_taken" | "revealed";

interface DemoStageProps {
  pegsPerSide: number;
  initialRoller?: RollerKind;
  onSync?: (payload: DemoSyncPayload) => void;
  onStartGame1?: () => void;
  onStartGame2?: () => void;
  readOnly?: boolean;
  externalState?: DemoSyncPayload | null;
}

export function DemoStage({
  pegsPerSide,
  initialRoller = "dice",
  onSync,
  onStartGame1,
  onStartGame2,
  readOnly = false,
  externalState = null
}: DemoStageProps) {
  const [roller, setRoller] = useState<RollerKind>(initialRoller);
  const [step, setStep] = useState<DemoStep>("idle");
  const [planted, setPlanted] = useState<[number, number]>([0, 0]);
  const [taken, setTaken] = useState<[number, number]>([0, 0]);
  const [rolls, setRolls] = useState<[number | null, number | null]>([null, null]);
  const [rollerValue, setRollerValue] = useState<number | null>(null);
  const [rollTrigger, setRollTrigger] = useState(0);
  const [showCompareLines, setShowCompareLines] = useState(false);
  const [cheerSide, setCheerSide] = useState<0 | 1 | null>(null);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("overview");
  const [banner, setBanner] = useState("派派（红钉）和麦麦（黄钉）准备好了！请点「派派掷骰子」开始演示");
  const [showRecap, setShowRecap] = useState(false);
  const [busy, setBusy] = useState(false);
  const timersRef = useRef<number[]>([]);

  const maxRoll = roller === "spinner" ? 7 : 6;
  const colors: [PegColor, PegColor] = ["red", "yellow"];

  function clearTimers() {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
  }

  useEffect(() => () => clearTimers(), []);

  // Broadcast to optional /screen display
  useEffect(() => {
    if (readOnly || !onSync) return;
    onSync({
      roller,
      planted,
      taken,
      colors,
      showCompareLines,
      rollerValue,
      rollTrigger,
      cheerSide,
      cameraPreset,
      banner
    });
  }, [roller, planted, taken, showCompareLines, rollerValue, rollTrigger, cheerSide, cameraPreset, banner, readOnly, onSync]);

  function switchRoller(next: RollerKind) {
    clearTimers();
    setBusy(false);
    setRoller(next);
    setStep("idle");
    setTaken([0, 0]);
    setRolls([null, null]);
    setRollerValue(null);
    setShowCompareLines(false);
    setCheerSide(null);
    setCameraPreset("overview");
    setBanner(
      next === "spinner"
        ? "第二局预告：骰子变成 1–7 数字转盘！玩法一模一样，试试转一转吧"
        : "派派（红钉）和麦麦（黄钉）准备好了！请点「派派掷骰子」开始演示"
    );
    if (next === "spinner") teacherSound.speakKeys(["game2_intro"]);
  }

  function resetDemo() {
    clearTimers();
    setBusy(false);
    setPlanted([0, 0]);
    setTaken([0, 0]);
    setRolls([null, null]);
    setRollerValue(null);
    setShowCompareLines(false);
    setCheerSide(null);
    setStep("idle");
    setCameraPreset("overview");
    setBanner("已重置演示棋盘！可以重新开始");
  }

  function doRoll(side: 0 | 1, fixedNum?: number) {
    if (busy) return;
    teacherSound.unlock();
    const num = fixedNum ?? 1 + Math.floor(Math.random() * maxRoll);
    setBusy(true);
    setCheerSide(null);
    setCameraPreset("overview");
    setRollerValue(num);
    setRollTrigger((v) => v + 1);
    setRolls((prev) => (side === 0 ? [num, prev[1]] : [prev[0], num]));

    const who = side === 0 ? "派派" : "麦麦";
    const act = roller === "spinner" ? "转到了" : "掷出了";
    setBanner(`${who}正在${roller === "spinner" ? "转转盘" : "掷骰子"}…`);

    for (let i = 0; i < 6; i += 1) {
      timersRef.current.push(window.setTimeout(() => teacherSound.sfxTick(i), i * 110));
    }

    const waitMs = roller === "spinner" ? 1200 : 860;
    timersRef.current.push(
      window.setTimeout(() => {
        setBusy(false);
        setStep(side === 0 ? "p0_rolled" : "p1_rolled");
        setBanner(`${who}${act}数字 ${num}！接下来请${who}拿出 ${num} 颗插钉`);
        const nk = numberVoiceKey(num);
        teacherSound.speakKeys([
          side === 0 ? "role_paipai" : "role_maimai",
          roller === "spinner" ? "spun_prefix" : "rolled_prefix",
          ...(nk ? [nk] : [])
        ]);
      }, waitMs)
    );
  }

  function doTake(side: 0 | 1) {
    if (busy) return;
    const raw = rolls[side];
    if (raw == null) return;
    const need = Math.min(raw, pegsPerSide - planted[side]);
    setBusy(true);
    const who = side === 0 ? "派派" : "麦麦";
    setBanner(`大家一起帮${who}数一数：`);
    for (let i = 1; i <= need; i += 1) {
      timersRef.current.push(
        window.setTimeout(() => {
          setTaken((prev) => (side === 0 ? [i, prev[1]] : [prev[0], i]));
          teacherSound.sfxPop(i);
          const nk = numberVoiceKey(i);
          if (nk) teacherSound.speakKeys([nk], true);
          setBanner(`${who}拿插钉：${i} 颗…`);
        }, i * 440)
      );
    }
    timersRef.current.push(
      window.setTimeout(() => {
        setBusy(false);
        if (side === 0) {
          setStep("p0_taken");
          setBanner(`派派拿好了 ${need} 颗红钉！现在轮到麦麦啦`);
        } else {
          setStep("p1_taken");
          setCameraPreset("compare");
          setBanner(`派派 ${taken[0]} 颗 vs 麦麦 ${need} 颗！请全班猜一猜：谁多？多几颗？`);
          teacherSound.speakKeys(["judge_start"]);
        }
      }, need * 440 + 360)
    );
  }

  function doReveal() {
    if (busy) return;
    setShowCompareLines(true);
    setCameraPreset("compare");
    setStep("revealed");
    teacherSound.sfxReveal();
    const [a, b] = taken;
    if (a === b) {
      setBanner(`一样多（都是 ${a} 颗）！规则说：一样多都不插，重来一次！`);
      teacherSound.speakKeys(["tie"]);
    } else if (a > b) {
      setCheerSide(0);
      setBanner(`看发光的地方！派派（红）多出 ${a - b} 颗 → 派派把 ${a} 颗全插进地盘，麦麦拿回盘子！`);
      teacherSound.speakKeys(["judge_reveal"]);
    } else {
      setCheerSide(1);
      setBanner(`看发光的地方！麦麦（黄）多出 ${b - a} 颗 → 麦麦把 ${b} 颗全插进地盘，派派拿回盘子！`);
      teacherSound.speakKeys(["judge_reveal"]);
    }
  }

  function doSettle() {
    if (busy) return;
    const [a, b] = taken;
    setShowCompareLines(false);
    if (a === b) {
      setTaken([0, 0]);
      setRolls([null, null]);
      setStep("idle");
      setCameraPreset("overview");
      setBanner("一样多都不插！开始下一回合，请派派再试一次");
      return;
    }
    const winSide: 0 | 1 = a > b ? 0 : 1;
    const addCount = winSide === 0 ? a : b;
    setBusy(true);
    setCameraPreset("territory");
    setBanner(`${winSide === 0 ? "派派" : "麦麦"}把插钉插进地盘，另一方的插钉飞回盘子！`);
    // Clear loser immediately
    setTaken((prev) => (winSide === 0 ? [prev[0], 0] : [0, prev[1]]));

    const startPlanted = planted[winSide];
    for (let i = 1; i <= addCount; i += 1) {
      timersRef.current.push(
        window.setTimeout(() => {
          setTaken((prev) => (winSide === 0 ? [addCount - i, 0] : [0, addCount - i]));
          setPlanted((prev) =>
            winSide === 0
              ? [Math.min(pegsPerSide, startPlanted + i), prev[1]]
              : [prev[0], Math.min(pegsPerSide, startPlanted + i)]
          );
          teacherSound.sfxPop(i + 2);
        }, i * 240)
      );
    }

    timersRef.current.push(
      window.setTimeout(() => {
        setBusy(false);
        setRolls([null, null]);
        setStep("idle");
        setCameraPreset("overview");
        const finalWin = Math.min(pegsPerSide, startPlanted + addCount);
        if (finalWin >= pegsPerSide) {
          teacherSound.sfxFanfare();
          setCameraPreset("territory");
          setBanner(`插钉用完啦！最后比一比，谁占的地盘大？`);
          teacherSound.speakKeys(["final_start"]);
        } else {
          setBanner("插好啦！可以继续演示下一回合，或者让小朋友们开始玩！");
        }
      }, addCount * 240 + 360)
    );
  }

  // Primary guided "下一步" CTA
  function primaryAction() {
    if (step === "idle") doRoll(0);
    else if (step === "p0_rolled") doTake(0);
    else if (step === "p0_taken") doRoll(1);
    else if (step === "p1_rolled") doTake(1);
    else if (step === "p1_taken") doReveal();
    else if (step === "revealed") doSettle();
  }

  const primaryLabel =
    step === "idle"
      ? `① 派派${roller === "spinner" ? "转转盘" : "掷骰子"}`
      : step === "p0_rolled"
        ? `② 派派按数取钉 (${rolls[0]})`
        : step === "p0_taken"
          ? `③ 麦麦${roller === "spinner" ? "转转盘" : "掷骰子"}`
          : step === "p1_rolled"
            ? `④ 麦麦按数取钉 (${rolls[1]})`
            : step === "p1_taken"
              ? "⑤ 一一对应 · 连线揭晓 ✨"
              : taken[0] === taken[1]
                ? "⑥ 一样多，重来一次"
                : "⑥ 多的插地盘 · 少的拿回";

  const activeProps: DemoSyncPayload = readOnly && externalState
    ? externalState
    : {
        roller,
        planted,
        taken,
        colors,
        showCompareLines,
        rollerValue,
        rollTrigger,
        cheerSide,
        cameraPreset,
        banner
      };

  return (
    <div className="th-stage-full">
      <Scene3DCanvas
        mode="demo"
        roller={activeProps.roller}
        pegsPerSide={pegsPerSide}
        planted={activeProps.planted}
        taken={activeProps.taken}
        colors={activeProps.colors}
        showCompareLines={activeProps.showCompareLines}
        showTerritoryCompare={false}
        rollerValue={activeProps.rollerValue}
        rollTrigger={activeProps.rollTrigger}
        cheerSide={activeProps.cheerSide}
        cameraPreset={activeProps.cameraPreset}
      />

      {/* Top floating scoreboard + banner */}
      <div className="th-3d-hud-top">
        <div className="th-demo-score">
          <span className="pill red">🦔 派派地盘：{activeProps.planted[0]}/{pegsPerSide}</span>
          <span className="pill yellow">🦔 麦麦地盘：{activeProps.planted[1]}/{pegsPerSide}</span>
        </div>
        <div className="th-demo-banner">{activeProps.banner}</div>
      </div>

      {/* Bottom teacher touch bar */}
      {!readOnly && (
        <div className="th-3d-hud-bottom">
          <div className="th-hud-group">
            <button
              type="button"
              className={`th-chip ${roller === "dice" ? "active" : ""}`}
              onClick={() => switchRoller("dice")}
            >
              🎲 第一局骰子 (1–6)
            </button>
            <button
              type="button"
              className={`th-chip ${roller === "spinner" ? "active" : ""}`}
              onClick={() => switchRoller("spinner")}
            >
              🎡 第二局转盘 (1–7)
            </button>
            <button
              type="button"
              className={`th-chip ${cameraPreset === "compare" ? "active" : ""}`}
              onClick={() => setCameraPreset((c) => (c === "compare" ? "overview" : "compare"))}
            >
              📷 {cameraPreset === "compare" ? "恢复全景" : "拉近比对区"}
            </button>
          </div>

          <div className="th-hud-group">
            {/* Optional quick number picker when waiting to roll so teacher can force a tie or specific example */}
            {(step === "idle" || step === "p0_taken") && !busy && (
              <div className="th-pick-num" title="也可直接点指定数字演示（例如故意演示一样多）">
                <span>指定点数：</span>
                {Array.from({ length: maxRoll }, (_, i) => i + 1).map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="th-num-dot"
                    onClick={() => doRoll(step === "idle" ? 0 : 1, n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            )}

            <button type="button" className="th-btn-hero" disabled={busy} onClick={primaryAction}>
              {busy ? "演示中…" : primaryLabel}
            </button>
          </div>

          <div className="th-hud-group">
            <button type="button" className="th-chip" onClick={() => setShowRecap(true)}>
              📋 规则复述卡
            </button>
            <button type="button" className="th-chip" onClick={resetDemo}>
              🔄 重置演示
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

      {/* 4-Step Rule Recap Modal (教材P78 复述规则) */}
      {showRecap && (
        <div className="th-modal-backdrop" onClick={() => setShowRecap(false)}>
          <div className="th-modal-card wide" onClick={(e) => e.stopPropagation()}>
            <h2>《占地盘》游戏四步口诀</h2>
            <div className="th-recap-grid">
              <div className="th-recap-item">
                <div className="step">1</div>
                <div className="icon">🤝</div>
                <h3>定角色 · 选颜色</h3>
                <p>商量谁当派派、谁当麦麦，各自选一种颜色的插钉，决定谁先开始。</p>
              </div>
              <div className="th-recap-item">
                <div className="step">2</div>
                <div className="icon">{roller === "spinner" ? "🎡" : "🎲"}</div>
                <h3>按数取钉 · 比多少</h3>
                <p>轮流{roller === "spinner" ? "转转盘（1–7）" : "掷骰子（1–6）"}，拿一样多的插钉沿木棍一个对一个排好。</p>
              </div>
              <div className="th-recap-item">
                <div className="step">3</div>
                <div className="icon">📌</div>
                <h3>多的插 · 少的拿回</h3>
                <p>插钉多的一方把插钉插到地盘上，少的拿回盘子；一样多都不插，重来一次。</p>
              </div>
              <div className="th-recap-item">
                <div className="step">4</div>
                <div className="icon">🏆</div>
                <h3>用完结束 · 比地盘</h3>
                <p>一方插钉用完，游戏结束，最后比一比谁占的地盘更大！</p>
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
