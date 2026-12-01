import { useEffect, useMemo, useState } from "react";
import {
  buildReport,
  createMatch,
  findKid,
  gameConfigFor,
  plantedOf,
  reduceMatch,
  replayBoardAt,
  type GameNo,
  type LessonState,
  type MatchState
} from "@smart-classroom/territory-core";
import { BoardMiniPreview } from "./BoardMiniPreview";
import { describeGridEvent } from "./MonitorGrid";
import { TactileBoard3D } from "./TactileBoard3D";
import { teacherSound } from "./sound";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

interface ReviewAndReportProps {
  lesson: LessonState;
  onSetFocus: (focus: { gameNo: GameNo; tablet: number } | null) => void;
  readOnly?: boolean;
}

/** 备课演练兜底：当课堂尚未产生学生对局时，提供一局含真实散插孔位、平局收钉的完整可回放示例对局 */
function buildSampleReplayMatch(pegsPerSide: number): MatchState {
  let now = 1_700_000_000_000;
  const tick = () => (now += 500);
  let m = createMatch({ tablet: 1, config: gameConfigFor(1, pegsPerSide), now: tick() });
  m.sides[0].kidId = "kid_01";
  m.sides[1].kidId = "kid_02";
  m.sides[0].seated = true;
  m.sides[1].seated = true;
  m.phase = "play";

  const apply = (action: Parameters<typeof reduceMatch>[1]) => {
    m = reduceMatch(m, action, { now: tick(), rng: Math.random, kids: [] }).state;
  };

  // 第1轮：左掷5 vs 右掷3 -> 左散插到 [0, 3, 6, 11, 14]，右收回盘子
  apply({ type: "roll", forcedValue: 5 });
  for (let i = 0; i < 5; i += 1) apply({ type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } });
  apply({ type: "roll", forcedValue: 3 });
  for (let i = 0; i < 3; i += 1) apply({ type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: i } });
  for (const [slot, hole] of [
    [0, 0],
    [1, 3],
    [2, 6],
    [3, 11],
    [4, 14]
  ]) {
    apply({ type: "move_peg", side: 0, from: { zone: "stick", index: slot }, to: { zone: "hole", index: hole % pegsPerSide } });
  }
  for (let i = 2; i >= 0; i -= 1) apply({ type: "move_peg", side: 1, from: { zone: "stick", index: i }, to: { zone: "dish" } });

  // 第2轮：左掷4 vs 右掷4（一样多平局）-> 双方都拿回旁边盘子！
  apply({ type: "roll", forcedValue: 4 });
  for (let i = 0; i < 4; i += 1) apply({ type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } });
  apply({ type: "roll", forcedValue: 4 });
  for (let i = 0; i < 4; i += 1) apply({ type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: i } });
  for (let i = 3; i >= 0; i -= 1) {
    apply({ type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "dish" } });
    apply({ type: "move_peg", side: 1, from: { zone: "stick", index: i }, to: { zone: "dish" } });
  }

  // 第3轮：左掷2 vs 右掷6 -> 右插进6个孔，左收回盘子
  apply({ type: "roll", forcedValue: 2 });
  for (let i = 0; i < 2; i += 1) apply({ type: "move_peg", side: 0, from: { zone: "dish" }, to: { zone: "stick", index: i } });
  apply({ type: "roll", forcedValue: 6 });
  for (let i = 0; i < 6; i += 1) apply({ type: "move_peg", side: 1, from: { zone: "dish" }, to: { zone: "stick", index: i } });
  for (const [slot, hole] of [
    [0, 1],
    [1, 2],
    [2, 5],
    [3, 8],
    [4, 12],
    [5, 16]
  ]) {
    apply({ type: "move_peg", side: 1, from: { zone: "stick", index: slot }, to: { zone: "hole", index: hole % pegsPerSide } });
  }
  for (let i = 1; i >= 0; i -= 1) apply({ type: "move_peg", side: 0, from: { zone: "stick", index: i }, to: { zone: "dish" } });

  return m;
}

export function ReviewAndReport({ lesson, onSetFocus, readOnly = false }: ReviewAndReportProps) {
  const [tab, setTab] = useState<"replay" | "wall" | "report">("replay");
  const [alignCompare, setAlignCompare] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [lineNums, setLineNums] = useState<[number, number]>([5, 3]);

  const allMatches = useMemo(() => {
    const list: Array<{ gameNo: GameNo; match: MatchState }> = [];
    const g1 = lesson.currentGame === 1 ? Object.values(lesson.matches) : lesson.archive.game1;
    const g2 = lesson.currentGame === 2 ? Object.values(lesson.matches) : lesson.archive.game2;
    for (const m of g2) {
      if (m.timeline.length > 0 || plantedOf(m.sides[0]) + plantedOf(m.sides[1]) > 0 || m.pinned) {
        list.push({ gameNo: 2, match: m });
      }
    }
    for (const m of g1) {
      if (m.timeline.length > 0 || plantedOf(m.sides[0]) + plantedOf(m.sides[1]) > 0 || m.pinned) {
        list.push({ gameNo: 1, match: m });
      }
    }
    list.sort((a, b) => Number(b.match.pinned) - Number(a.match.pinned) || b.gameNo - a.gameNo || a.match.tablet - b.match.tablet);
    return list;
  }, [lesson]);

  const sampleMatch = useMemo(() => buildSampleReplayMatch(lesson.pegsPerSide), [lesson.pegsPerSide]);

  const activeEntry = useMemo(() => {
    if (lesson.reviewFocus) {
      const found = allMatches.find(
        (x) => x.gameNo === lesson.reviewFocus!.gameNo && x.match.tablet === lesson.reviewFocus!.tablet
      );
      if (found) return found;
    }
    return allMatches[0] ?? null;
  }, [lesson.reviewFocus, allMatches]);

  const activeMatch = activeEntry?.match ?? sampleMatch;
  const isSample = activeEntry == null;
  const totalSteps = activeMatch.timeline.length;

  const [step, setStep] = useState<number>(totalSteps);

  // 切换对局时默认定位到终局底板，方便先看结果再点回放
  useEffect(() => {
    setPlaying(false);
    setAlignCompare(false);
    setStep(activeMatch.timeline.length);
    const lastR = activeMatch.rounds[activeMatch.rounds.length - 1];
    if (lastR && lastR.peakStick[0] > 0 && lastR.peakStick[1] > 0) {
      setLineNums([lastR.peakStick[0], lastR.peakStick[1]]);
    }
  }, [activeMatch.matchId]);

  // 自动逐步回放定时器
  useEffect(() => {
    if (!playing) return;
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

  const snap = useMemo(() => replayBoardAt(activeMatch, step), [activeMatch, step]);
  const reportRows = useMemo(() => buildReport(lesson), [lesson]);

  const k0 = findKid(lesson, activeMatch.sides[0].kidId);
  const k1 = findKid(lesson, activeMatch.sides[1].kidId);
  const p0 = snap.plantedCount[0];
  const p1 = snap.plantedCount[1];
  const diff = Math.abs(p0 - p1);
  const lineDiff = Math.abs(lineNums[0] - lineNums[1]);

  // === 视图 3：课后数据报告 ===
  if (tab === "report" && !readOnly) {
    return (
      <div className="th-report-wrap">
        <div className="th-report-head">
          <div className="th-tabs">
            <button type="button" className="th-chip" onClick={() => setTab("replay")}>
              🎬 3D 格子回放舞台
            </button>
            <button type="button" className="th-chip" onClick={() => setTab("wall")}>
              🖼️ 多底板对比墙 ({allMatches.length})
            </button>
            <button type="button" className="th-chip active">
              📊 课后数据报告
            </button>
          </div>
          <a className="th-btn-go" href={`${API_BASE}/territory/report.csv`} download="占地盘课堂报告.csv">
            📥 导出 Excel (CSV)
          </a>
        </div>

        <div className="th-table-box">
          <table className="th-table">
            <thead>
              <tr>
                <th>小朋友</th>
                <th>第一局（骰子1–6）</th>
                <th>第二局（转盘1–7）</th>
                <th>按数取物（吻合/偏差）</th>
                <th>比较与插收（正确/偏差）</th>
                <th>🌟 直接看数比大小</th>
                <th>求助</th>
              </tr>
            </thead>
            <tbody>
              {reportRows.map((r) => {
                const g1 = r.games.find((g) => g.gameNo === 1);
                const g2 = r.games.find((g) => g.gameNo === 2);
                return (
                  <tr key={r.kidId} className={r.takeWrong >= 2 || r.judgeWrong >= 2 ? "attn" : ""}>
                    <td>
                      <span className="em">{r.animal}</span> <b>{r.name}</b>
                    </td>
                    <td>
                      {g1 ? (
                        <span>
                          vs {findKid(lesson, g1.opponentId)?.name ?? "-"} · <b>{g1.myPlanted}:{g1.opponentPlanted}</b>
                        </span>
                      ) : (
                        <span className="muted">未记录</span>
                      )}
                    </td>
                    <td>
                      {g2 ? (
                        <span>
                          vs {findKid(lesson, g2.opponentId)?.name ?? "-"} · <b>{g2.myPlanted}:{g2.opponentPlanted}</b>
                        </span>
                      ) : (
                        <span className="muted">未记录</span>
                      )}
                    </td>
                    <td>
                      {r.takeCorrect + r.takeWrong > 0 ? (
                        <span>
                          <b className="ok">{r.takeCorrect}</b> / <b className={r.takeWrong > 0 ? "warn" : ""}>{r.takeWrong}</b>
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>
                      {r.judgeCorrect + r.judgeWrong > 0 ? (
                        <span>
                          <b className="ok">{r.judgeCorrect}</b> / <b className={r.judgeWrong > 0 ? "warn" : ""}>{r.judgeWrong}</b>
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>{r.directCompareCount > 0 ? `🌟 ${r.directCompareCount} 轮` : "-"}</td>
                    <td>{r.helpCount > 0 ? `🙋 ${r.helpCount}` : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // === 视图 2：多块底板同屏展览墙（对应教材 P79 集体交流出示多块底板比大小） ===
  if (tab === "wall" && !readOnly) {
    return (
      <div className="th-wall-wrap">
        <div className="th-report-head">
          <div className="th-tabs">
            <button type="button" className="th-chip" onClick={() => setTab("replay")}>
              🎬 3D 格子回放舞台
            </button>
            <button type="button" className="th-chip active">
              🖼️ 多底板对比墙 ({allMatches.length})
            </button>
            <button type="button" className="th-chip" onClick={() => setTab("report")}>
              📊 课后数据报告
            </button>
          </div>
          <div className="th-wall-tip">
            课堂提问：“大家看看这几块底板，游戏双方哪边占的地盘大？你是怎么看出来的？”（点击任一底板进入 3D 全过程回放）
          </div>
        </div>

        {allMatches.length === 0 ? (
          <div className="th-wall-empty">
            <p>当前还没有完成的学生对局，已为您准备备课示例底板：</p>
            <div style={{ maxWidth: 460, width: "100%" }}>
              <BoardMiniPreview match={sampleMatch} kids={lesson.kids} showHeader />
            </div>
            <button type="button" className="th-btn-hero" onClick={() => setTab("replay")}>
              🎬 打开示例对局 3D 回放
            </button>
          </div>
        ) : (
          <div className="th-wall-grid">
            {allMatches.map(({ gameNo, match }) => {
              const a = findKid(lesson, match.sides[0].kidId);
              const b = findKid(lesson, match.sides[1].kidId);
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
                      共 {match.rounds.length} 轮 / {match.timeline.length} 步
                    </span>
                  </div>
                  <BoardMiniPreview match={match} kids={lesson.kids} showHeader />
                  <div className="th-wall-card-foot">
                    <span>
                      {a?.name ?? "左席"} <b>{plantedOf(match.sides[0])}</b> : <b>{plantedOf(match.sides[1])}</b> {b?.name ?? "右席"}
                    </span>
                    <span className="go-replay">▶ 3D 全过程回放</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // === 视图 1（主视图）：3D 格子全过程回放舞台 + 一键排队对齐比地盘 + 心理数线 ===
  const bannerText = playing
    ? `🎬 正在回放第 ${step}/${totalSteps} 步：${describeGridEvent(snap.lastEvent, k0?.name ?? "左方", k1?.name ?? "右方")}`
    : alignCompare
      ? p0 === p1
        ? `✨ 已按列对齐：两块地盘一样大（都是 ${p0} 格）！`
        : `✨ 已按列对齐！发光的插钉多出了 ${diff} 格 → ${p0 > p1 ? k0?.name ?? "左方" : k1?.name ?? "右方"}占的地盘更大！`
      : step < totalSteps
        ? `回放暂停（第 ${step}/${totalSteps} 步）：${describeGridEvent(snap.lastEvent, k0?.name ?? "左方", k1?.name ?? "右方")}`
        : `看看这块底板的真实插孔位置：哪边占的地盘大？可点下方「▶ 回放全过程」或「✨ 排队对齐比地盘」！`;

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

        {/* 顶部比分与实时步骤解说 */}
        <div className="th-3d-hud-top">
          <div className="th-demo-score">
            <span className="pill red">
              👈 {k0 ? `${k0.animal} ${k0.name}` : "左方"}：地盘 <b>{p0}</b> 格（盘剩 {snap.dishCount[0]}）
            </span>
            {isSample && <span className="pill center-roll">🌟 备课示例回放</span>}
            <span className="pill yellow">
              {k1 ? `${k1.animal} ${k1.name}` : "右方"}：地盘 <b>{p1}</b> 格（盘剩 {snap.dishCount[1]}） 👉
            </span>
          </div>
          <div className="th-demo-banner">{bannerText}</div>
        </div>

        {/* 底部回放控制台 + 底板切换 + 1-7 数线小路 */}
        <div className="th-review-dock">
          {!readOnly && (
            <div className="th-review-row">
              <div className="th-tabs">
                <button type="button" className="th-chip active">
                  🎬 3D 回放舞台
                </button>
                <button type="button" className="th-chip" onClick={() => setTab("wall")}>
                  🖼️ 多底板对比墙 ({allMatches.length})
                </button>
                <button type="button" className="th-chip" onClick={() => setTab("report")}>
                  📊 数据报告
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
                      {match.pinned ? "📌" : ""}第{gameNo}局·{match.tablet}号({a?.name ?? "A"}:{b?.name ?? "B"})
                    </button>
                  );
                })}
              </div>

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
                {alignCompare ? "🔍 还原孩子原始插孔" : "✨ 排队对齐比地盘"}
              </button>
            </div>
          )}

          {/* 3D 格子时间轴回放条 */}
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
              <button
                type="button"
                className="th-chip"
                onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
              >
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

          {/* 回合书签 + 1–7 心理数线联动 */}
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
                🪨 1–7 数线：<b>{lineNums[0]}</b> 和 <b>{lineNums[1]}</b> →{" "}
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
