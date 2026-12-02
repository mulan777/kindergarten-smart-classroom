import { useEffect, useRef, useState } from "react";
import { findKid, type LessonState } from "@smart-classroom/territory-core";
import { Lottery3DCanvas } from "./Lottery3DCanvas";
import { teacherSound } from "./sound";

interface LotteryStageProps {
  lesson: LessonState;
  onDraw: () => void;
  onSwap: (kidA: string, kidB: string) => void;
  onStartGame2: (autoStartTimer: boolean) => void;
  readOnly?: boolean;
}

export function LotteryStage({ lesson, onDraw, onSwap, onStartGame2, readOnly = false }: LotteryStageProps) {
  const drawNo = lesson.lottery?.drawNo ?? 0;
  const [spinning, setSpinning] = useState(false);
  const [showCards, setShowCards] = useState(drawNo > 0);
  const [selectedKid, setSelectedKid] = useState<string | null>(null);
  // 记录已展示过的签次，避免切回「⑤ 抽签签到」或刷新页面时重复空转重播抽签语音
  const seenDrawNoRef = useRef<number>(drawNo);

  useEffect(() => {
    if (drawNo === 0) {
      seenDrawNoRef.current = 0;
      setSpinning(false);
      setShowCards(false);
      return;
    }
    if (drawNo === seenDrawNoRef.current) {
      setShowCards(true);
      return;
    }
    seenDrawNoRef.current = drawNo;
    setSpinning(true);
    setShowCards(false);
    setSelectedKid(null);
    teacherSound.speakKeys(["lottery_start"]);
    const ticks: number[] = [];
    for (let i = 0; i < 14; i += 1) {
      ticks.push(window.setTimeout(() => teacherSound.sfxTick(i), i * 130));
    }
    const done = window.setTimeout(() => {
      setSpinning(false);
      setShowCards(true);
      teacherSound.sfxFanfare();
      teacherSound.speakKeys(["lottery_done"]);
    }, 1900);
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

  const pairs = lesson.lottery?.pairs ?? [];
  const totalSeats = pairs.length * 2;
  const checkedSeats = pairs.reduce(
    (acc, p) => acc + (p.checkedIn?.[0] ? 1 : 0) + (p.checkedIn?.[1] ? 1 : 0),
    0
  );

  return (
    <div className="th-lottery-wrap">
      <Lottery3DCanvas kids={lesson.kids} lottery={lesson.lottery} spinning={spinning} />

      <div className="th-lottery-overlay">
        <div className="th-lottery-head">
          <div>
            <h2>🎡 挑战升级：解锁 1–7 七彩大转盘 · 随机抽新搭档</h2>
            {showCards && lesson.lottery && (
              <div className="th-checkin-progress">
                📍 各号平板现场签到进度：<b>{checkedSeats} / {totalSeats}</b> 人已到位
              </div>
            )}
          </div>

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
                {spinning ? "正在旋转配对…" : lesson.lottery ? "🔄 重新抽签" : "🎡 开始 3D 抽签！"}
              </button>

              {showCards && lesson.lottery && (
                <>
                  <button type="button" className="th-chip light" onClick={announcePairs}>
                    🔊 语音播报分组
                  </button>
                  <button
                    type="button"
                    className="th-btn-go"
                    onClick={() => {
                      teacherSound.speakKeys(["game2_intro"]);
                      onStartGame2(true);
                    }}
                  >
                    🚀 开始第二局（直进棋盘 + 启动倒计时）
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {!lesson.lottery && !spinning && (
          <div className="th-lottery-prompt">
            🌟 难度升级啦！数字从 6 升级到 <b>7</b>，骰子变身 <b>1–7 数字转盘</b>！点上方「开始 3D 抽签」为小朋友匹配新搭档吧！
          </div>
        )}

        {spinning && <div className="th-lottery-prompt spinning">✨ 正在寻找不重复的新搭档… ✨</div>}

        {showCards && lesson.lottery && (
          <>
            {!readOnly && (
              <div className="th-swap-tip">
                {selectedKid
                  ? `已选中「${findKid(lesson, selectedKid)?.name}」，请点击另一位小朋友互换位置`
                  : "请小朋友走到各自平板前点击「👋 我到啦」签到（绿勾亮起即到位）；老师点击任意两人也可手动调换"}
              </div>
            )}
            <div className="th-pair-grid">
              {pairs.map((pair) => {
                const k0 = findKid(lesson, pair.kidIds[0]);
                const k1 = findKid(lesson, pair.kidIds[1]);
                const c0 = Boolean(pair.checkedIn?.[0]);
                const c1 = Boolean(pair.checkedIn?.[1]);
                return (
                  <div key={pair.tablet} className={`th-pair-card ${c0 && c1 ? "all-checked" : ""}`}>
                    <div className="th-pair-tablet">
                      {pair.tablet}号平板 {c0 && c1 ? "✅ 全员就位" : ""}
                    </div>
                    <div className="th-pair-vs">
                      <button
                        type="button"
                        className={`th-pair-kid ${selectedKid === pair.kidIds[0] ? "sel" : ""} ${c0 ? "checked" : ""}`}
                        style={{ background: k0?.color ?? "#eee" }}
                        onClick={() => clickKid(pair.kidIds[0])}
                      >
                        <span className="em">{k0?.animal ?? "🙂"}</span>
                        <span className="nm">{k0?.name ?? "小朋友"}</span>
                        <span className={`ci-tag ${c0 ? "ok" : ""}`}>{c0 ? "✓ 已签到" : "👈 左席"}</span>
                      </button>
                      <span className="vs">VS</span>
                      <button
                        type="button"
                        className={`th-pair-kid ${selectedKid === pair.kidIds[1] ? "sel" : ""} ${c1 ? "checked" : ""}`}
                        style={{ background: k1?.color ?? "#eee" }}
                        onClick={() => clickKid(pair.kidIds[1])}
                      >
                        <span className="em">{k1?.animal ?? "🙂"}</span>
                        <span className="nm">{k1?.name ?? "小朋友"}</span>
                        <span className={`ci-tag ${c1 ? "ok" : ""}`}>{c1 ? "✓ 已签到" : "右席 👉"}</span>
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
