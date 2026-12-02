import { useEffect, useMemo, useRef, useState } from "react";
import {
  findKid,
  plantedOf,
  replayBoardAt,
  type ClassroomTimer,
  type GridEvent,
  type Kid,
  type LessonState,
  type MatchAlert,
  type MatchPhase,
  type MatchState,
  type RollerKind,
  type TabletLockInfo,
  type TeacherMatchAction,
  type TeacherTimerAction
} from "@smart-classroom/territory-core";
import { BoardMiniPreview } from "./BoardMiniPreview";
import { TactileBoard3D } from "./TactileBoard3D";
import { teacherSound } from "./sound";

interface MonitorGridProps {
  lesson: LessonState;
  serverTimeOffset: number;
  onlineTablets: Record<number, boolean>;
  tabletLocks: Record<number, TabletLockInfo>;
  onTimerAction: (action: TeacherTimerAction) => void;
  onMatchAction: (tablet: number, action: TeacherMatchAction) => void;
  onReleaseTablet: (tablet: number) => void;
  onNextStage: () => void;
  nextStageLabel: string;
}

const PHASE_LABEL: Record<MatchPhase, string> = {
  seat: "入座中",
  play: "对局中",
  finished: "已完成"
};

const ALERT_LABEL: Record<MatchAlert["kind"], string> = {
  take_mismatch: "💡 按数取物偏差",
  rule_slip: "💡 插/收规则提醒",
  direct_compare: "🌟 直接看数比大小",
  help: "🙋 呼叫老师",
  idle: "⏳ 久未操作"
};

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function describeGridEvent(
  ev: GridEvent | null,
  k0Name: string,
  k1Name: string,
  roller: RollerKind = "dice"
): string {
  if (!ev) return "开局初始状态（插钉均在两侧木盘内）";
  if (ev.kind === "swap_colors") return "双方互换了红黄插钉颜色";
  if (ev.kind === "roll") return `${roller === "spinner" ? "转到了" : "掷出了"}数字 ${ev.value}`;
  const who = ev.side === 0 ? `左席 ${k0Name}` : `右席 ${k1Name}`;
  const fmtZone = (z: typeof ev.from) => {
    if (z.zone === "dish") return "侧边木盘";
    if (z.zone === "stick") return `木棍第 ${z.index + 1} 格`;
    const row = Math.floor(z.index / 10) + 1;
    const col = (z.index % 10) + 1;
    return `地盘第${row}排第${col}孔`;
  };
  return `${who}：从【${fmtZone(ev.from)}】移到【${fmtZone(ev.to)}】`;
}

export function MonitorGrid({
  lesson,
  serverTimeOffset,
  onlineTablets,
  tabletLocks,
  onTimerAction,
  onMatchAction,
  onReleaseTablet,
  onNextStage,
  nextStageLabel
}: MonitorGridProps) {
  const [zoomTablet, setZoomTablet] = useState<number | null>(null);
  const timer: ClassroomTimer = lesson.timer;
  const [remSec, setRemSec] = useState<number>(timer.remainingSec);
  const warned30Ref = useRef(false);
  const gameNo = lesson.currentGame ?? 1;

  useEffect(() => {
    const calc = () => {
      if (timer.status === "running" && timer.endsAt != null) {
        const nowSrv = Date.now() + serverTimeOffset;
        const r = Math.max(0, Math.ceil((timer.endsAt - nowSrv) / 1000));
        setRemSec(r);
        if (r === 30 && !warned30Ref.current) {
          warned30Ref.current = true;
          teacherSound.sfxReveal();
        }
        if (r > 35) warned30Ref.current = false;
      } else {
        setRemSec(timer.remainingSec);
      }
    };
    calc();
    if (timer.status !== "running") return;
    const id = window.setInterval(calc, 350);
    return () => window.clearInterval(id);
  }, [timer, serverTimeOffset]);

  const tablets = useMemo(() => {
    const arr: number[] = [];
    for (let t = 1; t <= lesson.tabletCount; t += 1) arr.push(t);
    return arr;
  }, [lesson.tabletCount]);

  const onlineCount = tablets.filter((t) => onlineTablets[t]).length;
  const finishedCount = tablets.filter((t) => lesson.matches[t]?.phase === "finished").length;
  const helpCount = tablets.filter((t) => {
    const m = lesson.matches[t];
    return m && (m.sides[0].needsHelp || m.sides[1].needsHelp);
  }).length;

  const zoomed = zoomTablet != null ? lesson.matches[zoomTablet] ?? null : null;

  return (
    <div className="th-monitor-wrap">
      {/* === 教师端置顶【控场倒计时与收屏控制台】 === */}
      <div className="th-timer-console">
        <div className="th-timer-left">
          <div
            className={`th-big-clock ${
              timer.status === "ended"
                ? "ended"
                : timer.status === "running" && remSec <= 30
                  ? "urgent"
                  : timer.status === "running"
                    ? "running"
                    : ""
            }`}
          >
            <span className="clk-ic">{timer.curtain === "timeup" ? "🔔" : timer.curtain === "paused" ? "⏸" : "⏱"}</span>
            <span className="clk-val">{fmtClock(remSec)}</span>
          </div>

          <div className="th-timer-presets">
            {[180, 300, 360, 480].map((sec) => (
              <button
                key={sec}
                type="button"
                className={`th-preset-btn ${timer.durationSec === sec && timer.status === "idle" ? "active" : ""}`}
                onClick={() => {
                  teacherSound.unlock();
                  onTimerAction({ type: "set_duration", durationSec: sec, autoStart: false });
                }}
              >
                {sec / 60}分钟
              </button>
            ))}
          </div>

          <div className="th-timer-btns">
            {timer.status === "idle" && (
              <button
                type="button"
                className="th-btn-hero small"
                onClick={() => {
                  teacherSound.unlock();
                  teacherSound.sfxReveal();
                  onTimerAction({ type: "start" });
                }}
              >
                ▶ 开始倒计时
              </button>
            )}

            {timer.status === "running" && (
              <>
                <button
                  type="button"
                  className="th-chip active"
                  onClick={() => onTimerAction({ type: "pause" })}
                >
                  ⏸ 暂停并锁平板
                </button>
                <button
                  type="button"
                  className="th-chip"
                  onClick={() => onTimerAction({ type: "add_time", deltaSec: 60 })}
                >
                  +1分钟
                </button>
              </>
            )}

            {timer.status === "paused" && (
              <>
                <button
                  type="button"
                  className="th-btn-go"
                  onClick={() => onTimerAction({ type: "resume" })}
                >
                  ▶ 继续计时解锁
                </button>
                <button
                  type="button"
                  className="th-chip"
                  onClick={() => onTimerAction({ type: "add_time", deltaSec: 60 })}
                >
                  +1分钟
                </button>
              </>
            )}

            {timer.status === "ended" ? (
              <>
                <span className="th-curtain-badge">🔒 8台平板已收屏，孩子可回座位</span>
                <button
                  type="button"
                  className="th-chip"
                  onClick={() => onTimerAction({ type: "add_time", deltaSec: 60 })}
                >
                  🔓 再延长1分钟
                </button>
              </>
            ) : (
              <button
                type="button"
                className="th-chip danger"
                onClick={() => {
                  teacherSound.unlock();
                  teacherSound.sfxFanfare();
                  teacherSound.speakKeys(["timeup_curtain"]);
                  onTimerAction({ type: "timeup_curtain" });
                }}
              >
                🔔 结束收屏 · 请孩子回座位
              </button>
            )}
          </div>
        </div>

        <div className="th-monitor-actions">
          <span className="th-stat-badge">
            {gameNo === 1 ? "🎲 一局(1-6)" : "🎡 二局(1-7)"} · 在线 {onlineCount}/{lesson.tabletCount} · 完成 {finishedCount}/{lesson.tabletCount}
          </span>
          {helpCount > 0 && <span className="th-stat-badge warn">🙋 {helpCount}组求助</span>}
          <button type="button" className="th-btn-go" onClick={onNextStage}>
            {nextStageLabel}
          </button>
        </div>
      </div>

      {/* === 8 台平板真实 2×10 孔位实时镜像墙 === */}
      <div className="th-monitor-grid">
        {tablets.map((t) => {
          const m = lesson.matches[t] ?? null;
          const online = Boolean(onlineTablets[t]);
          const hasHelp = Boolean(m && (m.sides[0].needsHelp || m.sides[1].needsHelp));
          const unseen = m?.alerts.slice().reverse().find((a) => !a.seen) ?? null;

          return (
            <div
              key={t}
              className={`th-tcard ${hasHelp ? "has-help" : unseen ? "has-alert" : ""} ${m?.phase === "finished" ? "done" : ""}`}
              onClick={() => {
                setZoomTablet(t);
                if (m && m.alerts.some((a) => !a.seen)) {
                  onMatchAction(t, { type: "t_seen_alerts" });
                }
              }}
            >
              <div className="th-tcard-head">
                <div className="th-tcard-id">
                  <span className={`th-dot ${online ? "on" : "off"}`} />
                  <b>{t}号平板</b>
                  {m && <span className="th-phase-pill">{PHASE_LABEL[m.phase]}</span>}
                </div>
                <div className="th-tcard-right">
                  {m && m.timeline.length > 0 && <span className="th-round-sm">{m.timeline.length}步</span>}
                  {m && (
                    <button
                      type="button"
                      className={`th-pin-btn ${m.pinned ? "on" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMatchAction(t, { type: "t_pin", pinned: !m.pinned });
                      }}
                    >
                      {m.pinned ? "📌 已选点评" : "📌 选入点评"}
                    </button>
                  )}
                </div>
              </div>

              {(hasHelp || unseen) && (
                <div className={`th-alert-strip ${hasHelp ? "help" : ""}`}>
                  {hasHelp ? "🙋 小朋友正在呼叫老师！" : unseen?.detail ?? ALERT_LABEL[unseen!.kind]}
                </div>
              )}

              {m ? <BoardMiniPreview match={m} kids={lesson.kids} /> : <div className="th-mini-empty">等待开启</div>}

              <div className="th-tcard-foot">
                <span>
                  地盘 <b>{m ? plantedOf(m.sides[0]) : 0}</b> : <b>{m ? plantedOf(m.sides[1]) : 0}</b>
                </span>
                <span className="th-replay-hint">🎬 点开看 3D / 回放</span>
              </div>
            </div>
          );
        })}
      </div>

      {zoomed && (
        <div className="th-modal-backdrop" onClick={() => setZoomTablet(null)}>
          <div className="th-modal-card xwide" onClick={(e) => e.stopPropagation()}>
            <ZoomReplayModal
              match={zoomed}
              kids={lesson.kids}
              lockInfo={tabletLocks[zoomed.tablet]}
              onAction={(a) => onMatchAction(zoomed.tablet, a)}
              onReleaseTablet={() => onReleaseTablet(zoomed.tablet)}
              onClose={() => setZoomTablet(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function ZoomReplayModal({
  match,
  kids,
  lockInfo,
  onAction,
  onReleaseTablet,
  onClose
}: {
  match: MatchState;
  kids: Kid[];
  lockInfo?: TabletLockInfo;
  onAction: (a: TeacherMatchAction) => void;
  onReleaseTablet: () => void;
  onClose: () => void;
}) {
  const total = match.timeline.length;
  const [liveFollow, setLiveFollow] = useState(true);
  const [step, setStep] = useState(total);
  const [playing, setPlaying] = useState(false);
  const [alignCompare, setAlignCompare] = useState(false);

  useEffect(() => {
    if (liveFollow) setStep(match.timeline.length);
  }, [match.timeline.length, liveFollow]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setStep((prev) => {
        if (prev >= match.timeline.length) {
          setPlaying(false);
          return prev;
        }
        teacherSound.sfxPop((prev % 5) + 1);
        return prev + 1;
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [playing, match.timeline.length]);

  const snap = useMemo(() => replayBoardAt(match, step), [match, step]);
  const k0 = findKid({ kids }, match.sides[0].kidId);
  const k1 = findKid({ kids }, match.sides[1].kidId);

  return (
    <div className="th-zoom-replay">
      <div className="th-zoom-head">
        <div>
          <h2>
            {match.tablet}号平板 · {k0?.name ?? "左席"} vs {k1?.name ?? "右席"}（{PHASE_LABEL[match.phase]}）
          </h2>
          <div className="th-step-desc">
            {describeGridEvent(snap.lastEvent, k0?.name ?? "左方", k1?.name ?? "右方", match.config.roller)}
          </div>
        </div>
        <div className="th-hud-group">
          {lockInfo?.online && (
            <button type="button" className="th-chip" onClick={onReleaseTablet}>
              🔓 解绑平板设备
            </button>
          )}
          <button type="button" className="th-chip" onClick={onClose}>
            ✕ 关闭
          </button>
        </div>
      </div>

      <div className="th-zoom-canvas-box">
        <TactileBoard3D
          roller={match.config.roller}
          pegsPerSide={match.config.pegsPerSide}
          colors={snap.colors}
          dishCount={snap.dishCount}
          stickSlots={snap.stickSlots}
          holes={snap.holes}
          rollerValue={snap.rollerValue}
          rollSeq={0}
          showStickBeams
          alignTerritoryCompare={alignCompare}
          interactive={false}
          replayEvent={snap.lastEvent}
          replayStepKey={snap.step}
        />
      </div>

      <div className="th-replay-bar">
        <button
          type="button"
          className="th-chip"
          onClick={() => {
            setLiveFollow(false);
            setPlaying(false);
            setStep(0);
          }}
        >
          ⏮ 开局
        </button>
        <button
          type="button"
          className="th-chip"
          onClick={() => {
            setLiveFollow(false);
            setPlaying(false);
            setStep((s) => Math.max(0, s - 1));
          }}
        >
          ⏪ 上一步
        </button>
        <button
          type="button"
          className="th-btn-hero small"
          disabled={total === 0}
          onClick={() => {
            setLiveFollow(false);
            if (step >= total) setStep(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? "⏸ 暂停回放" : "▶ 逐步回放"}
        </button>
        <button
          type="button"
          className="th-chip"
          onClick={() => {
            setLiveFollow(false);
            setPlaying(false);
            setStep((s) => Math.min(total, s + 1));
          }}
        >
          下一步 ⏩
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(1, total)}
          value={step}
          onChange={(e) => {
            setLiveFollow(false);
            setPlaying(false);
            setStep(Number(e.target.value));
          }}
          className="th-replay-slider"
        />
        <span className="th-step-counter">
          {step}/{total} 步 {liveFollow ? "(实时)" : "(回放)"}
        </span>
        {!liveFollow && (
          <button
            type="button"
            className="th-chip active"
            onClick={() => {
              setPlaying(false);
              setLiveFollow(true);
              setStep(total);
            }}
          >
            🔴 回到实时
          </button>
        )}
      </div>

      <div className="th-zoom-foot">
        <div className="th-round-bookmarks">
          {match.rounds.map((r) => (
            <button
              key={r.roundNo}
              type="button"
              className="th-mini-act"
              onClick={() => {
                setLiveFollow(false);
                setStep(r.startStep);
                setPlaying(true);
              }}
            >
              ▶ 第{r.roundNo}轮 ({r.peakStick[0]}:{r.peakStick[1]}) {r.tag ? `· ${r.tag}` : ""}
            </button>
          ))}
        </div>

        <div className="th-hud-group">
          <button
            type="button"
            className={`th-chip ${alignCompare ? "active" : ""}`}
            onClick={() => setAlignCompare((v) => !v)}
          >
            ✨ 排队对齐比地盘
          </button>
          <button type="button" className="th-chip" onClick={() => onAction({ type: "t_pin", pinned: !match.pinned })}>
            {match.pinned ? "📌 取消点评标记" : "📌 选入回放点评"}
          </button>
          {match.phase === "seat" && (
            <button type="button" className="th-chip" onClick={() => onAction({ type: "t_seat_skip" })}>
              ⏭ 跳过入座直接玩
            </button>
          )}
          {match.phase === "play" && (
            <button type="button" className="th-chip danger" onClick={() => onAction({ type: "t_end" })}>
              ⏹ 结束比地盘
            </button>
          )}
          <button type="button" className="th-chip" onClick={() => onAction({ type: "t_restart" })}>
            🔄 本局重开
          </button>
        </div>
      </div>
    </div>
  );
}
