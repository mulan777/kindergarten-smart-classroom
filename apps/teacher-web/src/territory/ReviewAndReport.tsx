import { useEffect, useMemo, useState } from "react";
import {
  findKid,
  plantedOf,
  replayBoardAt,
  type GameNo,
  type LessonState,
  type MatchState
} from "@smart-classroom/territory-core";
import { BoardMiniPreview } from "./BoardMiniPreview";
import { describeGridEvent } from "./MonitorGrid";
import { TactileBoard3D } from "./TactileBoard3D";
import { teacherSound } from "./sound";

interface ReviewAndReportProps {
  lesson: LessonState;
  defaultFilterGame?: GameNo | "all";
  onSetFocus: (focus: { gameNo: GameNo; tablet: number } | null) => void;
  onClearRecords?: () => void;
  onNextStage?: () => void;
  nextStageLabel?: string;
  readOnly?: boolean;
}

export function ReviewAndReport({
  lesson,
  defaultFilterGame = "all",
  onSetFocus,
  onClearRecords,
  onNextStage,
  nextStageLabel,
  readOnly = false
}: ReviewAndReportProps) {
  const [tab, setTab] = useState<"wall" | "replay">("wall");
  const [filterGame, setFilterGame] = useState<GameNo | "all">(defaultFilterGame);
  const [alignCompare, setAlignCompare] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [lineNums, setLineNums] = useState<[number, number]>([5, 3]);

  useEffect(() => {
    setFilterGame(defaultFilterGame);
    setTab("wall");
  }, [defaultFilterGame]);

  const allMatches = useMemo(() => {
    const list: Array<{ gameNo: GameNo; match: MatchState }> = [];
    const g1 = lesson.currentGame === 1 ? Object.values(lesson.matches) : lesson.archive.game1;
    const g2 = lesson.currentGame === 2 ? Object.values(lesson.matches) : lesson.archive.game2;
    if (filterGame === "all" || filterGame === 2) {
      for (const m of g2) {
        if (m.timeline.length > 0 || plantedOf(m.sides[0]) + plantedOf(m.sides[1]) > 0 || m.pinned) {
          list.push({ gameNo: 2, match: m });
        }
      }
    }
    if (filterGame === "all" || filterGame === 1) {
      for (const m of g1) {
        if (m.timeline.length > 0 || plantedOf(m.sides[0]) + plantedOf(m.sides[1]) > 0 || m.pinned) {
          list.push({ gameNo: 1, match: m });
        }
      }
    }
    list.sort((a, b) => Number(b.match.pinned) - Number(a.match.pinned) || a.match.tablet - b.match.tablet);
    return list;
  }, [lesson, filterGame]);

  const activeEntry = useMemo(() => {
    if (lesson.reviewFocus) {
      const found = allMatches.find(
        (x) => x.gameNo === lesson.reviewFocus!.gameNo && x.match.tablet === lesson.reviewFocus!.tablet
      );
      if (found) return found;
    }
    return allMatches[0] ?? null;
  }, [lesson.reviewFocus, allMatches]);

  const activeMatch = activeEntry?.match ?? null;
  const totalSteps = activeMatch?.timeline.length ?? 0;
  const [step, setStep] = useState<number>(totalSteps);

  useEffect(() => {
    setPlaying(false);
    setAlignCompare(false);
    setStep(activeMatch?.timeline.length ?? 0);
    if (activeMatch) {
      const lastR = activeMatch.rounds[activeMatch.rounds.length - 1];
      if (lastR && lastR.peakStick[0] > 0 && lastR.peakStick[1] > 0) {
        setLineNums([lastR.peakStick[0], lastR.peakStick[1]]);
      }
    }
  }, [activeMatch?.matchId, activeMatch?.timeline.length]);

  useEffect(() => {
    if (!playing || !activeMatch) return;
    const intervalMs = speed === 2 ? 280 : 540;
    const timer = window.setInterval(() => {
      setStep((prev) => {
        if (prev >= activeMatch.timeline.length) {
          setPlaying(false);
          return prev;
        }
        const nextEv = activeMatch.timeline[prev];
        if (nextEv?.kind === "roll") teacherSound.sfxDiceClatter();
        else if (nextEv?.kind === "move") {
          if (nextEv.to.zone === "hole") teacherSound.sfxHolePlug(prev);
          else if (nextEv.to.zone === "dish") teacherSound.sfxReturnDish();
          else teacherSound.sfxStickSnap(prev % 6);
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, speed, activeMatch]);

  // 当没有任何真实对局记录时（如刚点过“清除所有记录”），展示干净纯粹的空状态，不再自动塞入奇怪的假测试回放！
  if (!activeMatch || tab === "wall") {
    return (
      <div className="th-wall-wrap">
        <div className="th-report-head">
          <div className="th-tabs">
            <button type="button" className="th-chip active">
              🖼️ 底板对比墙 ({allMatches.length})
            </button>
            {activeMatch && (
              <button type="button" className="th-chip" onClick={() => setTab("replay")}>
                🎬 3D 全过程回放
              </button>
            )}
            <span style={{ width: 10 }} />
            <button
              type="button"
              className={`th-chip ${filterGame === 1 ? "active" : ""}`}
              onClick={() => setFilterGame(1)}
            >
              第一局(1–6)
            </button>
            <button
              type="button"
              className={`th-chip ${filterGame === 2 ? "active" : ""}`}
              onClick={() => setFilterGame(2)}
            >
              第二局(1–7)
            </button>
            <button
              type="button"
              className={`th-chip ${filterGame === "all" ? "active" : ""}`}
              onClick={() => setFilterGame("all")}
            >
              全部两局
            </button>
          </div>

          <div className="th-hud-group">
            {allMatches.length > 0 && onClearRecords && !readOnly && (
              <button
                type="button"
                className="th-chip danger"
                onClick={() => {
                  if (window.confirm("确定清空所有测试/历史对局与回放记录吗？（学生名单会保留）")) {
                    onClearRecords();
                  }
                }}
              >
                🗑️ 清空所有记录
              </button>
            )}
            {onNextStage && nextStageLabel && !readOnly && (
              <button type="button" className="th-btn-go" onClick={onNextStage}>
                {nextStageLabel}
              </button>
            )}
          </div>
        </div>

        {allMatches.length === 0 ? (
          <div className="th-wall-empty">
            <div style={{ fontSize: 56 }}>📭</div>
            <h2 style={{ margin: 0 }}>当前暂无对局记录</h2>
            <p style={{ margin: 0, color: "#64748b" }}>
              小朋友在 1–8 号平板上操作后，这里会自动呈现每块真实底板的孔位分布与 3D 逐步回放。
            </p>
          </div>
        ) : (
          <div className="th-wall-grid">
            {allMatches.map(({ gameNo, match }) => {
              const a = findKid(lesson, match.sides[0].kidId);
              const b = findKid(lesson, match.sides[1].kidId);
              const hasDirect = match.rounds.some((r) => r.directCompare);
              const rolledSeven = match.timeline.some((e) => e.kind === "roll" && e.value === 7);
              return (
                <div
                  key={`${gameNo}-${match.tablet}`}
                  className="th-wall-card"
                  onClick={() => {
                    onSetFocus({ gameNo, tablet: match.tablet });
                    setTab("replay");
                  }}
                >
                  <div className="th-wall-card-head">
                    <b>
                      {match.pinned ? "📌 " : ""}第{gameNo}局 · {match.tablet}号平板
                    </b>
                    <span className="sub">
                      {rolledSeven ? "🌟转出7 · " : ""}
                      {hasDirect ? "🌟直接看数比 · " : ""}
                      {match.rounds.length}轮/{match.timeline.length}步
                    </span>
                  </div>
                  <BoardMiniPreview match={match} kids={lesson.kids} showHeader />
                  <div className="th-wall-card-foot">
                    <span>
                      {a?.name ?? "左席"} <b>{plantedOf(match.sides[0])}</b> : <b>{plantedOf(match.sides[1])}</b> {b?.name ?? "右席"}
                    </span>
                    <span className="go-replay">🎬 点此看 3D 回放 →</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const snap = replayBoardAt(activeMatch, step);
  const k0 = findKid(lesson, activeMatch.sides[0].kidId);
  const k1 = findKid(lesson, activeMatch.sides[1].kidId);
  const p0 = snap.plantedCount[0];
  const p1 = snap.plantedCount[1];
  const diff = Math.abs(p0 - p1);
  const lineDiff = Math.abs(lineNums[0] - lineNums[1]);

  const bannerText = playing
    ? `🎬 第 ${step}/${totalSteps} 步：${describeGridEvent(snap.lastEvent, k0?.name ?? "左方", k1?.name ?? "右方", activeMatch.config.roller)}`
    : alignCompare
      ? p0 === p1
        ? `✨ 已按列对齐：两块地盘一样大（都是 ${p0} 格）！`
        : `✨ 已按列对齐！发光插钉多出 ${diff} 格 → ${p0 > p1 ? k0?.name ?? "左方" : k1?.name ?? "右方"}占的地盘更大！`
      : step < totalSteps
        ? `回放定格（第 ${step}/${totalSteps} 步）：${describeGridEvent(snap.lastEvent, k0?.name ?? "左方", k1?.name ?? "右方", activeMatch.config.roller)}`
        : `${activeMatch.tablet}号平板真实底板（可点下方「▶ 回放全过程」或「✨ 排队对齐比地盘」）`;

  return (
    <div className="th-review-wrap">
      <div className="th-review-3d">
        <TactileBoard3D
          roller={activeMatch.config.roller}
          pegsPerSide={activeMatch.config.pegsPerSide}
          colors={snap.colors}
          dishCount={snap.dishCount}
          stickSlots={snap.stickSlots}
          holes={snap.holes}
          rollerValue={snap.rollerValue}
          rollSeq={0}
          showStickBeams={snap.stickCount[0] > 0 && snap.stickCount[1] > 0}
          alignTerritoryCompare={alignCompare}
          interactive={false}
          replayEvent={snap.lastEvent}
          replayStepKey={snap.step}
        />

        <div className="th-3d-hud-top">
          <div className="th-demo-score">
            <span className={`pill ${snap.colors[0]}`}>
              👈 {k0 ? `${k0.animal} ${k0.name}` : "左方"}：地盘 <b>{p0}</b> 格（盘剩 {snap.dishCount[0]}）
            </span>
            <span className={`pill ${snap.colors[1]}`}>
              {k1 ? `${k1.animal} ${k1.name}` : "右方"}：地盘 <b>{p1}</b> 格（盘剩 {snap.dishCount[1]}） 👉
            </span>
          </div>
          <div className="th-demo-banner">{bannerText}</div>
        </div>

        <div className="th-review-dock">
          {!readOnly && (
            <div className="th-review-row">
              <div className="th-tabs">
                <button type="button" className="th-chip" onClick={() => setTab("wall")}>
                  ↩ 返回底板墙 ({allMatches.length})
                </button>
                <button type="button" className="th-chip active">
                  🎬 3D 全过程回放
                </button>
              </div>

              <div className="th-match-pills">
                {allMatches.map(({ gameNo, match }) => {
                  const a = findKid(lesson, match.sides[0].kidId);
                  const b = findKid(lesson, match.sides[1].kidId);
                  const isAct = activeEntry?.gameNo === gameNo && activeEntry.match.tablet === match.tablet;
                  return (
                    <button
                      key={`${gameNo}-${match.tablet}`}
                      type="button"
                      className={`th-chip ${isAct ? "active" : ""}`}
                      onClick={() => onSetFocus({ gameNo, tablet: match.tablet })}
                    >
                      {match.pinned ? "📌" : ""}
                      {match.tablet}号({a?.name ?? "A"}:{b?.name ?? "B"})
                    </button>
                  );
                })}
              </div>

              <div className="th-hud-group">
                <button
                  type="button"
                  className={`th-btn-hero small ${alignCompare ? "active" : ""}`}
                  onClick={() => {
                    const next = !alignCompare;
                    setAlignCompare(next);
                    if (next) {
                      setPlaying(false);
                      teacherSound.sfxReveal();
                    }
                  }}
                >
                  {alignCompare ? "🔍 还原原始插孔" : "✨ 排队对齐比地盘"}
                </button>
                {onNextStage && nextStageLabel && (
                  <button type="button" className="th-btn-go" onClick={onNextStage}>
                    {nextStageLabel}
                  </button>
                )}
              </div>
            </div>
          )}

          {!readOnly && (
            <div className="th-replay-bar">
              <button
                type="button"
                className="th-chip"
                onClick={() => {
                  setPlaying(false);
                  setAlignCompare(false);
                  setStep(0);
                }}
              >
                ⏮ 开局
              </button>
              <button
                type="button"
                className="th-chip"
                onClick={() => {
                  setPlaying(false);
                  setAlignCompare(false);
                  setStep((s) => Math.max(0, s - 1));
                }}
              >
                ⏪ 上一步
              </button>
              <button
                type="button"
                className="th-btn-go"
                disabled={totalSteps === 0}
                onClick={() => {
                  teacherSound.unlock();
                  setAlignCompare(false);
                  if (step >= totalSteps) setStep(0);
                  setPlaying((p) => !p);
                }}
              >
                {playing ? "⏸ 暂停" : step >= totalSteps ? "▶ 回放全过程" : "▶ 继续回放"}
              </button>
              <button
                type="button"
                className="th-chip"
                onClick={() => {
                  setPlaying(false);
                  setAlignCompare(false);
                  setStep((s) => Math.min(totalSteps, s + 1));
                }}
              >
                下一步 ⏩
              </button>
              <button
                type="button"
                className="th-chip"
                onClick={() => {
                  setPlaying(false);
                  setStep(totalSteps);
                }}
              >
                ⏭ 终局
              </button>
              <button type="button" className="th-chip" onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}>
                {speed}x倍速
              </button>

              <input
                type="range"
                min={0}
                max={Math.max(1, totalSteps)}
                value={step}
                onChange={(e) => {
                  setPlaying(false);
                  setAlignCompare(false);
                  setStep(Number(e.target.value));
                }}
                className="th-replay-slider"
              />
              <span className="th-step-counter">
                {step}/{totalSteps} 步
              </span>
            </div>
          )}

          <div className="th-numline-bar">
            <div className="th-round-picks">
              <b>跳看回合：</b>
              {activeMatch.rounds.length === 0 ? (
                <span className="muted">暂无完整回合</span>
              ) : (
                activeMatch.rounds.slice(0, 8).map((r) => (
                  <button
                    key={r.roundNo}
                    type="button"
                    className="th-mini-act"
                    onClick={() => {
                      teacherSound.unlock();
                      setAlignCompare(false);
                      setStep(r.startStep);
                      setPlaying(true);
                      if (r.peakStick[0] > 0 && r.peakStick[1] > 0) {
                        setLineNums([r.peakStick[0], r.peakStick[1]]);
                      } else if (r.rolls.length >= 2) {
                        setLineNums([r.rolls[r.rolls.length - 2], r.rolls[r.rolls.length - 1]]);
                      }
                    }}
                  >
                    ▶ 第{r.roundNo}轮 ({r.peakStick[0] || r.rolls[0] || 0}:{r.peakStick[1] || r.rolls[1] || 0})
                    {r.outcome === "tie" ? "平" : ""}
                  </button>
                ))
              )}
            </div>

            <div className="th-numline-right">
              <span className="th-numline-title">
                🪨 数线对比：<b>{lineNums[0]}</b> 和 <b>{lineNums[1]}</b> →{" "}
                {lineNums[0] === lineNums[1] ? "一样大" : `${Math.max(lineNums[0], lineNums[1])} 大 (多${lineDiff})`}
              </span>
              <div className="th-numline-track">
                {[1, 2, 3, 4, 5, 6, 7].map((n) => {
                  const hasA = lineNums[0] === n;
                  const hasB = lineNums[1] === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      className={`th-stone ${hasA || hasB ? "hit" : ""}`}
                      onClick={() => {
                        teacherSound.sfxPop(n);
                        setLineNums((prev) => [prev[1], n]);
                      }}
                    >
                      <div className="th-stone-markers">
                        {hasA && <span className="mk">🔴</span>}
                        {hasB && <span className="mk">🟡</span>}
                      </div>
                      <span className="th-stone-num">{n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
