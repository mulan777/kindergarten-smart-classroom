import { useEffect, useRef, useState } from "react";
import { sound } from "./sound";

const SECTORS = [
  { num: 1, color: "#ff6b6b" },
  { num: 2, color: "#ffa94d" },
  { num: 3, color: "#ffd43b" },
  { num: 4, color: "#69db7c" },
  { num: 5, color: "#4dabf7" },
  { num: 6, color: "#9775fa" },
  { num: 7, color: "#f783ac" }
];

const SECTOR_ANGLE = 360 / SECTORS.length;

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function wedgePath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const [x1, y1] = polar(cx, cy, r, startDeg);
  const [x2, y2] = polar(cx, cy, r, endDeg);
  return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

interface SpinnerWheelProps {
  value: number | null;
  canRoll: boolean;
  onRoll: () => void;
  rollSignal: number;
}

/**
 * 第二局数字转盘（1–7）：和第一局骰子在同一位置、同一操作方式，只是从 1–6 骰子换成 1–7 转盘。
 */
export function SpinnerWheel({ value, canRoll, onRoll, rollSignal }: SpinnerWheelProps) {
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const lastSignal = useRef(rollSignal);
  const rotRef = useRef(0);

  useEffect(() => {
    if (rollSignal === lastSignal.current) return;
    lastSignal.current = rollSignal;
    if (value == null) return;

    const idx = Math.max(0, Math.min(SECTORS.length - 1, value - 1));
    // Sector idx center sits at (idx + 0.5) * SECTOR_ANGLE clockwise from 12 o'clock.
    // To put that sector center under the top pointer (0 deg), rotate wheel clockwise by (360 - center).
    const targetMod = (360 - (idx + 0.5) * SECTOR_ANGLE + 360) % 360;
    const currentMod = ((rotRef.current % 360) + 360) % 360;
    let delta = targetMod - currentMod;
    if (delta < 0) delta += 360;
    const nextRot = rotRef.current + 360 * 3 + delta;
    rotRef.current = nextRot;
    setSpinning(true);
    setRotation(nextRot);

    let step = 0;
    const iv = window.setInterval(() => {
      step += 1;
      sound.sfxTick(step);
    }, 105);
    const stopTicks = window.setTimeout(() => window.clearInterval(iv), 980);
    const done = window.setTimeout(() => {
      window.clearInterval(iv);
      setSpinning(false);
    }, 1150);
    return () => {
      window.clearInterval(iv);
      window.clearTimeout(stopTicks);
      window.clearTimeout(done);
    };
  }, [rollSignal, value]);

  return (
    <button
      type="button"
      className={`t-spinner-btn ${canRoll ? "t-pulse" : ""}`}
      disabled={!canRoll}
      onClick={() => {
        if (!canRoll) return;
        sound.unlock();
        onRoll();
      }}
    >
      <div className="t-spinner-wrap">
        {/* Top pointer triangle */}
        <svg viewBox="0 0 24 20" className="t-spinner-pointer" aria-hidden="true">
          <polygon points="12,19 2,2 22,2" fill="#e53935" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
        </svg>

        <svg
          viewBox="0 0 200 200"
          className="t-spinner-svg"
          style={{
            transform: `rotate(${rotation}deg)`,
            transition: spinning ? "transform 1.12s cubic-bezier(0.16, 0.92, 0.24, 1)" : "none"
          }}
        >
          <circle cx="100" cy="100" r="96" fill="#fff" stroke="#d49b4b" strokeWidth="6" />
          {SECTORS.map((s, i) => {
            const start = i * SECTOR_ANGLE;
            const end = (i + 1) * SECTOR_ANGLE;
            const mid = start + SECTOR_ANGLE / 2;
            const [tx, ty] = polar(100, 100, 64, mid);
            const active = !spinning && value === s.num;
            return (
              <g key={s.num}>
                <path
                  d={wedgePath(100, 100, 91, start, end)}
                  fill={s.color}
                  stroke="#fff"
                  strokeWidth={active ? "4" : "2.5"}
                  opacity={value != null && !spinning && !active ? 0.72 : 1}
                />
                <text
                  x={tx}
                  y={ty}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#1f2933"
                  fontSize="26"
                  fontWeight="900"
                  stroke="#fff"
                  strokeWidth="4"
                  paintOrder="stroke"
                  transform={`rotate(${mid} ${tx} ${ty})`}
                >
                  {s.num}
                </text>
              </g>
            );
          })}
          <circle cx="100" cy="100" r="24" fill="#fffdf6" stroke="#d49b4b" strokeWidth="4" />
          <text x="100" y="101" textAnchor="middle" dominantBaseline="central" fontSize="15" fontWeight="900" fill="#b45309">
            {canRoll ? "转" : value != null && !spinning ? value : "★"}
          </text>
        </svg>

        {value != null && !spinning && <span className="t-dice-num">{value}</span>}
      </div>
      <span className="t-roller-label">
        {spinning ? "转盘转动中..." : canRoll ? "点我转转盘" : value != null ? `转到 ${value}` : "等一等"}
      </span>
    </button>
  );
}
