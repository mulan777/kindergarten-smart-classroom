import { useEffect, useRef, useState } from "react";
import { sound } from "./sound";

const PIPS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72]
  ],
  3: [
    [26, 26],
    [50, 50],
    [74, 74]
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72]
  ],
  5: [
    [26, 26],
    [74, 26],
    [50, 50],
    [26, 74],
    [74, 74]
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76]
  ]
};

interface DiceWidgetProps {
  value: number | null;
  canRoll: boolean;
  onRoll: () => void;
  /** 每次新掷出时递增，用于触发翻滚动画 */
  rollSignal: number;
}

export function DiceWidget({ value, canRoll, onRoll, rollSignal }: DiceWidgetProps) {
  const [rolling, setRolling] = useState(false);
  const [displayVal, setDisplayVal] = useState<number>(value ?? 1);
  const lastSignal = useRef(rollSignal);

  useEffect(() => {
    if (rollSignal === lastSignal.current) {
      if (value != null && !rolling) setDisplayVal(value);
      return;
    }
    lastSignal.current = rollSignal;
    if (value == null) return;
    setRolling(true);
    let step = 0;
    const iv = window.setInterval(() => {
      step += 1;
      setDisplayVal(1 + ((step * 3 + Math.floor(Math.random() * 6)) % 6));
      sound.sfxTick(step);
    }, 85);
    const done = window.setTimeout(() => {
      window.clearInterval(iv);
      setDisplayVal(value);
      setRolling(false);
    }, 680);
    return () => {
      window.clearInterval(iv);
      window.clearTimeout(done);
    };
  }, [rollSignal, value]);

  const pips = PIPS[displayVal] ?? PIPS[1];
  const pipColor = displayVal === 1 || displayVal === 4 ? "#e53935" : "#263238";

  return (
    <button
      type="button"
      className={`t-dice-btn ${canRoll ? "t-pulse" : ""} ${rolling ? "t-dice-rolling" : ""}`}
      disabled={!canRoll}
      onClick={() => {
        if (!canRoll) return;
        sound.unlock();
        onRoll();
      }}
    >
      <div className="t-dice-face">
        <svg viewBox="0 0 100 100" className="t-dice-svg">
          <rect x="4" y="4" width="92" height="92" rx="20" fill="#fffdf6" stroke="#d49b4b" strokeWidth="5" />
          {pips.map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r={displayVal === 1 ? 13 : 9.2} fill={pipColor} />
          ))}
        </svg>
        {value != null && !rolling && <span className="t-dice-num">{value}</span>}
      </div>
      <span className="t-roller-label">
        {rolling ? "翻滚中..." : canRoll ? "点我掷骰子" : value != null ? `掷出 ${value}` : "等一等"}
      </span>
    </button>
  );
}
