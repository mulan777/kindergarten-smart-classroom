import { useEffect, useMemo, useRef, useState } from "react";
import {
  MAX_SLOTS,
  findKid,
  isSetup,
  numberVoiceKey,
  other,
  requiredTake,
  supplyOf,
  type Judgement,
  type Kid,
  type KidAction,
  type MatchState,
  type PegColor,
  type Role,
  type SideIndex,
  type VoiceKey
} from "@smart-classroom/territory-core";
import { DiceWidget } from "./DiceWidget";
import { HedgehogSvg, PegSvg } from "./HedgehogSvg";
import { SpinnerWheel } from "./SpinnerWheel";
import { sound } from "./sound";

interface TerritoryBoardProps {
  match: MatchState;
  kids: Kid[];
  takenKidIds: string[];
  connected: boolean;
  onAction: (action: KidAction) => void;
  onSwitchTablet: () => void;
}

function roleName(r: Role | null) {
  return r === "paipai" ? "派派" : r === "maimai" ? "麦麦" : "";
}

export function TerritoryBoard({
  match,
  kids,
  takenKidIds,
  connected,
  onAction,
  onSwitchTablet
}: TerritoryBoardProps) {
  const [rollSignals, setRollSignals] = useState<[number, number]>([0, 0]);
  const [banner, setBanner] = useState<{ text: string; tone: "info" | "ok" | "warn"; side: SideIndex | null } | null>(
    null
  );
  const [dragGhost, setDragGhost] = useState<{ x: number; y: number; color: PegColor; side: SideIndex } | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const lastFeedbackId = useRef<number>(match.feedback?.id ?? 0);
  const lastPhaseKey = useRef<string>("");

  const kid0 = findKid({ kids }, match.sides[0].kidId);
  const kid1 = findKid({ kids }, match.sides[1].kidId);
  const color0: PegColor = match.sides[0].color ?? "red";
  const color1: PegColor = match.sides[1].color ?? "yellow";
  const takenElsewhereSet = useMemo(() => new Set(takenKidIds), [takenKidIds]);

  // Voice & animation reactions to state transitions
  useEffect(() => {
    const phaseKey = `${match.matchId}:${match.phase}:${match.roundNo}:${match.turn}`;
    if (phaseKey === lastPhaseKey.current) return;
    lastPhaseKey.current = phaseKey;

    if (match.phase === "pick_kid") {
      sound.speakKeys([match.preassigned ? "confirm_kid" : "pick_kid"]);
    } else if (match.phase === "pick_role") {
      sound.speakKeys(["pick_role"]);
    } else if (match.phase === "pick_color") {
      sound.speakKeys(["pick_color"]);
    } else if (match.phase === "pick_first") {
      sound.speakKeys(["pick_first"]);
    } else if (match.phase === "roll" && match.turn != null) {
      const turnSide = match.sides[match.turn];
      const roleKey: VoiceKey | null =
        turnSide.role === "paipai" ? "role_paipai" : turnSide.role === "maimai" ? "role_maimai" : null;
      const turnKey: VoiceKey = match.config.roller === "spinner" ? "turn_spinner" : "turn_dice";
      sound.speakKeys(roleKey ? [roleKey, turnKey] : [turnKey]);
    } else if (match.phase === "judge") {
      sound.speakKeys(["judge_start"]);
    } else if (match.phase === "plant") {
      sound.speakKeys(["plant_hint"]);
    } else if (match.phase === "final_judge") {
      sound.sfxFanfare();
      sound.speakKeys(["final_start"]);
    } else if (match.phase === "finished") {
      sound.sfxFanfare();
      sound.speakKeys(["final_done"]);
    }
  }, [match.matchId, match.phase, match.roundNo, match.turn, match.preassigned, match.config.roller]);

  // Voice & banner reactions to feedback events
  useEffect(() => {
    const fb = match.feedback;
    if (!fb || fb.id === lastFeedbackId.current) return;
    lastFeedbackId.current = fb.id;

    if (fb.kind === "rolled" && fb.side != null) {
      const side = fb.side;
      setRollSignals((prev) => (side === 0 ? [prev[0] + 1, prev[1]] : [prev[0], prev[1] + 1]));
      const val = match.sides[side].roll;
      const need = requiredTake(match, side);
      const isShort = val != null && need < val;
      const nKey = val != null ? numberVoiceKey(val) : null;
      const prefix: VoiceKey = match.config.roller === "spinner" ? "spun_prefix" : "rolled_prefix";
      const delay = match.config.roller === "spinner" ? 1120 : 680;
      const timer = window.setTimeout(() => {
        const keys: VoiceKey[] = [prefix];
        if (nKey) keys.push(nKey);
        keys.push(isShort ? "take_left_hint" : "take_hint");
        sound.speakKeys(keys);
      }, delay);
      return () => window.clearTimeout(timer);
    }

    if (fb.kind === "take_wrong") {
      sound.sfxGentleOops();
      sound.speakKeys(["take_wrong"]);
      setBanner({ text: "和上面的数字一样多吗？请好朋友帮你看看！", tone: "warn", side: fb.side });
    } else if (fb.kind === "take_ok") {
      sound.sfxFanfare();
      setBanner({ text: "拿对啦，真棒！", tone: "ok", side: fb.side });
    } else if (fb.kind === "judge_wrong") {
      sound.sfxGentleOops();
      sound.speakKeys(["judge_wrong"]);
      setBanner({ text: "一个对一个连起来看看，谁有多出来的？", tone: "warn", side: null });
    } else if (fb.kind === "judge_reveal") {
      sound.speakKeys(["judge_reveal"]);
      setBanner({ text: "看发光的地方！多的一方插进地盘吧！", tone: "info", side: null });
    } else if (fb.kind === "judge_right") {
      sound.sfxFanfare();
      sound.speakKeys(["judge_right", "plant_hint"]);
      setBanner({ text: "都比对啦！多的一方把插钉插进地盘！", tone: "ok", side: null });
    } else if (fb.kind === "tie") {
      sound.sfxFanfare();
      sound.speakKeys(["tie"]);
      setBanner({ text: "一样多！都不插，再来一次吧！", tone: "info", side: null });
    } else if (fb.kind === "final_wrong") {
      sound.sfxGentleOops();
      sound.speakKeys(["final_wrong"]);
      setBanner({ text: "一列对一列看一看，哪边占的格子更多？", tone: "warn", side: null });
    } else if (fb.kind === "final_right") {
      sound.sfxFanfare();
      sound.speakKeys(["final_right"]);
      setBanner({ text: "太棒啦，比对啦！", tone: "ok", side: null });
    }
  }, [match.feedback]);

  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(null), 3200);
    return () => window.clearTimeout(t);
  }, [banner]);

  function emit(action: KidAction) {
    sound.unlock();
    if (action.type === "take_add") {
      const nextCount = match.sides[action.side].taken + 1;
      sound.sfxPop(nextCount);
      const nk = numberVoiceKey(nextCount);
      if (nk) sound.speakKeys([nk], true);
    } else if (action.type === "take_remove") {
      sound.sfxRemove();
    } else if (action.type === "plant") {
      sound.sfxPlant(match.sides[action.side].planted);
    } else if (action.type === "help" && action.on) {
      sound.speakKeys(["help_sent"]);
    }
    onAction(action);
  }

  // Pointer drag-or-tap from peg dish to board during `take`
  function startDishPointer(e: React.PointerEvent, side: SideIndex) {
    if (match.phase !== "take" || match.turn !== side) return;
    if (supplyOf(match, side) <= 0 || match.sides[side].taken >= MAX_SLOTS) return;
    e.preventDefault();
    sound.unlock();
    const startX = e.clientX;
    const startY = e.clientY;
    const color = side === 0 ? color0 : color1;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 16) moved = true;
      if (moved) setDragGhost({ x: ev.clientX, y: ev.clientY, color, side });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setDragGhost(null);
      if (!moved) {
        emit({ type: "take_add", side });
        return;
      }
      const rect = boardRef.current?.getBoundingClientRect();
      if (rect && ev.clientX >= rect.left - 24 && ev.clientX <= rect.right + 24 && ev.clientY >= rect.top - 24 && ev.clientY <= rect.bottom + 24) {
        emit({ type: "take_add", side });
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function startBadgeHold() {
    longPressTimer.current = window.setTimeout(() => {
      onSwitchTablet();
    }, 1400);
  }
  function cancelBadgeHold() {
    if (longPressTimer.current != null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  // === Setup phases: split-screen facing panels ===
  if (isSetup(match)) {
    return (
      <div className="t-setup-root">
        <div className="t-setup-half t-rotated">
          <SetupHalf
            side={1}
            match={match}
            kids={kids}
            takenElsewhere={takenElsewhereSet}
            onAction={emit}
          />
        </div>

        <div className="t-setup-divider">
          <button
            type="button"
            className="t-tablet-pill"
            onPointerDown={startBadgeHold}
            onPointerUp={cancelBadgeHold}
            onPointerLeave={cancelBadgeHold}
          >
            <span className={`t-dot ${connected ? "on" : "off"}`} />
            {match.tablet}号平板 · {match.config.gameNo === 1 ? "第一局 骰子1-6" : "第二局 转盘1-7"}
          </button>
        </div>

        <div className="t-setup-half">
          <SetupHalf
            side={0}
            match={match}
            kids={kids}
            takenElsewhere={takenElsewhereSet}
            onAction={emit}
          />
        </div>
      </div>
    );
  }

  // === Active game board ===
  const colsPerRow = 10;
  const rowsCount = match.config.pegsPerSide > 10 ? 2 : 1;
  const minTaken = Math.min(match.sides[0].taken, match.sides[1].taken);
  const minPlanted = Math.min(match.sides[0].planted, match.sides[1].planted);
  const showRoundLines = match.showMatchLines && (match.phase === "judge" || match.phase === "plant");
  const showFinalLines = match.showMatchLines && (match.phase === "final_judge" || match.phase === "finished");

  return (
    <div className="t-game-root">
      {/* Left column: player cards + center pill */}
      <aside className="t-left-col">
        <div className="t-id-half t-rotated">
          <PlayerBadge
            side={1}
            kid={kid1}
            match={match}
            color={color1}
            isTurn={match.turn === 1}
            onHelp={(on) => emit({ type: "help", side: 1, on })}
          />
        </div>

        <div className="t-mid-info">
          <button
            type="button"
            className="t-tablet-pill small"
            onPointerDown={startBadgeHold}
            onPointerUp={cancelBadgeHold}
            onPointerLeave={cancelBadgeHold}
            title="长按切换平板号"
          >
            <span className={`t-dot ${connected ? "on" : "off"}`} />
            {match.tablet}号
          </button>
          <span className="t-round-tag">
            {match.config.gameNo === 1 ? "骰子" : "转盘"} · 第{Math.max(1, match.roundNo)}轮
          </span>
        </div>

        <div className="t-id-half">
          <PlayerBadge
            side={0}
            kid={kid0}
            match={match}
            color={color0}
            isTurn={match.turn === 0}
            onHelp={(on) => emit({ type: "help", side: 0, on })}
          />
        </div>
      </aside>

      {/* Center column: physical-faithful 底卡5 wooden pegboard (shared left-to-right columns!) */}
      <main className="t-board-col" ref={boardRef}>
        <div className="t-pegboard">
          {/* Top banner (for Side 1, rotated 180°) */}
          {banner && (banner.side === null || banner.side === 1) && (
            <div className={`t-toast t-toast-top t-rotated tone-${banner.tone}`}>{banner.text}</div>
          )}
          {/* Bottom banner (for Side 0) */}
          {banner && (banner.side === null || banner.side === 0) && (
            <div className={`t-toast t-toast-bottom tone-${banner.tone}`}>{banner.text}</div>
          )}

          {/* Side 1 Territory (top, aligned col 0..9 left-to-right) */}
          <div
            className={`t-territory ${match.phase === "plant" && match.turn === 1 ? "t-plant-target" : ""}`}
            onClick={() => {
              if (match.phase === "plant" && match.turn === 1) emit({ type: "plant", side: 1 });
            }}
          >
            {Array.from({ length: rowsCount }, (_, r) => (
              <div className="t-hole-row" key={r}>
                {Array.from({ length: colsPerRow }, (_, c) => {
                  const idx = r * colsPerRow + c;
                  const filled = idx < match.sides[1].planted;
                  const nextHole = match.phase === "plant" && match.turn === 1 && idx === match.sides[1].planted;
                  const extraFinal = showFinalLines && filled && idx >= minPlanted;
                  return (
                    <div
                      key={c}
                      className={`t-hole ${filled ? "filled" : ""} ${nextHole ? "next-hole" : ""} ${extraFinal ? "extra-glow" : ""}`}
                    >
                      {filled ? <PegSvg color={color1} size={34} glow={extraFinal} /> : <span className="t-hole-dot" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Center Comparison Strip: Side 1 track + wooden stick + Side 0 track */}
          <div className="t-compare-zone">
            <div className="t-start-flag" title="从这里排起，一个对一个">
              🚩
            </div>

            <div className="t-tracks-wrap">
              {/* Side 1 comparison row */}
              <div className="t-compare-row">
                {Array.from({ length: MAX_SLOTS }, (_, i) => {
                  const filled = i < match.sides[1].taken;
                  const canAdd = match.phase === "take" && match.turn === 1 && i === match.sides[1].taken && supplyOf(match, 1) > 0;
                  const canRemove = match.phase === "take" && match.turn === 1 && filled;
                  const canPlant = match.phase === "plant" && match.turn === 1 && filled;
                  const isExtra = showRoundLines && filled && i >= minTaken;
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`t-slot ${filled ? "filled" : ""} ${canAdd ? "can-add" : ""} ${canPlant ? "can-plant" : ""} ${isExtra ? "extra-glow" : ""}`}
                      onClick={() => {
                        if (canAdd) emit({ type: "take_add", side: 1 });
                        else if (canRemove) emit({ type: "take_remove", side: 1 });
                        else if (canPlant) emit({ type: "plant", side: 1 });
                      }}
                    >
                      {filled ? <PegSvg color={color1} size={40} glow={isExtra || canPlant} /> : <span className="t-slot-idx">{i + 1}</span>}
                    </button>
                  );
                })}
              </div>

              {/* Wooden Divider Stick + 1-to-1 correspondence connectors */}
              <div className="t-stick-wrap">
                <div className="t-stick">
                  {Array.from({ length: MAX_SLOTS }, (_, i) => {
                    const paired = showRoundLines && i < minTaken;
                    return (
                      <div key={i} className="t-stick-cell">
                        <span className="t-stick-notch" />
                        {paired && <span className="t-match-beam" />}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Side 0 comparison row */}
              <div className="t-compare-row">
                {Array.from({ length: MAX_SLOTS }, (_, i) => {
                  const filled = i < match.sides[0].taken;
                  const canAdd = match.phase === "take" && match.turn === 0 && i === match.sides[0].taken && supplyOf(match, 0) > 0;
                  const canRemove = match.phase === "take" && match.turn === 0 && filled;
                  const canPlant = match.phase === "plant" && match.turn === 0 && filled;
                  const isExtra = showRoundLines && filled && i >= minTaken;
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`t-slot ${filled ? "filled" : ""} ${canAdd ? "can-add" : ""} ${canPlant ? "can-plant" : ""} ${isExtra ? "extra-glow" : ""}`}
                      onClick={() => {
                        if (canAdd) emit({ type: "take_add", side: 0 });
                        else if (canRemove) emit({ type: "take_remove", side: 0 });
                        else if (canPlant) emit({ type: "plant", side: 0 });
                      }}
                    >
                      {filled ? <PegSvg color={color0} size={40} glow={isExtra || canPlant} /> : <span className="t-slot-idx">{i + 1}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Side 0 Territory (bottom, aligned col 0..9 left-to-right) */}
          <div
            className={`t-territory ${match.phase === "plant" && match.turn === 0 ? "t-plant-target" : ""}`}
            onClick={() => {
              if (match.phase === "plant" && match.turn === 0) emit({ type: "plant", side: 0 });
            }}
          >
            {Array.from({ length: rowsCount }, (_, r) => (
              <div className="t-hole-row" key={r}>
                {Array.from({ length: colsPerRow }, (_, c) => {
                  const idx = r * colsPerRow + c;
                  const filled = idx < match.sides[0].planted;
                  const nextHole = match.phase === "plant" && match.turn === 0 && idx === match.sides[0].planted;
                  const extraFinal = showFinalLines && filled && idx >= minPlanted;
                  return (
                    <div
                      key={c}
                      className={`t-hole ${filled ? "filled" : ""} ${nextHole ? "next-hole" : ""} ${extraFinal ? "extra-glow" : ""}`}
                    >
                      {filled ? <PegSvg color={color0} size={34} glow={extraFinal} /> : <span className="t-hole-dot" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* Right column: controls & peg dish per player */}
      <aside className="t-right-col">
        <div className="t-ctrl-half t-rotated">
          <ActionPanel
            side={1}
            match={match}
            color={color1}
            rollSignal={rollSignals[1]}
            onAction={emit}
            onDishPointerDown={(e) => startDishPointer(e, 1)}
          />
        </div>
        <div className="t-ctrl-sep" />
        <div className="t-ctrl-half">
          <ActionPanel
            side={0}
            match={match}
            color={color0}
            rollSignal={rollSignals[0]}
            onAction={emit}
            onDishPointerDown={(e) => startDishPointer(e, 0)}
          />
        </div>
      </aside>

      {/* Floating dragged peg ghost */}
      {dragGhost && (
        <div
          className="t-drag-ghost"
          style={{ left: dragGhost.x, top: dragGhost.y }}
        >
          <PegSvg color={dragGhost.color} size={52} glow />
        </div>
      )}
    </div>
  );
}

function PlayerBadge({
  side,
  kid,
  match,
  color,
  isTurn,
  onHelp
}: {
  side: SideIndex;
  kid: Kid | null;
  match: MatchState;
  color: PegColor;
  isTurn: boolean;
  onHelp: (on: boolean) => void;
}) {
  const s = match.sides[side];
  return (
    <div className={`t-player-card ${isTurn ? "active-turn" : ""}`}>
      <div className="t-player-top">
        <span className="t-avatar-circle" style={{ background: kid?.color ?? "#eee" }}>
          {kid?.animal ?? "🙂"}
        </span>
        <div className="t-player-meta">
          <div className="t-player-name">{kid?.name ?? "小朋友"}</div>
          <div className="t-player-role">
            {s.role && <HedgehogSvg role={s.role} size={22} />}
            <span>{roleName(s.role)}</span>
          </div>
        </div>
      </div>

      <div className="t-score-pill">
        <PegSvg color={color} size={20} />
        <span>
          地盘 <b>{s.planted}</b>/{match.config.pegsPerSide}
        </span>
      </div>

      <button
        type="button"
        className={`t-help-btn ${s.needsHelp ? "on" : ""}`}
        onClick={() => onHelp(!s.needsHelp)}
      >
        {s.needsHelp ? "🙋 已叫老师" : "🙋 找老师"}
      </button>
    </div>
  );
}

function ActionPanel({
  side,
  match,
  color,
  rollSignal,
  onAction,
  onDishPointerDown
}: {
  side: SideIndex;
  match: MatchState;
  color: PegColor;
  rollSignal: number;
  onAction: (action: KidAction) => void;
  onDishPointerDown: (e: React.PointerEvent) => void;
}) {
  const s = match.sides[side];
  const opp = match.sides[other(side)];
  const supply = supplyOf(match, side);
  const need = requiredTake(match, side);
  const isMyRoll = match.phase === "roll" && match.turn === side;
  const isMyTake = match.phase === "take" && match.turn === side;
  const isMyPlant = match.phase === "plant" && match.turn === side;

  if (match.phase === "judge" || match.phase === "final_judge") {
    const isFinal = match.phase === "final_judge";
    const picked = s.judgement;
    const choose = (j: Judgement) =>
      onAction(isFinal ? { type: "final_judge", side, judgement: j } : { type: "judge", side, judgement: j });

    return (
      <div className="t-panel-box t-judge-panel">
        <div className="t-panel-title">{isFinal ? "谁的地盘大？" : "谁的插钉多？"}</div>
        {picked ? (
          <div className="t-wait-partner">
            <span className="t-check-big">✓</span>
            <span>选好啦，等好朋友…</span>
          </div>
        ) : (
          <div className="t-judge-btns">
            <button type="button" className="t-jbtn j-more" onClick={() => choose("me_more")}>
              {isFinal ? "🏆 我地盘大" : "👍 我多"}
            </button>
            <button type="button" className="t-jbtn j-same" onClick={() => choose("same")}>
              {isFinal ? "🤝 一样大" : "🤝 一样多"}
            </button>
            <button type="button" className="t-jbtn j-less" onClick={() => choose("me_less")}>
              {isFinal ? "🌱 对方大" : "👌 我少"}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (match.phase === "tie") {
    return (
      <div className="t-panel-box t-tie-panel">
        <div className="t-panel-title">🤝 一样多！都不插</div>
        <button
          type="button"
          className="t-big-btn primary t-pulse"
          onClick={() => onAction({ type: "next_round", side })}
        >
          {match.config.roller === "spinner" ? "再转一次 🎡" : "再掷一次 🎲"}
        </button>
      </div>
    );
  }

  if (match.phase === "finished") {
    const diff = Math.abs(s.planted - opp.planted);
    const label =
      s.planted > opp.planted
        ? `我的地盘更大！(多 ${diff} 格)`
        : s.planted < opp.planted
          ? `对方地盘更大！(差 ${diff} 格)`
          : "一样大！平手！";
    return (
      <div className="t-panel-box t-finish-panel">
        <div className="t-finish-star">🌟</div>
        <div className="t-finish-score">
          {s.planted} 格 : {opp.planted} 格
        </div>
        <div className="t-finish-label">{label}</div>
      </div>
    );
  }

  const plantRemain = Math.min(s.taken, Math.max(0, match.config.pegsPerSide - s.planted));
  if (isMyPlant) {
    return (
      <div className="t-panel-box t-plant-panel">
        <div className="t-panel-title">把插钉插进地盘！</div>
        <button
          type="button"
          className="t-big-btn plant t-pulse"
          onClick={() => onAction({ type: "plant", side })}
        >
          <PegSvg color={color} size={30} />
          <span>插 1 颗 (还需 {plantRemain})</span>
        </button>
      </div>
    );
  }

  return (
    <div className="t-panel-box">
      {/* Roller: Dice (Game 1) OR Spinner 1-7 (Game 2) */}
      <div className="t-roller-area">
        {match.config.roller === "spinner" ? (
          <SpinnerWheel
            value={s.roll}
            canRoll={isMyRoll}
            onRoll={() => onAction({ type: "roll", side })}
            rollSignal={rollSignal}
          />
        ) : (
          <DiceWidget
            value={s.roll}
            canRoll={isMyRoll}
            onRoll={() => onAction({ type: "roll", side })}
            rollSignal={rollSignal}
          />
        )}
      </div>

      {/* Peg dish + confirm button */}
      <div className="t-dish-area">
        <div
          className={`t-dish ${isMyTake && supply > 0 ? "t-dish-active" : ""}`}
          onPointerDown={onDishPointerDown}
          role="button"
          tabIndex={0}
        >
          <div className="t-dish-pegs">
            {Array.from({ length: Math.min(supply, 5) }, (_, i) => (
              <PegSvg key={i} color={color} size={22} />
            ))}
          </div>
          <span className="t-dish-label">
            {isMyTake
              ? "点/拖拿插钉 (+1)"
              : `还差 ${Math.max(0, match.config.pegsPerSide - s.planted)} 格占满`}
          </span>
        </div>

        {isMyTake && (
          <div className="t-take-actions">
            {s.roll != null && need < s.roll && (
              <div className="t-short-hint">盘子只剩 {need} 颗，全拿吧！</div>
            )}
            <div className="t-take-row">
              {s.taken > 0 && (
                <button
                  type="button"
                  className="t-mini-btn"
                  onClick={() => onAction({ type: "take_remove", side })}
                >
                  放回1颗
                </button>
              )}
              <button
                type="button"
                className={`t-confirm-btn ${s.taken > 0 ? "ready" : ""}`}
                disabled={s.taken === 0}
                onClick={() => onAction({ type: "take_confirm", side })}
              >
                ✓ 拿好了 ({s.taken})
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SetupHalf({
  side,
  match,
  kids,
  takenElsewhere,
  onAction
}: {
  side: SideIndex;
  match: MatchState;
  kids: Kid[];
  takenElsewhere: Set<string>;
  onAction: (action: KidAction) => void;
}) {
  const s = match.sides[side];
  const opp = match.sides[other(side)];

  if (match.phase === "pick_kid") {
    if (match.preassigned) {
      const myKid = findKid({ kids }, s.kidId);
      return (
        <div className="t-setup-card">
          <div className="t-setup-title">抽签新搭档 · 找到自己！</div>
          <div className="t-preassign-box">
            <span className="t-preassign-emoji" style={{ background: myKid?.color ?? "#eee" }}>
              {myKid?.animal ?? "🙂"}
            </span>
            <div className="t-preassign-name">{myKid?.name ?? "小朋友"}</div>
            {s.confirmed ? (
              <div className="t-confirmed-pill">✓ 准备好啦，等好朋友…</div>
            ) : (
              <button
                type="button"
                className="t-big-btn primary t-pulse"
                onClick={() => s.kidId && onAction({ type: "pick_kid", side, kidId: s.kidId })}
              >
                是我！准备好了 ✓
              </button>
            )}
          </div>
        </div>
      );
    }

    const pickedKid = findKid({ kids }, s.kidId);
    if (s.confirmed && pickedKid) {
      return (
        <div className="t-setup-card">
          <div className="t-preassign-box">
            <span className="t-preassign-emoji" style={{ background: pickedKid.color }}>
              {pickedKid.animal}
            </span>
            <div className="t-preassign-name">{pickedKid.name}</div>
            <div className="t-confirmed-pill">✓ 选好啦，等对面的好朋友…</div>
            <button type="button" className="t-mini-btn" onClick={() => onAction({ type: "unpick_kid", side })}>
              点错了，重选
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="t-setup-card">
        <div className="t-setup-title">点一点自己的动物头像</div>
        <div className="t-kid-grid">
          {kids.map((k) => {
            const disabled = !k.present || opp.kidId === k.id || takenElsewhere.has(k.id);
            return (
              <button
                key={k.id}
                type="button"
                disabled={disabled}
                className={`t-kid-chip ${disabled ? "disabled" : ""}`}
                style={{ background: disabled ? "#e5e7eb" : k.color }}
                onClick={() => onAction({ type: "pick_kid", side, kidId: k.id })}
              >
                <span className="t-kid-emoji">{k.animal}</span>
                <span className="t-kid-name">{k.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (match.phase === "pick_role") {
    const myKid = findKid({ kids }, s.kidId);
    return (
      <div className="t-setup-card">
        <div className="t-setup-title">
          {myKid?.animal} {myKid?.name}：商量一下，你想当谁？
        </div>
        <div className="t-choice-row">
          {(["paipai", "maimai"] as Role[]).map((role) => {
            const takenByOpp = opp.role === role;
            const mine = s.role === role;
            return (
              <button
                key={role}
                type="button"
                disabled={takenByOpp}
                className={`t-choice-card ${mine ? "selected" : ""} ${takenByOpp ? "taken" : ""}`}
                onClick={() => onAction({ type: "pick_role", side, role })}
              >
                <HedgehogSvg role={role} size={64} />
                <span className="t-choice-name">{roleName(role)}</span>
                {takenByOpp && <span className="t-choice-sub">好朋友选啦</span>}
                {mine && <span className="t-choice-sub ok">✓ 我当{roleName(role)}</span>}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (match.phase === "pick_color") {
    const myKid = findKid({ kids }, s.kidId);
    return (
      <div className="t-setup-card">
        <div className="t-setup-title">
          {myKid?.animal} {myKid?.name}：选一种颜色的插钉
        </div>
        <div className="t-choice-row">
          {(["red", "yellow"] as PegColor[]).map((c) => {
            const takenByOpp = opp.color === c;
            const mine = s.color === c;
            return (
              <button
                key={c}
                type="button"
                disabled={takenByOpp}
                className={`t-choice-card ${mine ? "selected" : ""} ${takenByOpp ? "taken" : ""}`}
                onClick={() => onAction({ type: "pick_color", side, color: c })}
              >
                <PegSvg color={c} size={62} />
                <span className="t-choice-name">{c === "red" ? "红色插钉" : "黄色插钉"}</span>
                {takenByOpp && <span className="t-choice-sub">好朋友选啦</span>}
                {mine && <span className="t-choice-sub ok">✓ 选好啦</span>}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // pick_first
  const myKid = findKid({ kids }, s.kidId);
  return (
    <div className="t-setup-card">
      <div className="t-setup-title">
        {myKid?.animal} {myKid?.name}（{roleName(s.role)}）：商量一下，谁先开始？
      </div>
      <button
        type="button"
        className="t-big-btn primary t-pulse"
        onClick={() => onAction({ type: "pick_first", side })}
      >
        🙋 我先{match.config.roller === "spinner" ? "转转盘" : "掷骰子"}！
      </button>
    </div>
  );
}
