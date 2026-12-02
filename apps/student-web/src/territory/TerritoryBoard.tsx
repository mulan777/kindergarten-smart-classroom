import { useEffect, useMemo, useRef, useState } from "react";
import {
  findKid,
  hasOneSideFilledAllHoles,
  numberVoiceKey,
  other,
  plantedOf,
  reduceMatch,
  stickOf,
  type ClassroomTimer,
  type Kid,
  type KidAction,
  type KidSeatBinding,
  type MatchState,
  type PegZone,
  type SideIndex,
  type TabletView,
  type VoiceKey
} from "@smart-classroom/territory-core";
import { HedgehogSvg, PegSvg } from "./HedgehogSvg";
import { TactileBoard3D } from "./TactileBoard3D";
import { sound } from "./sound";

interface TerritoryBoardProps {
  match: MatchState;
  kids: Kid[];
  seatBindings: Record<string, KidSeatBinding>;
  timer: ClassroomTimer;
  serverTimeOffset: number;
  connected: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onAction: (action: KidAction, onDone?: (ok: boolean, err?: string, latestView?: TabletView) => void) => void;
  onHoldSwitchStart: () => void;
  onHoldSwitchCancel: () => void;
  onOpenTeacherSettings?: () => void;
  onReloadLatest?: () => void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function secureRandomInt(maxRoll: number): number {
  try {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return 1 + (arr[0] % maxRoll);
  } catch {
    return 1 + Math.floor(Math.random() * maxRoll);
  }
}

export function TerritoryBoard({
  match,
  kids,
  seatBindings,
  timer,
  serverTimeOffset,
  connected,
  muted,
  onToggleMute,
  onAction,
  onHoldSwitchStart,
  onHoldSwitchCancel,
  onOpenTeacherSettings,
  onReloadLatest
}: TerritoryBoardProps) {
  const [optMatch, setOptMatch] = useState<MatchState>(match);
  const [toast, setToast] = useState<string | null>(null);
  const [alignFinished, setAlignFinished] = useState(false);
  const [showExitMenu, setShowExitMenu] = useState(false);
  const [remSec, setRemSec] = useState<number>(timer.remainingSec);
  const [audioReady, setAudioReady] = useState<boolean>(() => sound.isReady());

  useEffect(() => {
    setAudioReady(sound.isReady());
    return sound.onReady(() => setAudioReady(true));
  }, []);

  const optMatchRef = useRef<MatchState>(match);
  optMatchRef.current = optMatch;
  const inFlightRef = useRef<number>(0);
  const rollCooldownUntilRef = useRef<number>(0);
  const rollTimersRef = useRef<number[]>([]);
  const lastPhaseRef = useRef<string>("");
  const lastCurtainRef = useRef<string>(timer.curtain);

  function clearRollTimers() {
    for (const id of rollTimersRef.current) window.clearTimeout(id);
    rollTimersRef.current = [];
  }

  useEffect(() => {
    return () => clearRollTimers();
  }, []);

  // 当没有本地在途动作（或更换对局 / 老师强制终局）时，平滑对齐服务器权威状态，避免连拖回弹闪烁！
  useEffect(() => {
    setOptMatch((prev) => {
      if (prev.matchId !== match.matchId) {
        inFlightRef.current = 0;
        clearRollTimers();
        setAlignFinished(false);
        optMatchRef.current = match;
        return match;
      }
      if (match.phase === "finished" && prev.phase !== "finished") {
        clearRollTimers();
        optMatchRef.current = match;
        return match;
      }
      if (inFlightRef.current === 0 && match.version >= prev.version) {
        optMatchRef.current = match;
        return match;
      }
      return prev;
    });
  }, [match]);

  // 实时倒计时秒表更新
  useEffect(() => {
    const calc = () => {
      if (timer.status === "running" && timer.endsAt != null) {
        const nowSrv = Date.now() + serverTimeOffset;
        setRemSec(Math.max(0, Math.ceil((timer.endsAt - nowSrv) / 1000)));
      } else {
        setRemSec(timer.remainingSec);
      }
    };
    calc();
    if (timer.status !== "running") return;
    const id = window.setInterval(calc, 500);
    return () => window.clearInterval(id);
  }, [timer, serverTimeOffset]);

  // 倒计时收屏帘音效提醒
  useEffect(() => {
    if (timer.curtain === lastCurtainRef.current) return;
    lastCurtainRef.current = timer.curtain;
    if (timer.curtain !== "none") {
      clearRollTimers();
    }
    if (timer.curtain === "timeup") {
      sound.sfxFanfare();
      sound.speakKeys(["timeup_curtain"]);
    }
  }, [timer.curtain]);

  const takenElsewhereSet = useMemo(() => {
    const s = new Set<string>();
    for (const b of Object.values(seatBindings)) {
      if (b.tablet !== match.tablet) s.add(b.kidId);
    }
    return s;
  }, [seatBindings, match.tablet]);

  useEffect(() => {
    const key = `${optMatch.matchId}:${optMatch.phase}`;
    if (key === lastPhaseRef.current) return;
    lastPhaseRef.current = key;
    if (optMatch.phase === "seat") {
      sound.speakKeys([optMatch.preassigned ? "confirm_kid" : "pick_kid"]);
    } else if (optMatch.phase === "play") {
      sound.sfxFanfare();
      sound.speakKeys([optMatch.config.roller === "spinner" ? "turn_spinner" : "pick_first"]);
    } else if (optMatch.phase === "finished") {
      sound.sfxFanfare();
      sound.speakKeys(["final_start"]);
    }
  }, [optMatch.matchId, optMatch.phase, optMatch.preassigned]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  /**
   * 0ms 全动作本地即时响应（含骰子与转盘！）：
   * 点击骰子/转盘的同一帧直接本地生成点数并起跳旋转，彻底告别等待服务器的半秒延迟！
   */
  function dispatchOptimistic(rawAction: KidAction) {
    sound.unlock();
    if (timer.curtain !== "none" && rawAction.type !== "help") {
      return;
    }

    const curMatch = optMatchRef.current;
    let action = rawAction;
    if (rawAction.type === "roll") {
      const nowMs = Date.now();
      if (nowMs < rollCooldownUntilRef.current) return;
      const animDur = curMatch.config.roller === "spinner" ? 1150 : 760;
      rollCooldownUntilRef.current = nowMs + animDur;

      const val = rawAction.forcedValue ?? secureRandomInt(curMatch.config.maxRoll);
      action = { type: "roll", bySide: rawAction.bySide ?? null, forcedValue: val };
    }

    const res = reduceMatch(curMatch, action, {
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

    // 0.00ms 同步写入 ref 与 state，防止双人同帧多指拖拽互相覆盖！
    optMatchRef.current = res.state;
    setOptMatch(res.state);

    if (action.type === "roll") {
      clearRollTimers();
      const val = res.state.rollerValue;
      const rollerKind = curMatch.config.roller;
      if (rollerKind === "dice") {
        sound.sfxDiceClatter();
      } else {
        for (let i = 0; i < 6; i += 1) {
          rollTimersRef.current.push(window.setTimeout(() => sound.sfxTick(i), i * 110));
        }
      }
      if (val != null) {
        const delay = rollerKind === "spinner" ? 900 : 560;
        rollTimersRef.current.push(
          window.setTimeout(() => {
            const prefix: VoiceKey = rollerKind === "spinner" ? "spun_prefix" : "rolled_prefix";
            const nk = numberVoiceKey(val);
            sound.speakKeys(nk ? [prefix, nk] : [prefix]);
          }, delay)
        );
      }
    } else if (action.type === "move_peg") {
      if (action.to.zone === "stick") {
        const sc = stickOf(res.state.sides[action.side]);
        sound.sfxStickSnap(sc);
        if (action.from.zone !== "stick") {
          const nk = numberVoiceKey(sc);
          if (nk) sound.speakKeys([nk]);
        }
      } else if (action.to.zone === "hole") {
        sound.sfxHolePlug(plantedOf(res.state.sides[action.side]));
        if (
          action.from.zone === "stick" &&
          stickOf(res.state.sides[action.side]) === 0 &&
          res.state.phase !== "finished"
        ) {
          sound.speakKeys(["plant_done"]);
        }
      } else if (action.to.zone === "dish") {
        sound.sfxReturnDish();
      }
    } else if (action.type === "pick_kid") {
      if (res.state.phase === "play" && curMatch.phase === "seat") {
        sound.sfxFanfare();
      } else {
        sound.sfxHolePlug(3);
      }
    } else if (action.type === "unpick_kid") {
      sound.sfxReturnDish();
    } else if (action.type === "swap_colors") {
      sound.sfxPop(3);
    } else if (action.type === "toggle_beams") {
      if (res.state.showGuideBeams) sound.sfxReveal();
      else sound.sfxPop(1);
    } else if (action.type === "help" && action.on) {
      sound.speakKeys(["help_sent"]);
    }

    inFlightRef.current += 1;
    onAction(action, (ok, err, latestView) => {
      inFlightRef.current = Math.max(0, inFlightRef.current - 1);
      if (!ok) {
        sound.sfxGentleOops();
        if (err) setToast(err);
        if (latestView?.match) {
          optMatchRef.current = latestView.match;
          setOptMatch(latestView.match);
        }
      } else if (inFlightRef.current === 0 && latestView?.match) {
        optMatchRef.current = latestView.match;
        setOptMatch(latestView.match);
      }
    });
  }

  const kid0 = findKid({ kids }, optMatch.sides[0].kidId);
  const kid1 = findKid({ kids }, optMatch.sides[1].kidId);
  const planted0 = plantedOf(optMatch.sides[0]);
  const planted1 = plantedOf(optMatch.sides[1]);
  const stick0 = stickOf(optMatch.sides[0]);
  const stick1 = stickOf(optMatch.sides[1]);
  const oneFull = hasOneSideFilledAllHoles(optMatch);
  const canInteract3D = optMatch.phase === "play" && timer.curtain === "none";

  return (
    <div className="t-3d-stage-root">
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
        interactive={canInteract3D}
        onPickupSfx={() => sound.sfxPickup()}
        onTapStickHint={() => {
          sound.sfxPop(0);
          setToast("👆 按住木棍上的插钉，拖进自己地盘孔里 或 拖回旁边盘子哦！");
        }}
        onRoll={(bySide) => dispatchOptimistic({ type: "roll", bySide })}
        onMovePeg={(side: SideIndex, from: PegZone, to: PegZone) =>
          dispatchOptimistic({ type: "move_peg", side, from, to })
        }
      />

      {/* 顶部双人状态与倒计时栏 */}
      <header className="t-hud-topbar">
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

        <div className="t-center-hud">
          <button
            type="button"
            className="t-mini-pill"
            onPointerDown={onHoldSwitchStart}
            onPointerUp={onHoldSwitchCancel}
            onPointerLeave={onHoldSwitchCancel}
            onPointerCancel={onHoldSwitchCancel}
            onClick={() => setShowExitMenu(true)}
            title="点击打开老师退出/刷新菜单，或长按 1.5 秒直接换号"
          >
            <span className={`t-dot ${connected ? "on" : "off"}`} />
            {optMatch.tablet}号 🚪
          </button>

          {timer.status === "running" && (
            <span className={`t-timer-pill ${remSec <= 30 ? "urgent" : ""}`}>
              ⏱ {formatClock(remSec)}
            </span>
          )}

          {canInteract3D && (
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

          {!muted && !audioReady && (
            <button
              type="button"
              className="t-roll-quick"
              onClick={() => {
                sound.unlockWithChime();
                setAudioReady(true);
              }}
            >
              🔊 点一下开声音
            </button>
          )}

          <button
            type="button"
            className="t-mini-pill"
            onClick={() => {
              sound.unlock();
              onToggleMute();
            }}
          >
            {muted ? "🔇" : "🔊"}
          </button>
        </div>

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

      {optMatch.phase === "play" && timer.curtain === "none" && (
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

      {optMatch.phase === "play" && timer.curtain === "none" && oneFull && (stick0 > 0 || stick1 > 0) && (
        <div className="t-bottom-finish-bar">
          <span>🎉 插钉用完啦！把木棍上的插钉拖回盘子里，或者：</span>
          <button
            type="button"
            className="t-big-btn primary"
            onClick={() => dispatchOptimistic({ type: "finish_game" })}
          >
            🏆 完成并比地盘
          </button>
        </div>
      )}

      {/* === 第一局极简一步入座浮层 === */}
      {optMatch.phase === "seat" && timer.curtain === "none" && (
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

      {/* === 单组提前完成提示条 === */}
      {optMatch.phase === "finished" && timer.curtain === "none" && (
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
                ? "🤝 一样大！等时间结束回座位分享哦"
                : planted0 > planted1
                  ? `🏆 ${kid0?.name ?? "左边"}多 ${planted0 - planted1} 格！`
                  : `🏆 ${kid1?.name ?? "右边"}多 ${planted1 - planted0} 格！`}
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
            {alignFinished ? "🔍 看原本插孔位置" : "✨ 排队对齐比一比"}
          </button>
        </div>
      )}

      {/* === 教师倒计时到点 / 暂停联动锁屏帘（防止孩子继续戳平板，引导有序回座位看大屏回放！） === */}
      {timer.curtain !== "none" && (
        <div className="t-curtain-backdrop">
          <div className="t-curtain-card">
            <div className="curtain-icon">{timer.curtain === "timeup" ? "⏰" : "⏸"}</div>
            <h2>
              {timer.curtain === "timeup"
                ? "时间到啦！请放下平板，回到小椅子上看大屏幕回放吧 🏆"
                : "暂停一下！请小手离开平板，小眼睛看老师 👀"}
            </h2>
            <p className="curtain-sub">
              你们这盘棋已经帮你们完整保存好啦（{kid0?.name ?? "左边"} <b>{planted0}</b> 格 : <b>{planted1}</b> 格 {kid1?.name ?? "右边"}）！
            </p>
            <div style={{ marginTop: 14, display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
              {onReloadLatest && (
                <button type="button" className="t-mini-btn" onClick={onReloadLatest}>
                  🔄 刷新最新缓存
                </button>
              )}
              {onOpenTeacherSettings && (
                <button type="button" className="t-mini-btn" onClick={onOpenTeacherSettings}>
                  🚪 退出返回选号页
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* === 老师快捷退出 / 刷新缓存确认弹层（两步确认防孩子误触） === */}
      {showExitMenu && (
        <div className="t-curtain-backdrop" onClick={() => setShowExitMenu(false)}>
          <div className="t-curtain-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="curtain-icon">👩‍🏫</div>
            <h2>{optMatch.tablet}号平板 · 老师管理菜单</h2>
            <p className="curtain-sub">
              可一键清理旧缓存并拉取最新页面（保留当前 {optMatch.tablet} 号平板绑定），或退出返回 1–8 号平板设置页。
            </p>
            <div style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 10 }}>
              {onReloadLatest && (
                <button
                  type="button"
                  className="t-big-btn primary"
                  onClick={() => {
                    setShowExitMenu(false);
                    onReloadLatest();
                  }}
                >
                  🔄 刷新缓存到最新版本（保留 {optMatch.tablet} 号）
                </button>
              )}
              {onOpenTeacherSettings && (
                <button
                  type="button"
                  className="t-big-btn secondary"
                  onClick={() => {
                    setShowExitMenu(false);
                    onOpenTeacherSettings();
                  }}
                >
                  🚪 退出返回 1–8 号平板选择页
                </button>
              )}
              <button type="button" className="t-mini-btn" onClick={() => setShowExitMenu(false)}>
                ✕ 继续当前游戏
              </button>
            </div>
          </div>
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
          {!match.preassigned && (
            <button type="button" className="t-mini-btn" onClick={onUnpick}>
              点错了，重选
            </button>
          )}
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
