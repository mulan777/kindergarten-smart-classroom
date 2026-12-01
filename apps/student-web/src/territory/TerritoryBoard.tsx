import { useEffect, useMemo, useRef, useState } from "react";
import {
  findKid,
  hasOneSideFilledAllHoles,
  numberVoiceKey,
  other,
  plantedOf,
  reduceMatch,
  stickOf,
  type Kid,
  type KidAction,
  type KidSeatBinding,
  type MatchState,
  type PegZone,
  type SideIndex,
  type VoiceKey
} from "@smart-classroom/territory-core";
import { HedgehogSvg, PegSvg } from "./HedgehogSvg";
import { TactileBoard3D } from "./TactileBoard3D";
import { sound } from "./sound";

interface TerritoryBoardProps {
  match: MatchState;
  kids: Kid[];
  seatBindings: Record<string, KidSeatBinding>;
  connected: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onAction: (action: KidAction, onRejected?: (err: string) => void) => void;
  onSwitchTablet: () => void;
}

export function TerritoryBoard({
  match,
  kids,
  seatBindings,
  connected,
  muted,
  onToggleMute,
  onAction,
  onSwitchTablet
}: TerritoryBoardProps) {
  // 0ms 本地乐观状态：手指拖动、掷骰、入座立即生效，不等远程服务器往返！
  const [optMatch, setOptMatch] = useState<MatchState>(match);
  const [toast, setToast] = useState<string | null>(null);
  const [alignFinished, setAlignFinished] = useState(false);

  const longPressTimer = useRef<number | null>(null);
  const lastPhaseRef = useRef<string>("");
  const lastRollSeqRef = useRef<number>(match.rollSeq);

  // 当服务端推来更新版本或新 matchId 时同步
  useEffect(() => {
    setOptMatch((prev) => {
      if (prev.matchId !== match.matchId) {
        setAlignFinished(false);
        return match;
      }
      if (match.version >= prev.version) return match;
      return prev;
    });
  }, [match]);

  const takenElsewhereSet = useMemo(() => {
    const s = new Set<string>();
    for (const b of Object.values(seatBindings)) {
      if (b.tablet !== match.tablet) s.add(b.kidId);
    }
    return s;
  }, [seatBindings, match.tablet]);

  // 阶段切换温和语音（绝不啰嗦打断孩子自己商量）
  useEffect(() => {
    const key = `${optMatch.matchId}:${optMatch.phase}`;
    if (key === lastPhaseRef.current) return;
    lastPhaseRef.current = key;
    if (optMatch.phase === "seat") {
      sound.speakKeys([optMatch.preassigned ? "confirm_kid" : "pick_kid"]);
    } else if (optMatch.phase === "finished") {
      sound.sfxFanfare();
      sound.speakKeys(["final_start"]);
    }
  }, [optMatch.matchId, optMatch.phase, optMatch.preassigned]);

  // 掷骰子/转转盘报数语音（兼容对端同步或本地触发）
  useEffect(() => {
    if (optMatch.rollSeq === lastRollSeqRef.current) return;
    lastRollSeqRef.current = optMatch.rollSeq;
    const val = optMatch.rollerValue;
    if (val == null) return;
    if (optMatch.config.roller === "dice") {
      sound.sfxDiceClatter();
    } else {
      for (let i = 0; i < 6; i += 1) {
        window.setTimeout(() => sound.sfxTick(i), i * 115);
      }
    }
    const delay = optMatch.config.roller === "spinner" ? 950 : 620;
    const timer = window.setTimeout(() => {
      const prefix: VoiceKey = optMatch.config.roller === "spinner" ? "spun_prefix" : "rolled_prefix";
      const nk = numberVoiceKey(val);
      sound.speakKeys(nk ? [prefix, nk] : [prefix]);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [optMatch.rollSeq, optMatch.rollerValue, optMatch.config.roller]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  function dispatchOptimistic(action: KidAction) {
    sound.unlock();
    const res = reduceMatch(optMatch, action, {
      now: Date.now(),
      rng: Math.random,
      kids,
      kidIdsTakenElsewhere: takenElsewhereSet
    });
    if (res.error) {
      sound.sfxGentleOops();
      setToast(res.error);
      return;
    }

    // 针对在本地随机的 roll，服务端仍以权威随机为准；而移钉/入座/开关光束 100% 确定性 0ms 乐观渲染！
    if (action.type !== "roll") {
      setOptMatch(res.state);
      if (action.type === "move_peg") {
        if (action.to.zone === "stick") {
          const nextCnt = stickOf(res.state.sides[action.side]);
          sound.sfxStickSnap(nextCnt);
        } else if (action.to.zone === "hole") {
          sound.sfxHolePlug(plantedOf(res.state.sides[action.side]));
        } else if (action.to.zone === "dish") {
          sound.sfxReturnDish();
        }
      } else if (action.type === "help" && action.on) {
        sound.speakKeys(["help_sent"]);
      }
    }

    onAction(action, (serverErr) => {
      setOptMatch(match);
      setToast(serverErr);
    });
  }

  function startHoldSwitch() {
    longPressTimer.current = window.setTimeout(() => onSwitchTablet(), 1300);
  }
  function cancelHoldSwitch() {
    if (longPressTimer.current != null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  const kid0 = findKid({ kids }, optMatch.sides[0].kidId);
  const kid1 = findKid({ kids }, optMatch.sides[1].kidId);
  const planted0 = plantedOf(optMatch.sides[0]);
  const planted1 = plantedOf(optMatch.sides[1]);
  const stick0 = stickOf(optMatch.sides[0]);
  const stick1 = stickOf(optMatch.sides[1]);
  const oneFull = hasOneSideFilledAllHoles(optMatch);

  return (
    <div className="t-3d-stage-root">
      {/* 底层常驻全屏 3D 实木插板桌面（进场一步选人后零切换直接开玩！） */}
      <TactileBoard3D
        roller={optMatch.config.roller}
        pegsPerSide={optMatch.config.pegsPerSide}
        colors={[optMatch.sides[0].color, optMatch.sides[1].color]}
        dishCount={[optMatch.sides[0].dishCount, optMatch.sides[1].dishCount]}
        stickSlots={[optMatch.sides[0].stickSlots, optMatch.sides[1].stickSlots]}
        holes={[optMatch.sides[0].holes, optMatch.sides[1].holes]}
        rollerValue={optMatch.rollerValue}
        rollSeq={optMatch.rollSeq}
        showStickBeams={optMatch.showGuideBeams}
        alignTerritoryCompare={optMatch.phase === "finished" && alignFinished}
        interactive={optMatch.phase === "play"}
        onPickupSfx={() => sound.sfxPickup()}
        onRoll={(bySide) => dispatchOptimistic({ type: "roll", bySide })}
        onMovePeg={(side: SideIndex, from: PegZone, to: PegZone) =>
          dispatchOptimistic({ type: "move_peg", side, from, to })
        }
      />

      {/* 顶部清爽双人信息栏（全正向，左右对应左席与右席小朋友） */}
      <header className="t-hud-topbar">
        {/* 左席小朋友状态卡 */}
        <div className={`t-seat-hud side-${optMatch.sides[0].color}`}>
          <span className="t-seat-avatar" style={{ background: kid0?.color ?? "#ffe4e6" }}>
            {kid0?.animal ?? "🦔"}
          </span>
          <div className="t-seat-meta">
            <div className="nm">
              {kid0?.name ?? "左边小朋友"} <small>(派派)</small>
            </div>
            <div className="counts">
              <PegSvg color={optMatch.sides[0].color} size={16} />
              <span>盘剩 <b>{optMatch.sides[0].dishCount}</b></span>
              <span>· 地盘 <b>{planted0}</b>/{optMatch.config.pegsPerSide}</span>
            </div>
          </div>
          <button
            type="button"
            className={`t-help-chip ${optMatch.sides[0].needsHelp ? "on" : ""}`}
            onClick={() => dispatchOptimistic({ type: "help", side: 0, on: !optMatch.sides[0].needsHelp })}
          >
            {optMatch.sides[0].needsHelp ? "🙋已呼" : "🙋求助"}
          </button>
        </div>

        {/* 中央共用状态与小工具（不遮挡 3D 骰子碟） */}
        <div className="t-center-hud">
          <button
            type="button"
            className="t-mini-pill"
            onPointerDown={startHoldSwitch}
            onPointerUp={cancelHoldSwitch}
            onPointerLeave={cancelHoldSwitch}
            title="长按切换平板号"
          >
            <span className={`t-dot ${connected ? "on" : "off"}`} />
            {optMatch.tablet}号
          </button>

          {optMatch.phase === "play" && (
            <>
              <button
                type="button"
                className="t-roll-quick"
                onClick={() => dispatchOptimistic({ type: "roll", bySide: null })}
              >
                {optMatch.config.roller === "spinner" ? "🎡 点转盘" : "🎲 点骰子"}
                {optMatch.rollerValue != null && <b>{optMatch.rollerValue}</b>}
              </button>
              <button
                type="button"
                className={`t-mini-pill ${optMatch.showGuideBeams ? "active" : ""}`}
                onClick={() => dispatchOptimistic({ type: "toggle_beams" })}
              >
                💡 对齐线
              </button>
            </>
          )}

          <button type="button" className="t-mini-pill" onClick={onToggleMute}>
            {muted ? "🔇" : "🔊"}
          </button>
        </div>

        {/* 右席小朋友状态卡 */}
        <div className={`t-seat-hud side-${optMatch.sides[1].color}`}>
          <button
            type="button"
            className={`t-help-chip ${optMatch.sides[1].needsHelp ? "on" : ""}`}
            onClick={() => dispatchOptimistic({ type: "help", side: 1, on: !optMatch.sides[1].needsHelp })}
          >
            {optMatch.sides[1].needsHelp ? "🙋已呼" : "🙋求助"}
          </button>
          <div className="t-seat-meta right">
            <div className="nm">
              <small>(麦麦)</small> {kid1?.name ?? "右边小朋友"}
            </div>
            <div className="counts">
              <span>地盘 <b>{planted1}</b>/{optMatch.config.pegsPerSide} ·</span>
              <span>盘剩 <b>{optMatch.sides[1].dishCount}</b></span>
              <PegSvg color={optMatch.sides[1].color} size={16} />
            </div>
          </div>
          <span className="t-seat-avatar" style={{ background: kid1?.color ?? "#fef3c7" }}>
            {kid1?.animal ?? "🦔"}
          </span>
        </div>
      </header>

      {/* 左右木盘与上下地盘的轻量贴纸指引（不挡触控 pointer-events: none） */}
      {optMatch.phase === "play" && (
        <>
          <div className={`t-dish-caption left color-${optMatch.sides[0].color}`}>
            <span>{optMatch.sides[0].color === "red" ? "🔴 左红钉盘" : "🟡 左黄钉盘"} ({optMatch.sides[0].dishCount})</span>
            <small>拖去木棍 ➔ · 输了拖回 ⬅</small>
          </div>
          <div className={`t-dish-caption right color-${optMatch.sides[1].color}`}>
            <span>({optMatch.sides[1].dishCount}) {optMatch.sides[1].color === "red" ? "右红钉盘 🔴" : "右黄钉盘 🟡"}</span>
            <small>⬅ 拖去木棍 · 输了拖回 ➔</small>
          </div>
          <div className="t-terr-label top">
            ↑ 右边小朋友的地盘（{kid1?.name ?? "麦麦"}：{planted1}/{optMatch.config.pegsPerSide}）
          </div>
          <div className="t-terr-label bottom">
            ↓ 左边小朋友的地盘（{kid0?.name ?? "派派"}：{planted0}/{optMatch.config.pegsPerSide}）
          </div>
        </>
      )}

      {toast && <div className="t-floating-toast">{toast}</div>}

      {/* 当一方已占满全部20孔，但木棍上还有未收回的插钉时，提供温馨提示 */}
      {optMatch.phase === "play" && oneFull && (stick0 > 0 || stick1 > 0) && (
        <div className="t-bottom-finish-bar">
          <span>🎉 插钉用完啦！请把木棍上的插钉拖回盘子里，或者：</span>
          <button
            type="button"
            className="t-big-btn primary"
            onClick={() => dispatchOptimistic({ type: "finish_game" })}
          >
            🏆 直接比地盘大小
          </button>
        </div>
      )}

      {/* === 极简一步入座浮层（左右并排同向，点完两人头像即刻消失直接开玩！） === */}
      {optMatch.phase === "seat" && (
        <div className="t-seat-overlay">
          <SeatCard
            side={0}
            title="👈 左边小朋友入座"
            match={optMatch}
            kids={kids}
            seatBindings={seatBindings}
            onPick={(kidId) => dispatchOptimistic({ type: "pick_kid", side: 0, kidId })}
            onUnpick={() => dispatchOptimistic({ type: "unpick_kid", side: 0 })}
          />

          <div className="t-seat-mid">
            <div className="badge">{optMatch.tablet}号平板</div>
            <div className="game-tag">
              {optMatch.config.gameNo === 1 ? "🎲 第一局 (数字骰子1-6)" : "🎡 第二局 (数字转盘1-7)"}
            </div>
            <button
              type="button"
              className="t-swap-color-btn"
              onClick={() => dispatchOptimistic({ type: "swap_colors" })}
            >
              🔄 互换左右红黄颜色
            </button>
            <p className="tip">坐好点自己头像，马上开始！<br />谁先掷你们自己商量哦～</p>
          </div>

          <SeatCard
            side={1}
            title="右边小朋友入座 👉"
            match={optMatch}
            kids={kids}
            seatBindings={seatBindings}
            onPick={(kidId) => dispatchOptimistic({ type: "pick_kid", side: 1, kidId })}
            onUnpick={() => dispatchOptimistic({ type: "unpick_kid", side: 1 })}
          />
        </div>
      )}

      {/* === 本局结束：底部对比条（不遮挡中央 3D 地盘，方便两个孩子指着格子一起数！） === */}
      {optMatch.phase === "finished" && (
        <div className="t-finish-dock">
          <div className="t-finish-summary">
            <span className="score-pill">
              {kid0?.animal ?? "🦔"} {kid0?.name ?? "左方"}：<b>{planted0}</b> 格
            </span>
            <span className="vs">VS</span>
            <span className="score-pill">
              {kid1?.animal ?? "🦔"} {kid1?.name ?? "右方"}：<b>{planted1}</b> 格
            </span>
            <span className="verdict">
              {planted0 === planted1
                ? "🤝 两块地盘一样大！"
                : planted0 > planted1
                  ? `🏆 ${kid0?.name ?? "左边"}地盘更大（多 ${planted0 - planted1} 格）！`
                  : `🏆 ${kid1?.name ?? "右边"}地盘更大（多 ${planted1 - planted0} 格）！`}
            </span>
          </div>
          <button
            type="button"
            className={`t-big-btn ${alignFinished ? "secondary" : "primary"}`}
            onClick={() => {
              setAlignFinished((v) => !v);
              sound.sfxFanfare();
            }}
          >
            {alignFinished ? "🔍 看我们原本插的位置" : "✨ 排队对齐比一比"}
          </button>
        </div>
      )}
    </div>
  );
}

function SeatCard({
  side,
  title,
  match,
  kids,
  seatBindings,
  onPick,
  onUnpick
}: {
  side: SideIndex;
  title: string;
  match: MatchState;
  kids: Kid[];
  seatBindings: Record<string, KidSeatBinding>;
  onPick: (kidId: string) => void;
  onUnpick: () => void;
}) {
  const s = match.sides[side];
  const opp = match.sides[other(side)];
  const myKid = findKid({ kids }, s.kidId);
  const roleLabel = s.role === "paipai" ? "派派" : "麦麦";
  const colorLabel = s.color === "red" ? "红色插钉" : "黄色插钉";

  if (match.preassigned) {
    return (
      <div className={`t-seat-card border-${s.color}`}>
        <div className="t-seat-card-head">
          <HedgehogSvg role={s.role} size={34} />
          <span>{title} · {roleLabel}({colorLabel})</span>
        </div>
        <div className="t-seat-picked-box">
          <span className="big-emoji" style={{ background: myKid?.color ?? "#eee" }}>
            {myKid?.animal ?? "🙂"}
          </span>
          <div className="big-name">{myKid?.name ?? "小朋友"}</div>
          {s.seated ? (
            <div className="ready-pill">✓ 已就位，等旁边好朋友…</div>
          ) : (
            <button
              type="button"
              className="t-big-btn primary"
              onClick={() => s.kidId && onPick(s.kidId)}
            >
              🙋 是我！坐好啦
            </button>
          )}
        </div>
      </div>
    );
  }

  if (s.seated && myKid) {
    return (
      <div className={`t-seat-card border-${s.color}`}>
        <div className="t-seat-card-head">
          <HedgehogSvg role={s.role} size={34} />
          <span>{title} · {roleLabel}({colorLabel})</span>
        </div>
        <div className="t-seat-picked-box">
          <span className="big-emoji" style={{ background: myKid.color }}>
            {myKid.animal}
          </span>
          <div className="big-name">{myKid.name}</div>
          <div className="ready-pill">✓ 选好啦，等旁边好朋友…</div>
          <button type="button" className="t-mini-btn" onClick={onUnpick}>
            点错了，重选
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`t-seat-card border-${s.color}`}>
      <div className="t-seat-card-head">
        <HedgehogSvg role={s.role} size={32} />
        <span>{title} · {colorLabel}</span>
      </div>
      <div className="t-seat-kid-grid">
        {kids.map((k) => {
          const binding = seatBindings[k.id];
          const onOtherTablet = Boolean(binding && binding.tablet !== match.tablet);
          const onOtherSide = opp.kidId === k.id;
          const disabled = !k.present || onOtherTablet || onOtherSide;

          return (
            <button
              key={k.id}
              type="button"
              disabled={disabled}
              className={`t-kid-btn ${disabled ? "disabled" : ""}`}
              style={{ background: disabled ? "#e2e8f0" : k.color }}
              onClick={() => onPick(k.id)}
            >
              <span className="em">{k.animal}</span>
              <span className="nm">{k.name}</span>
              {onOtherTablet && <span className="loc-tag">{binding.tablet}号板</span>}
              {onOtherSide && <span className="loc-tag">旁座</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
