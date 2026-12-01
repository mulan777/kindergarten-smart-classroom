import { useMemo, useState } from "react";
import {
  buildReport,
  findKid,
  type GameNo,
  type LessonState,
  type MatchState,
  type PegColor
} from "@smart-classroom/territory-core";
import { Scene3DCanvas } from "./Scene3DCanvas";
import { teacherSound } from "./sound";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

interface ReviewAndReportProps {
  lesson: LessonState;
  onSetFocus: (focus: { gameNo: GameNo; tablet: number } | null) => void;
  readOnly?: boolean;
}

export function ReviewAndReport({ lesson, onSetFocus, readOnly = false }: ReviewAndReportProps) {
  const [tab, setTab] = useState<"3d" | "report">("3d");
  const [showCompare, setShowCompare] = useState(false);
  const [lineNums, setLineNums] = useState<[number, number]>([5, 3]);

  const allMatches = useMemo(() => {
    const list: Array<{ gameNo: GameNo; match: MatchState }> = [];
    const g1 = lesson.currentGame === 1 ? Object.values(lesson.matches) : lesson.archive.game1;
    const g2 = lesson.currentGame === 2 ? Object.values(lesson.matches) : lesson.archive.game2;
    for (const m of g2) if (m.sides[0].planted + m.sides[1].planted > 0 || m.pinned) list.push({ gameNo: 2, match: m });
    for (const m of g1) if (m.sides[0].planted + m.sides[1].planted > 0 || m.pinned) list.push({ gameNo: 1, match: m });
    list.sort((a, b) => Number(b.match.pinned) - Number(a.match.pinned) || b.gameNo - a.gameNo || a.match.tablet - b.match.tablet);
    return list;
  }, [lesson]);

  const activeEntry = useMemo(() => {
    if (lesson.reviewFocus) {
      const found = allMatches.find(
        (x) => x.gameNo === lesson.reviewFocus!.gameNo && x.match.tablet === lesson.reviewFocus!.tablet
      );
      if (found) return found;
    }
    return allMatches[0] ?? null;
  }, [lesson.reviewFocus, allMatches]);

  const reportRows = useMemo(() => buildReport(lesson), [lesson]);

  const activeMatch = activeEntry?.match ?? null;
  const k0 = findKid(lesson, activeMatch?.sides[0].kidId);
  const k1 = findKid(lesson, activeMatch?.sides[1].kidId);
  const p0 = activeMatch?.sides[0].planted ?? 6;
  const p1 = activeMatch?.sides[1].planted ?? 4;
  const colors: [PegColor, PegColor] = [
    activeMatch?.sides[0].color ?? "red",
    activeMatch?.sides[1].color ?? "yellow"
  ];

  const diff = Math.abs(p0 - p1);
  const lineDiff = Math.abs(lineNums[0] - lineNums[1]);

  if (tab === "report" && !readOnly) {
    return (
      <div className="th-report-wrap">
        <div className="th-report-head">
          <div className="th-tabs">
            <button type="button" className="th-chip" onClick={() => setTab("3d")}>
              🏆 3D 地盘交流
            </button>
            <button type="button" className="th-chip active">
              📊 课后数据报告
            </button>
          </div>
          <a
            className="th-btn-go"
            href={`${API_BASE}/territory/report.csv`}
            download="占地盘课堂报告.csv"
          >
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
                <th>按数取物（一次对 / 错）</th>
                <th>比多少（对 / 错）</th>
                <th>比地盘（对 / 错）</th>
                <th>求助</th>
              </tr>
            </thead>
            <tbody>
              {reportRows.map((r) => {
                const g1 = r.games.find((g) => g.gameNo === 1);
                const g2 = r.games.find((g) => g.gameNo === 2);
                const takeTotal = r.takeCorrect + r.takeWrong;
                const judgeTotal = r.judgeCorrect + r.judgeWrong;
                const needsAttention = r.takeWrong >= 2 || r.judgeWrong >= 2;
                return (
                  <tr key={r.kidId} className={needsAttention ? "attn" : ""}>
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
                      {takeTotal > 0 ? (
                        <span>
                          <b className="ok">{r.takeCorrect}</b> / <b className={r.takeWrong > 0 ? "warn" : ""}>{r.takeWrong}</b>{" "}
                          ({Math.round((r.takeCorrect / takeTotal) * 100)}%)
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>
                      {judgeTotal > 0 ? (
                        <span>
                          <b className="ok">{r.judgeCorrect}</b> / <b className={r.judgeWrong > 0 ? "warn" : ""}>{r.judgeWrong}</b>{" "}
                          ({Math.round((r.judgeCorrect / judgeTotal) * 100)}%)
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>
                      {r.finalCorrect + r.finalWrong > 0 ? `${r.finalCorrect} / ${r.finalWrong}` : "-"}
                    </td>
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

  return (
    <div className="th-review-wrap">
      <div className="th-review-3d">
        <Scene3DCanvas
          mode="review"
          roller="dice"
          pegsPerSide={activeMatch?.config.pegsPerSide ?? lesson.pegsPerSide}
          planted={[p0, p1]}
          taken={[0, 0]}
          colors={colors}
          showCompareLines={false}
          showTerritoryCompare={showCompare}
          rollerValue={null}
          rollTrigger={0}
          cheerSide={showCompare ? (p0 > p1 ? 0 : p1 > p0 ? 1 : null) : null}
          cameraPreset={showCompare ? "territory" : "overview"}
        />

        {/* Top floating HUD */}
        <div className="th-3d-hud-top">
          <div className="th-demo-score">
            <span className="pill red">
              {k0 ? `${k0.animal} ${k0.name}` : "派派"}：{p0} 格
            </span>
            <span className="pill yellow">
              {k1 ? `${k1.animal} ${k1.name}` : "麦麦"}：{p1} 格
            </span>
          </div>
          <div className="th-demo-banner">
            {showCompare
              ? p0 === p1
                ? `一列对一列看，两块地盘一样大（都是 ${p0} 格）！`
                : `发光的插钉多出来了 ${diff} 格！${p0 > p1 ? k0?.name ?? "红方" : k1?.name ?? "黄方"}占的地盘更大！`
              : "大家看看这块底板：哪边占的地盘大？你是怎么看出来的？"}
          </div>
        </div>

        {/* Bottom controls: match switcher + compare button + 1–7 number line */}
        <div className="th-review-dock">
          {!readOnly && (
            <div className="th-review-row">
              <div className="th-tabs">
                <button type="button" className="th-chip active">
                  🏆 3D 地盘交流
                </button>
                <button type="button" className="th-chip" onClick={() => setTab("report")}>
                  📊 课后数据报告
                </button>
              </div>

              <div className="th-match-pills">
                {allMatches.length === 0 ? (
                  <span className="th-chip">示例棋盘（尚未有已完成的对局）</span>
                ) : (
                  allMatches.map(({ gameNo, match }) => {
                    const a = findKid(lesson, match.sides[0].kidId);
                    const b = findKid(lesson, match.sides[1].kidId);
                    const active = activeEntry?.gameNo === gameNo && activeEntry.match.tablet === match.tablet;
                    return (
                      <button
                        key={`${gameNo}-${match.tablet}`}
                        type="button"
                        className={`th-chip ${active ? "active" : ""}`}
                        onClick={() => {
                          setShowCompare(false);
                          onSetFocus({ gameNo, tablet: match.tablet });
                          const lastRound = match.history[match.history.length - 1];
                          if (lastRound) setLineNums([lastRound.rolls[0], lastRound.rolls[1]]);
                        }}
                      >
                        {match.pinned ? "📌 " : ""}第{gameNo}局·{match.tablet}号 ({a?.name ?? "A"} vs {b?.name ?? "B"})
                      </button>
                    );
                  })
                )}
              </div>

              <button
                type="button"
                className="th-btn-hero"
                onClick={() => {
                  const next = !showCompare;
                  setShowCompare(next);
                  if (next) teacherSound.sfxReveal();
                }}
              >
                {showCompare ? "🙈 收起连线" : "✨ 一一对应比地盘"}
              </button>
            </div>
          )}

          {/* 1–7 心理数线小路 (教材要点提示：发展7以内的心理数线) */}
          <div className="th-numline-bar">
            <div className="th-numline-title">
              🪨 7以内数线小路（点击任意数字比大小）：
              <b>
                {lineNums[0]} 和 {lineNums[1]} →{" "}
                {lineNums[0] === lineNums[1]
                  ? "一样大"
                  : `${Math.max(lineNums[0], lineNums[1])} 更大，多 ${lineDiff}`}
              </b>
            </div>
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
                      {hasA && <span className="mk red">🔴</span>}
                      {hasB && <span className="mk yellow">🟡</span>}
                    </div>
                    <span className="th-stone-num">{n}</span>
                  </button>
                );
              })}
            </div>
            {activeMatch && activeMatch.history.length > 0 && (
              <div className="th-round-picks">
                <span>本局关键回合：</span>
                {activeMatch.history.slice(-5).map((h) => (
                  <button
                    key={h.roundNo}
                    type="button"
                    className="th-mini-act"
                    onClick={() => {
                      teacherSound.sfxPop(3);
                      setLineNums([h.rolls[0], h.rolls[1]]);
                    }}
                  >
                    第{h.roundNo}轮 ({h.rolls[0]} vs {h.rolls[1]})
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
