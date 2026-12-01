import type { PegColor, Role } from "@smart-classroom/territory-core";

/**
 * 派派与麦麦的可爱小刺猬插画（呼应教材底卡5角色形象）
 */
export function HedgehogSvg({ role, size = 54 }: { role: Role; size?: number }) {
  const isPaipai = role === "paipai";
  const spineColor = isPaipai ? "#6d4c3d" : "#8d5b3e";
  const faceColor = isPaipai ? "#f7dfc1" : "#fce6cd";
  const accent = isPaipai ? "#4f9df7" : "#f47299";

  return (
    <svg width={size} height={size} viewBox="0 0 80 80" aria-hidden="true">
      {/* Spines */}
      <path
        d="M12 44 L8 34 L18 32 L16 20 L27 23 L32 12 L41 19 L49 12 L54 23 L65 20 L63 32 L72 34 L68 45 C68 58 58 66 40 66 C22 66 12 58 12 44 Z"
        fill={spineColor}
      />
      {/* Body/Face */}
      <ellipse cx="40" cy="48" rx="23" ry="18" fill={faceColor} />
      {/* Ears */}
      <circle cx="22" cy="36" r="5.5" fill={faceColor} stroke={spineColor} strokeWidth="2" />
      <circle cx="58" cy="36" r="5.5" fill={faceColor} stroke={spineColor} strokeWidth="2" />
      {/* Eyes */}
      <circle cx="32" cy="45" r="3.4" fill="#2b211c" />
      <circle cx="33.1" cy="43.8" r="1.2" fill="#fff" />
      <circle cx="48" cy="45" r="3.4" fill="#2b211c" />
      <circle cx="49.1" cy="43.8" r="1.2" fill="#fff" />
      {/* Blush */}
      <ellipse cx="26" cy="50" rx="4" ry="2.4" fill="#ff9fb2" opacity="0.7" />
      <ellipse cx="54" cy="50" rx="4" ry="2.4" fill="#ff9fb2" opacity="0.7" />
      {/* Nose & smile */}
      <ellipse cx="40" cy="50.5" rx="3.3" ry="2.4" fill="#3a2820" />
      <path d="M35.5 55 Q40 59.5 44.5 55" fill="none" stroke="#3a2820" strokeWidth="2.2" strokeLinecap="round" />
      {/* Cute accessory: blue scarf for Paipai, pink bow for Maimai */}
      {isPaipai ? (
        <g>
          <path d="M23 60 Q40 67 57 60 L54 67 Q40 72 26 67 Z" fill={accent} />
          <path d="M46 64 L54 74 L47 75 L41 66 Z" fill="#2c7be5" />
        </g>
      ) : (
        <g transform="translate(54, 24) rotate(18)">
          <ellipse cx="-6" cy="0" rx="6" ry="4" fill={accent} />
          <ellipse cx="6" cy="0" rx="6" ry="4" fill={accent} />
          <circle cx="0" cy="0" r="3" fill="#ffcf56" />
        </g>
      )}
    </svg>
  );
}

/**
 * 立体感蘑菇头插钉（红色 / 黄色，和教材插钉呼应）
 */
export function PegSvg({
  color,
  size = 42,
  glow = false,
  muted = false
}: {
  color: PegColor;
  size?: number;
  glow?: boolean;
  muted?: boolean;
}) {
  const isRed = color === "red";
  const main = isRed ? "#eb3b3b" : "#f6b718";
  const dark = isRed ? "#b71c1c" : "#c78400";
  const light = isRed ? "#ff8a80" : "#fff1a8";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 60 60"
      style={{ opacity: muted ? 0.35 : 1, filter: glow ? "drop-shadow(0 0 8px rgba(255,213,79,0.95))" : undefined }}
      aria-hidden="true"
    >
      {/* Shadow */}
      <ellipse cx="30" cy="52" rx="18" ry="5" fill="rgba(0,0,0,0.16)" />
      {/* Base stem */}
      <rect x="23" y="34" width="14" height="17" rx="5" fill={dark} />
      {/* Rounded cap */}
      <circle cx="30" cy="27" r="20" fill={main} stroke={dark} strokeWidth="2.5" />
      {/* Glossy highlight */}
      <ellipse cx="23" cy="19" rx="7" ry="4.5" transform="rotate(-25 23 19)" fill={light} opacity="0.82" />
      <circle cx="30" cy="27" r="14" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="2" />
    </svg>
  );
}
