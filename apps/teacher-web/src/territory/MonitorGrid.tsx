import { useMemo, useState } from "react";
import {
  findKid,
  type Kid,
  type LessonState,
  type MatchAlert,
  type MatchPhase,
  type MatchState,
  type TeacherMatchAction
} from "@smart-classroom/territory-core";

interface MonitorGridProps {
  lesson: LessonState;
  onlineTablets: Record<number, boolean>;
  onMatchAction: (tablet: number, action: TeacherMatchAction) => void;
  onEndAll: () => void;
  onNextStage: () => void;
  nextStageLabel: string;
}

const PHASE_LABEL: Record<MatchPhase, string> = {
  pick_kid: "选头像",
  pick_role: "选角色",
  pick_color: "选颜色",
  pick_first: "定先手",
  roll: "掷数中",
  take: "取插钉",
  judge: "比多少",
  plant: "插地盘",
  tie: "平局重来",
  final_judge: "比地盘",
  finished: "已完成"
};

const ALERT_LABEL: Record<MatchAlert["kind"], string> = {
  take_wrong: "取错数量",
  judge_wrong: "比多少错",
  final_wrong: "比地盘错",
  help: "🙋 找老师",
  idle: "久未操作"
};

export function MonitorGrid({
  lesson,
  onlineTablets,
  onMatchAction,
  onEndAll,
  onNextStage,
  nextStageLabel
}: MonitorGridProps) {
  const [zoomTablet, setZoomTablet] = useState<number | null>(null);
  const gameNo = lesson.currentGame ?? 1;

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
      {/* Summary bar */}
      <div className="th-monitor-bar">
        <div className="th-monitor-stats">
          <span className="th-stat-badge">
            {gameNo === 1 ? "🎲 第一局：骰子 1–6" : "🎡 第二局：转盘 1–7"}
          </span>
          <span className="th-stat-badge">📱 在线平板：{onlineCount}/{lesson.tabletCount}</span>
          <span className="th-stat-badge">✅ 已完成：{finishedCount}/{lesson.tabletCount}</span>
          {helpCount > 0 && <span className="th-stat-badge warn">🙋 {helpCount} 组求助中</span>}
        </div>
        <div className="th-monitor-actions">
          <button type="button" className="th-chip danger" onClick={onEndAll}>
            ⏹ 全体结束 · 进入比地盘
          </button>
          <button type="button" className="th-btn-go" onClick={onNextStage}>
            {nextStageLabel}
          </button>
        </div>
      </div>

      {/* 2x4 Tablet Cards */}
      <div className="th-monitor-grid">
        {tablets.map((t) => {
          const m = lesson.matches[t];
          const online = Boolean(onlineTablets[t]);
          return (
            <TabletCard
              key={t}
              tablet={t}
              match={m ?? null}
              kids={lesson.kids}
              online={online}
              onZoom={() => {
                setZoomTablet(t);
                if (m && m.alerts.some((a) => !a.seen)) {
                  onMatchAction(t, { type: "t_seen_alerts" });
                }
              }}
              onPin={() => m && onMatchAction(t, { type: "t_pin", pinned: !m.pinned })}
              onSkip={() => m && onMatchAction(t, { type: "t_skip" })}
            />
          );
        })}
      </div>

      {/* Zoom Modal */}
      {zoomed && (
        <div className="th-modal-backdrop" onClick={() => setZoomTablet(null)}>
          <div className="th-modal-card wide" onClick={(e) => e.stopPropagation()}>
            <ZoomMatchModal
              match={zoomed}
              kids={lesson.kids}
              onAction={(a) => onMatchAction(zoomed.tablet, a)}
              onClose={() => setZoomTablet(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function TabletCard({
  tablet,
  match,
  kids,
  online,
  onZoom,
  onPin,
  onSkip
}: {
  tablet: number;
  match: MatchState | null;
  kids: Kid[];
  online: boolean;
  onZoom: () => void;
  onPin: () => void;
  onSkip: () => void;
}) {
  const k0 = findKid({ kids }, match?.sides[0].kidId);
  const k1 = findKid({ kids }, match?.sides[1].kidId);
  const hasHelp = Boolean(match && (match.sides[0].needsHelp || match.sides[1].needsHelp));
  const unseenAlert = match?.alerts.slice().reverse().find((a) => !a.seen) ?? null;
  const maxPegs = match?.config.pegsPerSide ?? 10;

  return (
    <div
      className={`th-tcard ${hasHelp ? "has-help" : unseenAlert ? "has-alert" : ""} ${match?.phase === "finished" ? "done" : ""}`}
      onClick={onZoom}
    >
      <div className="th-tcard-head">
        <div className="th-tcard-id">
          <span className={`th-dot ${online ? "on" : "off"}`} />
          <b>{tablet}号平板</b>
          {match && <span className="th-phase-pill">{PHASE_LABEL[match.phase]}</span>}
        </div>
        <div className="th-tcard-right">
          {match && match.roundNo > 0 && <span className="th-round-sm">第{match.roundNo}轮</span>}
          {match && (
            <button
              type="button"
              className={`th-pin-btn ${match.pinned ? "on" : ""}`}
              title="标记保留，用于交流环节3D展示"
              onClick={(e) => {
                e.stopPropagation();
                onPin();
              }}
            >
              {match.pinned ? "📌 已保留" : "📌 保留"}
            </button>
          )}
        </div>
      </div>

      {/* Alert strip */}
      {(hasHelp || unseenAlert) && (
        <div className={`th-alert-strip ${hasHelp ? "help" : ""}`}>
          {hasHelp ? "🙋 小朋友正在求助！" : `⚠️ ${ALERT_LABEL[unseenAlert!.kind]}`}
        </div>
      )}

      {/* Mini live pegboard preview */}
      {match ? (
        <div className="th-mini-board">
          {/* Side 1 (top) */}
          <div className={`th-mini-side ${match.turn === 1 ? "turn" : ""}`}>
            <span className="th-mini-kid">
              {k1 ? `${k1.animal} ${k1.name}` : "等待选人"}
              {match.sides[1].roll != null && <em className="th-roll-tag">{match.sides[1].roll}</em>}
            </span>
            <div className="th-mini-dots">
              {Array.from({ length: maxPegs }, (_, i) => (
                <span
                  key={i}
                  className={`mdot ${i < match.sides[1].planted ? `filled ${match.sides[1].color ?? "yellow"}` : ""}`}
                />
              ))}
            </div>
            <div className="th-mini-taken">
              木棍旁：{match.sides[1].taken} 颗
            </div>
          </div>

          <div className="th-mini-stick" />

          {/* Side 0 (bottom) */}
          <div className={`th-mini-side ${match.turn === 0 ? "turn" : ""}`}>
            <div className="th-mini-taken">
              木棍旁：{match.sides[0].taken} 颗
            </div>
            <div className="th-mini-dots">
              {Array.from({ length: maxPegs }, (_, i) => (
                <span
                  key={i}
                  className={`mdot ${i < match.sides[0].planted ? `filled ${match.sides[0].color ?? "red"}` : ""}`}
                />
              ))}
            </div>
            <span className="th-mini-kid">
              {k0 ? `${k0.animal} ${k0.name}` : "等待选人"}
              {match.sides[0].roll != null && <em className="th-roll-tag">{match.sides[0].roll}</em>}
            </span>
          </div>
        </div>
      ) : (
        <div className="th-mini-empty">等待开局</div>
      )}

      <div className="th-tcard-foot">
        <span>
          地盘 <b>{match?.sides[0].planted ?? 0}</b> : <b>{match?.sides[1].planted ?? 0}</b>
        </span>
        {match && match.phase !== "finished" && (
          <button
            type="button"
            className="th-mini-act"
            onClick={(e) => {
              e.stopPropagation();
              onSkip();
            }}
          >
            帮过这步
          </button>
        )}
      </div>
    </div>
  );
}

function ZoomMatchModal({
  match,
  kids,
  onAction,
  onClose
}: {
  match: MatchState;
  kids: Kid[];
  onAction: (a: TeacherMatchAction) => void;
  onClose: () => void;
}) {
  const k0 = findKid({ kids }, match.sides[0].kidId);
  const k1 = findKid({ kids }, match.sides[1].kidId);

  return (
    <div className="th-zoom">
      <div className="th-zoom-head">
        <h2>
          {match.tablet}号平板 · {match.config.gameNo === 1 ? "第一局（骰子 1–6）" : "第二局（转盘 1–7）"} ·{" "}
          {PHASE_LABEL[match.phase]}
        </h2>
        <button type="button" className="th-chip" onClick={onClose}>
          ✕ 关闭
        </button>
      </div>

      <div className="th-zoom-players">
        {[0, 1].map((idx) => {
          const s = match.sides[idx as 0 | 1];
          const k = idx === 0 ? k0 : k1;
          return (
            <div key={idx} className="th-zoom-pcard">
              <div className="th-zoom-pname">
                <span>{k?.animal ?? "🙂"}</span>
                <b>{k?.name ?? "未选人"}</b>
                <span className="sub">({s.role === "paipai" ? "派派" : s.role === "maimai" ? "麦麦" : "未选角色"})</span>
              </div>
              <div className="th-zoom-stats">
                <span>地盘：{s.planted}/{match.config.pegsPerSide}</span>
                <span>取钉：对 {s.stats.takeCorrect} / 错 {s.stats.takeWrong}</span>
                <span>比多少：对 {s.stats.judgeCorrect} / 错 {s.stats.judgeWrong}</span>
              </div>
              {s.needsHelp && (
                <button
                  type="button"
                  className="th-chip danger"
                  onClick={() => onAction({ type: "t_clear_help", side: idx as 0 | 1 })}
                >
                  🙋 已处理求助
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Round history */}
      <div className="th-zoom-history">
        <h3>回合记录（共 {match.history.length} 轮）</h3>
        {match.history.length === 0 ? (
          <p className="muted">还没有完成第一轮</p>
        ) : (
          <div className="th-hist-list">
            {match.history.map((h) => (
              <div key={h.roundNo} className="th-hist-pill">
                第{h.roundNo}轮：{k0?.name ?? "A"} <b>{h.rolls[0]}</b> vs {k1?.name ?? "B"} <b>{h.rolls[1]}</b> →{" "}
                {h.winner === "tie" ? "平局" : h.winner === 0 ? `${k0?.name ?? "A"}插钉` : `${k1?.name ?? "B"}插钉`}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="th-zoom-actions">
        <button type="button" className="th-chip" onClick={() => onAction({ type: "t_pin", pinned: !match.pinned })}>
          {match.pinned ? "📌 取消保留" : "📌 保留到交流环节"}
        </button>
        {match.phase !== "finished" && (
          <>
            <button type="button" className="th-chip" onClick={() => onAction({ type: "t_skip" })}>
              ✨ 帮过这一步
            </button>
            <button type="button" className="th-chip danger" onClick={() => onAction({ type: "t_end" })}>
              ⏹ 结束本局比地盘
            </button>
          </>
        )}
        <button type="button" className="th-chip" onClick={() => onAction({ type: "t_restart" })}>
          🔄 本局重开
        </button>
      </div>
    </div>
  );
}
