import { useEffect, useState } from "react";
import { findKid, type LessonState } from "@smart-classroom/territory-core";
import { Lottery3DCanvas } from "./Lottery3DCanvas";
import { teacherSound } from "./sound";

interface LotteryStageProps {
  lesson: LessonState;
  onDraw: () => void;
  onSwap: (kidA: string, kidB: string) => void;
  onStartGame2: () => void;
  readOnly?: boolean;
}

export function LotteryStage({ lesson, onDraw, onSwap, onStartGame2, readOnly = false }: LotteryStageProps) {
  const [spinning, setSpinning] = useState(false);
  const [showCards, setShowCards] = useState(Boolean(lesson.lottery));
  const [selectedKid, setSelectedKid] = useState<string | null>(null);
  const drawNo = lesson.lottery?.drawNo ?? 0;

  useEffect(() => {
    if (drawNo === 0) {
      setShowCards(false);
      return;
    }
    setSpinning(true);
    setShowCards(false);
    setSelectedKid(null);
    teacherSound.speakKeys(["lottery_start"]);
    const ticks: number[] = [];
    for (let i = 0; i < 16; i += 1) {
      ticks.push(window.setTimeout(() => teacherSound.sfxTick(i), i * 130));
    }
    const done = window.setTimeout(() => {
      setSpinning(false);
      setShowCards(true);
      teacherSound.sfxFanfare();
      teacherSound.speakKeys(["lottery_done"]);
    }, 2200);
    return () => {
      ticks.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(done);
    };
  }, [drawNo]);

  function clickKid(kidId: string) {
    if (readOnly) return;
    if (!selectedKid) {
      setSelectedKid(kidId);
      return;
    }
    if (selectedKid === kidId) {
      setSelectedKid(null);
      return;
    }
    onSwap(selectedKid, kidId);
    setSelectedKid(null);
  }

  function announcePairs() {
    if (!lesson.lottery) return;
    const text = lesson.lottery.pairs
      .map((p) => {
        const a = findKid(lesson, p.kidIds[0])?.name ?? "";
        const b = findKid(lesson, p.kidIds[1])?.name ?? "";
        return `${p.tablet}号平板，${a}和${b}`;
      })
      .join("。");
    teacherSound.speakText(text);
  }

  return (
    <div className="th-lottery-wrap">
      <Lottery3DCanvas kids={lesson.kids} lottery={lesson.lottery} spinning={spinning} />

      <div className="th-lottery-overlay">
        <div className="th-lottery-head">
          <h2>🎡 第二局随机换对手 · 3D 大抽签（转盘 1–7）</h2>
          {!readOnly && (
            <div className="th-lottery-btns">
              <button
                type="button"
                className="th-btn-hero"
                disabled={spinning}
                onClick={() => {
                  teacherSound.unlock();
                  onDraw();
                }}
              >
                {spinning ? "正在疯狂抽签中…" : lesson.lottery ? "🔄 重新抽一次" : "🎡 开始 3D 抽签！"}
              </button>
              {showCards && lesson.lottery && (
                <>
                  <button type="button" className="th-chip light" onClick={announcePairs}>
                    🔊 播报分组
                  </button>
                  <button
                    type="button"
                    className="th-btn-go"
                    onClick={() => {
                      teacherSound.speakKeys(["game2_intro"]);
                      onStartGame2();
                    }}
                  >
                    🚀 确认分组，开始第二局（转盘 1–7）
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {!lesson.lottery && !spinning && (
          <div className="th-lottery-prompt">
            点击上方「开始 3D 抽签」，系统将自动为 16 位小朋友重新配对，且不和第一局重复！
          </div>
        )}

        {spinning && <div className="th-lottery-prompt spinning">✨ 正在为小朋友寻找新对手… ✨</div>}

        {showCards && lesson.lottery && (
          <>
            {!readOnly && (
              <div className="th-swap-tip">
                {selectedKid
                  ? `已选中「${findKid(lesson, selectedKid)?.name}」，请点击另一位小朋友进行互换`
                  : "提示：点击任意两位小朋友可手动微调分组；平板上已自动显示对应的新搭档"}
              </div>
            )}
            <div className="th-pair-grid">
              {lesson.lottery.pairs.map((pair) => {
                const k0 = findKid(lesson, pair.kidIds[0]);
                const k1 = findKid(lesson, pair.kidIds[1]);
                return (
                  <div key={pair.tablet} className="th-pair-card">
                    <div className="th-pair-tablet">{pair.tablet}号平板</div>
                    <div className="th-pair-vs">
                      <button
                        type="button"
                        className={`th-pair-kid ${selectedKid === pair.kidIds[0] ? "sel" : ""}`}
                        style={{ background: k0?.color ?? "#eee" }}
                        onClick={() => clickKid(pair.kidIds[0])}
                      >
                        <span className="em">{k0?.animal ?? "🙂"}</span>
                        <span className="nm">{k0?.name ?? "小朋友"}</span>
                      </button>
                      <span className="vs">VS</span>
                      <button
                        type="button"
                        className={`th-pair-kid ${selectedKid === pair.kidIds[1] ? "sel" : ""}`}
                        style={{ background: k1?.color ?? "#eee" }}
                        onClick={() => clickKid(pair.kidIds[1])}
                      >
                        <span className="em">{k1?.animal ?? "🙂"}</span>
                        <span className="nm">{k1?.name ?? "小朋友"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
