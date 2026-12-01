import * as THREE from "three";

/* ======================================================================
 * 《森林果园占地盘》3D 卡通开场动画（纯代码实时渲染，无边框全屏）
 * 角色真实骨骼式动作：走路、跳跃、挥手、指认、转头、眨眼、口型同步
 * 剧情：走进果园 → 想要大地盘 → 猫头鹰送来游戏板 → 掷骰子摆插钉 → 邀请小朋友
 * ==================================================================== */

export type Speaker = "narr" | "pai" | "mai";

export interface FilmClip {
  file: string;
  start: number;
  dur: number;
  speaker: Speaker;
}

export const FILM_CLIPS: FilmClip[] = [
  { file: "s1_a.mp3", start: 1.2, dur: 7.32, speaker: "narr" }, // 森林里的阳光真温暖呀！…发现了一块空空的果园地
  { file: "s1_b.mp3", start: 9.0, dur: 3.65, speaker: "pai" }, // 哇！我想在这儿种满红果果！
  { file: "s1_c.mp3", start: 13.0, dur: 2.4, speaker: "mai" }, // 我也想种满黄果果！
  { file: "s2_a.mp3", start: 17.2, dur: 7.63, speaker: "narr" }, // 好朋友不吵架也不争抢。看！猫头鹰送来了…
  { file: "s3_a.mp3", start: 26.4, dur: 6.98, speaker: "pai" }, // 中间有一根分界长木棍，两边有红插钉和黄插钉，还有数字骰子呢！
  { file: "s3_b.mp3", start: 34.0, dur: 7.37, speaker: "mai" }, // 掷到数字几，就拿几颗插钉排一排！谁多谁就插进地盘，少的收进盘子里！
  { file: "s4_a.mp3", start: 43.4, dur: 5.11, speaker: "mai" } // 小朋友们，谁想上来试一试？我们一起玩《占地盘》吧！
];

export const FILM_TOTAL = 50;
export const FILM_SCENES = [0, 16.2, 25.8, 42.4];

export type SfxKind = "whoosh" | "sparkle" | "dice" | "pop" | "plant" | "boing" | "fanfare" | "hoot" | "thud";

export interface FilmEvent {
  t: number;
  kind: SfxKind;
}

const RED_TO_STICK = (i: number) => 35.6 + i * 0.26;
const RED_TO_HOLE = (i: number) => 39.0 + i * 0.25;
const YEL_TO_STICK = (j: number) => 37.9 + j * 0.28;
const YEL_TO_DISH = (j: number) => 40.4 + j * 0.25;
const FRUIT_RED = (i: number) => 10.0 + i * 0.3;
const FRUIT_YEL = (i: number) => 13.3 + i * 0.25;
const PAI_HOPS = [7.4, 7.95, 9.0, 23.6, 24.2, 24.8, 40.5, 46.6, 47.2, 47.8];
const MAI_HOPS = [7.6, 8.15, 13.0, 23.7, 24.3, 24.9, 41.0, 46.7, 47.3, 47.9];
const PEG_HOP_DUR = 0.32;

export const FILM_EVENTS: FilmEvent[] = (() => {
  const ev: FilmEvent[] = [
    { t: 19.5, kind: "whoosh" },
    { t: 22.1, kind: "sparkle" },
    { t: 23.4, kind: "thud" },
    { t: 23.45, kind: "sparkle" },
    { t: 23.9, kind: "whoosh" },
    { t: 25.2, kind: "hoot" },
    { t: 34.3, kind: "dice" },
    { t: 37.0, kind: "dice" },
    { t: 46.3, kind: "hoot" },
    { t: 47.0, kind: "fanfare" }
  ];
  for (let i = 0; i < 5; i += 1) {
    ev.push({ t: RED_TO_STICK(i), kind: "pop" });
    ev.push({ t: RED_TO_HOLE(i) + PEG_HOP_DUR, kind: "plant" });
  }
  for (let j = 0; j < 3; j += 1) {
    ev.push({ t: YEL_TO_STICK(j), kind: "pop" });
    ev.push({ t: YEL_TO_DISH(j), kind: "pop" });
  }
  for (let i = 0; i < 6; i += 1) {
    ev.push({ t: FRUIT_RED(i), kind: "pop" });
    ev.push({ t: FRUIT_YEL(i), kind: "pop" });
  }
  for (const h of [9.0, 13.0, 23.6, 40.5, 46.6]) ev.push({ t: h, kind: "boing" });
  return ev.sort((a, b) => a.t - b.t);
})();

export function speakerAt(t: number): FilmClip | null {
  for (const c of FILM_CLIPS) {
    if (t >= c.start && t < c.start + c.dur) return c;
  }
  return null;
}

export function sceneIndexAt(t: number): number {
  let idx = 0;
  for (let i = 0; i < FILM_SCENES.length; i += 1) if (t >= FILM_SCENES[i]) idx = i;
  return idx;
}

/* ---------------------------- math helpers ---------------------------- */
type Key = [number, number];
type Key3 = [number, number, number, number];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (e: number) => e * e * (3 - 2 * e);
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const prog = (t: number, t0: number, t1: number) => smooth(clamp01((t - t0) / (t1 - t0)));
const easeOutBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};
const win = (t: number, a: number, b: number) => t >= a && t <= b;

function kf(keys: Key[], t: number): number {
  if (keys.length === 0) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i += 1) {
    const [t1, v1] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      const p = t1 === t0 ? 1 : smooth((t - t0) / (t1 - t0));
      return v0 + (v1 - v0) * p;
    }
  }
  return keys[keys.length - 1][1];
}

function kf3(keys: Key3[], t: number, out: THREE.Vector3): THREE.Vector3 {
  if (t <= keys[0][0]) return out.set(keys[0][1], keys[0][2], keys[0][3]);
  for (let i = 1; i < keys.length; i += 1) {
    const k1 = keys[i];
    if (t <= k1[0]) {
      const k0 = keys[i - 1];
      const p = smooth((t - k0[0]) / (k1[0] - k0[0]));
      return out.set(lerp(k0[1], k1[1], p), lerp(k0[2], k1[2], p), lerp(k0[3], k1[3], p));
    }
  }
  const l = keys[keys.length - 1];
  return out.set(l[1], l[2], l[3]);
}

function hopHeight(t: number, times: number[], h = 0.42, d = 0.48): number {
  let y = 0;
  for (const te of times) {
    const dt = t - te;
    if (dt >= 0 && dt <= d) y = Math.max(y, Math.sin((Math.PI * dt) / d) * h);
  }
  return y;
}

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = s;
    r = Math.imul(r ^ (r >>> 15), r | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------------------- choreography ---------------------------- */
interface Pose {
  x: number;
  z: number;
  rotY: number;
  hop: number;
  walk: number;
  phase: number;
  outL: number;
  outR: number;
  fwdL: number;
  fwdR: number;
  lean: number;
  yaw: number;
  pitch: number;
}

interface CharTracks {
  x: Key[];
  z: Key[];
  rot: Key[];
  outL: Key[];
  outR: Key[];
  fwdL: Key[];
  fwdR: Key[];
  yaw: Key[];
  hops: number[];
}

const PITCH_KEYS: Key[] = [
  [19.6, 0],
  [19.9, -0.45],
  [23.0, -0.45],
  [23.3, 0],
  [26.8, 0],
  [27.1, 0.22],
  [42.2, 0.22],
  [42.5, 0]
];
const LEAN_KEYS: Key[] = [
  [15.3, 0],
  [15.7, 0.22],
  [16.4, 0.22],
  [16.9, 0]
];

const PAI: CharTracks = {
  x: [
    [0, -7.5],
    [4.4, -1.35],
    [19.4, -1.35],
    [20.4, -1.6],
    [25.9, -1.6],
    [26.9, -0.85],
    [42.4, -0.85],
    [42.9, -1.9],
    [43.6, -0.95]
  ],
  z: [
    [0, 0.8],
    [19.4, 0.8],
    [20.4, -0.3],
    [25.9, -0.3],
    [26.9, -0.35],
    [42.4, -0.35],
    [42.9, 0.9],
    [43.6, 2.3]
  ],
  rot: [
    [0, 1.57],
    [4.2, 1.57],
    [4.9, 0],
    [5.7, 0],
    [6.3, 2.6],
    [8.3, 2.6],
    [8.9, 0],
    [15.2, 0],
    [15.6, 1.45],
    [19.3, 1.45],
    [19.6, 0],
    [25.9, 0],
    [26.1, 1.1],
    [26.8, 0],
    [42.4, 0],
    [42.55, -1.6],
    [43.0, 0.4],
    [43.6, 0]
  ],
  outR: [
    [9.3, 0],
    [9.8, 2.3],
    [12.3, 2.3],
    [12.8, 0],
    [15.3, 0],
    [15.6, 0.7],
    [16.5, 0.7],
    [16.9, 0],
    [19.7, 0],
    [20.1, 2.8],
    [21.7, 2.8],
    [22.1, 0],
    [23.4, 0],
    [23.7, 2.6],
    [25.0, 2.6],
    [25.5, 0],
    [29.4, 0],
    [29.8, 0.6],
    [30.9, 0.6],
    [31.3, 0],
    [40.5, 0],
    [40.8, 2.6],
    [41.3, 2.6],
    [41.6, 0.3],
    [44.1, 0.3],
    [44.5, 2.4],
    [46.3, 2.4],
    [46.5, 2.7],
    [48.3, 2.7],
    [48.6, 2.2]
  ],
  outL: [
    [9.3, 0],
    [9.8, 2.3],
    [12.3, 2.3],
    [12.8, 0],
    [15.3, 0],
    [15.6, 0.7],
    [16.5, 0.7],
    [16.9, 0],
    [23.4, 0],
    [23.7, 2.6],
    [25.0, 2.6],
    [25.5, 0],
    [27.0, 0],
    [27.4, 0.5],
    [28.9, 0.5],
    [29.3, 0],
    [40.5, 0],
    [40.8, 2.6],
    [41.3, 2.6],
    [41.6, 0.3],
    [46.3, 0.3],
    [46.5, 2.7],
    [48.3, 2.7],
    [48.6, 0.2]
  ],
  fwdR: [
    [6.0, 0],
    [6.5, 1.5],
    [8.2, 1.5],
    [8.6, 0],
    [16.9, 0],
    [17.3, 0.7],
    [19.0, 0.7],
    [19.4, 0],
    [29.4, 0],
    [29.8, 0.9],
    [30.9, 0.9],
    [31.3, 0],
    [31.5, 0],
    [31.9, 1.1],
    [32.9, 1.1],
    [33.3, 0],
    [33.9, 0],
    [34.15, 2.1],
    [34.4, 0.5],
    [34.9, 0],
    [41.5, 0],
    [41.7, 1.2],
    [42.3, 1.2],
    [42.5, 0]
  ],
  fwdL: [
    [16.9, 0],
    [17.3, 0.7],
    [19.0, 0.7],
    [19.4, 0],
    [27.0, 0],
    [27.4, 1.0],
    [28.9, 1.0],
    [29.3, 0],
    [31.5, 0],
    [31.9, 1.1],
    [32.9, 1.1],
    [33.3, 0],
    [41.5, 0],
    [41.7, 1.2],
    [42.3, 1.2],
    [42.5, 0]
  ],
  yaw: [
    [12.8, 0],
    [13.1, 0.55],
    [15.2, 0.55],
    [15.4, 0],
    [36.9, 0],
    [37.1, 0.45],
    [38.9, 0.45],
    [39.1, 0],
    [43.5, 0],
    [43.8, 0.4],
    [44.3, 0.4],
    [44.6, 0]
  ],
  hops: PAI_HOPS
};

const MAI: CharTracks = {
  x: [
    [0.3, 7.5],
    [4.8, 1.35],
    [19.4, 1.35],
    [20.4, 1.6],
    [25.9, 1.6],
    [26.9, 0.85],
    [42.4, 0.85],
    [42.9, 1.9],
    [43.6, 0.95]
  ],
  z: PAI.z,
  rot: [
    [0, -1.57],
    [4.6, -1.57],
    [5.2, 0],
    [5.8, 0],
    [6.4, -2.6],
    [8.3, -2.6],
    [8.9, 0],
    [15.2, 0],
    [15.6, -1.45],
    [19.3, -1.45],
    [19.6, 0],
    [25.9, 0],
    [26.1, -1.1],
    [26.8, 0],
    [42.4, 0],
    [42.55, 1.6],
    [43.0, -0.4],
    [43.6, 0]
  ],
  outL: [
    [13.2, 0],
    [13.6, 2.3],
    [15.0, 2.3],
    [15.35, 0],
    [15.45, 0],
    [15.75, 0.7],
    [16.5, 0.7],
    [16.9, 0],
    [19.8, 0],
    [20.2, 2.8],
    [21.7, 2.8],
    [22.1, 0],
    [23.5, 0],
    [23.8, 2.6],
    [25.1, 2.6],
    [25.6, 0],
    [43.4, 0],
    [43.8, 2.5],
    [46.3, 2.5],
    [46.5, 2.7],
    [48.3, 2.7],
    [48.6, 2.2]
  ],
  outR: [
    [13.2, 0],
    [13.6, 2.3],
    [15.0, 2.3],
    [15.35, 0],
    [15.45, 0],
    [15.75, 0.7],
    [16.5, 0.7],
    [16.9, 0],
    [23.5, 0],
    [23.8, 2.6],
    [25.1, 2.6],
    [25.6, 0],
    [46.3, 0],
    [46.5, 2.7],
    [48.3, 2.7],
    [48.6, 0.2]
  ],
  fwdL: [
    [6.2, 0],
    [6.7, 1.5],
    [8.2, 1.5],
    [8.6, 0],
    [16.9, 0],
    [17.3, 0.7],
    [19.0, 0.7],
    [19.4, 0],
    [36.7, 0],
    [36.95, 2.1],
    [37.15, 0.5],
    [37.6, 0],
    [41.5, 0],
    [41.7, 1.2],
    [42.3, 1.2],
    [42.5, 0]
  ],
  fwdR: [
    [16.9, 0],
    [17.3, 0.7],
    [19.0, 0.7],
    [19.4, 0],
    [35.4, 0],
    [35.8, 0.9],
    [36.4, 0.9],
    [36.6, 0],
    [39.0, 0],
    [39.3, 1.0],
    [40.2, 1.0],
    [40.4, 0],
    [41.5, 0],
    [41.7, 1.2],
    [42.3, 1.2],
    [42.5, 0]
  ],
  yaw: [
    [9.0, 0],
    [9.3, -0.55],
    [12.6, -0.55],
    [12.9, 0],
    [26.6, 0],
    [26.9, -0.45],
    [33.4, -0.45],
    [33.7, 0],
    [34.2, 0],
    [34.4, -0.45],
    [35.4, -0.45],
    [35.6, 0]
  ],
  hops: MAI_HOPS
};

function poseFromTracks(tr: CharTracks, t: number, rt: number, isPai: boolean): Pose {
  const x = kf(tr.x, t);
  const z = kf(tr.z, t);
  const xa = kf(tr.x, t - 0.05);
  const za = kf(tr.z, t - 0.05);
  const xb = kf(tr.x, t + 0.05);
  const zb = kf(tr.z, t + 0.05);
  const speed = Math.hypot(xb - xa, zb - za) / 0.1;
  const walk = clamp01(speed / 1.1);

  let outL = kf(tr.outL, t);
  let outR = kf(tr.outR, t);
  let fwdL = kf(tr.fwdL, t);
  let fwdR = kf(tr.fwdR, t);

  // 张开双臂比划“好大的地盘”时轻轻摇摆
  if (win(t, 9.8, 12.3) && isPai) {
    outL += Math.sin(rt * 6) * 0.15;
    outR += Math.sin(rt * 6 + 1) * 0.15;
  }
  if (win(t, 13.6, 15.0) && !isPai) {
    outL += Math.sin(rt * 6) * 0.15;
    outR += Math.sin(rt * 6 + 1) * 0.15;
  }
  // 拿插钉时一下一下伸手
  if (isPai && (win(t, 35.6, 37.0) || win(t, 39.0, 40.3))) {
    fwdR += Math.abs(Math.sin((t - 35.6) * 12)) * 0.7;
  }
  if (!isPai && (win(t, 37.9, 38.9) || win(t, 40.4, 41.2))) {
    fwdL += Math.abs(Math.sin((t - 37.9) * 11)) * 0.7;
  }
  // 拍手
  if (win(t, 41.7, 42.3)) {
    const c = 0.35 + Math.sin(rt * 16) * 0.3;
    outL += c;
    outR += c;
  }
  // 挥手打招呼
  const outerWave = Math.sin(rt * 11) * 0.38;
  if (isPai && (win(t, 44.5, 46.3) || t >= 48.6)) outR += outerWave;
  if (!isPai && (win(t, 43.8, 46.3) || t >= 48.6)) outL += outerWave;
  // 拍手庆祝转圈
  if (win(t, 23.7, 25.0)) {
    const w = Math.sin(rt * 13) * 0.25;
    outL += w;
    outR -= w;
  }

  let pitch = kf(PITCH_KEYS, t);
  if (win(t, 17.0, 19.0)) pitch += Math.sin((t - 17) * 6.5) * 0.14 * Math.sin(((t - 17) / 2) * Math.PI);
  if (win(t, 1.4, 4.4) && walk > 0.2) pitch += Math.sin(rt * 9) * 0.03;

  let hop = hopHeight(t, tr.hops);
  if (t >= 48.6) hop = Math.max(hop, Math.max(0, Math.sin(rt * 3.2 + (isPai ? 0 : 1.6))) * 0.12);

  return {
    x,
    z,
    rotY: kf(tr.rot, t),
    hop,
    walk,
    phase: t * 9.5,
    outL,
    outR,
    fwdL,
    fwdR,
    lean: kf(LEAN_KEYS, t),
    yaw: kf(tr.yaw, t),
    pitch
  };
}

function idlePose(isPai: boolean, rt: number): Pose {
  const cyc = (rt + (isPai ? 0 : 3)) % 6;
  const waveAmt = cyc < 2.6 ? Math.sin(Math.min(1, cyc / 0.4) * Math.PI * 0.5) * (cyc > 2.2 ? (2.6 - cyc) / 0.4 : 1) : 0;
  const outer = waveAmt * (2.3 + Math.sin(rt * 10) * 0.35);
  const hopCyc = (rt + (isPai ? 0.6 : 3.6)) % 6;
  const hop = hopCyc > 2.8 && hopCyc < 3.28 ? Math.sin(((hopCyc - 2.8) / 0.48) * Math.PI) * 0.3 : 0;
  const lookCyc = (rt * 0.5) % 4;
  const yaw = lookCyc > 2.5 && lookCyc < 3.6 ? (isPai ? 0.45 : -0.45) : 0;
  return {
    x: isPai ? -1.35 : 1.35,
    z: 0.8,
    rotY: 0,
    hop,
    walk: 0,
    phase: 0,
    outL: isPai ? 0.15 : outer,
    outR: isPai ? outer : 0.15,
    fwdL: 0,
    fwdR: 0,
    lean: 0,
    yaw,
    pitch: Math.sin(rt * 0.9) * 0.05
  };
}

/* ---------------------------- camera ---------------------------- */
type CamKey = [number, number, number, number, number, number, number];
const CAM: CamKey[] = [
  [0, 0, 8.5, 17, 0, 1.5, -1],
  [3.2, 0, 2.8, 9.0, 0, 1.2, 0],
  [5.5, 0.6, 2.6, 8.0, 0, 1.2, -0.5],
  [8.6, -1.6, 2.2, 6.0, -1.2, 1.3, 0.4],
  [12.6, 1.6, 2.2, 6.0, 1.2, 1.3, 0.4],
  [15.6, 0, 2.6, 7.2, 0, 1.2, 0],
  [19.3, 0, 2.2, 8.6, 0, 1.8, 0],
  [21.5, 0.8, 1.6, 8.4, 0, 3.0, 0],
  [23.4, 0, 2.8, 6.2, 0, 0.9, 0.9],
  [25.8, 0, 3.0, 5.0, 0, 0.85, 0.7],
  [27.0, 0, 3.1, 4.2, 0, 0.8, 0.8],
  [28.5, 0, 2.4, 2.9, 0, 0.8, 0.9],
  [30.5, 0, 3.0, 3.8, 0, 0.8, 0.9],
  [33.5, 0, 3.0, 3.8, 0, 0.8, 0.9],
  [34.2, -0.5, 2.6, 3.2, -0.2, 0.8, 1.0],
  [37.0, 0.5, 2.6, 3.2, 0.2, 0.8, 1.0],
  [39.0, 0, 3.4, 3.0, 0, 0.75, 0.9],
  [42.0, 0, 3.0, 4.0, 0, 0.9, 0.9],
  [43.4, 0, 1.9, 6.4, 0, 1.3, 1.6],
  [48.5, 0, 2.1, 7.2, 0, 1.4, 1.4],
  [50, 0, 2.2, 7.6, 0, 1.4, 1.4]
];

function camAt(t: number, pos: THREE.Vector3, tgt: THREE.Vector3) {
  if (t <= CAM[0][0]) {
    const k = CAM[0];
    pos.set(k[1], k[2], k[3]);
    tgt.set(k[4], k[5], k[6]);
    return;
  }
  for (let i = 1; i < CAM.length; i += 1) {
    const k1 = CAM[i];
    if (t <= k1[0]) {
      const k0 = CAM[i - 1];
      const p = smooth((t - k0[0]) / (k1[0] - k0[0]));
      pos.set(lerp(k0[1], k1[1], p), lerp(k0[2], k1[2], p), lerp(k0[3], k1[3], p));
      tgt.set(lerp(k0[4], k1[4], p), lerp(k0[5], k1[5], p), lerp(k0[6], k1[6], p));
      return;
    }
  }
  const l = CAM[CAM.length - 1];
  pos.set(l[1], l[2], l[3]);
  tgt.set(l[4], l[5], l[6]);
}

/* ---------------------------- scene objects ---------------------------- */
interface Rig {
  root: THREE.Group;
  bounce: THREE.Group;
  upper: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  eyes: THREE.Group[];
  mouth: THREE.Mesh;
  smile: THREE.Mesh;
  tail: THREE.Group | null;
  phaseOff: number;
}

interface OwlRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
  eyes: THREE.Group[];
}

interface Burst {
  t0: number;
  life: number;
  origin: THREE.Vector3;
  vel: Float32Array;
  g: number;
  points: THREE.Points;
  mat: THREE.PointsMaterial;
}

interface PegMove {
  t: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
}

export interface FilmFrame {
  t: number;
  rt: number;
  idle: boolean;
  mouthPai: number;
  mouthMai: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const OWL_KEYS: Key3[] = [
  [19.4, 9, 8, -3],
  [22.0, 0, 3.6, 0.9],
  [23.4, 0, 3.8, 0.9],
  [25.0, -5, 4.35, -4.0]
];
const OWL_ROT: Key[] = [
  [19.4, -1.2],
  [21.6, -0.8],
  [22.2, 0],
  [23.4, 0],
  [23.8, -2.3],
  [24.8, -2.3],
  [25.4, 0.5]
];
const BOARD_POS = new THREE.Vector3(0, 0.75, 0.9);

export class IntroFilm {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 200);
  private grad: THREE.DataTexture;
  private dotTex: THREE.CanvasTexture;
  private matCache = new Map<string, THREE.MeshToonMaterial>();
  private outlineMat = new THREE.MeshBasicMaterial({ color: 0x3a2414, side: THREE.BackSide });

  private pai!: Rig;
  private mai!: Rig;
  private owl!: OwlRig;
  private foliage: Array<{ g: THREE.Object3D; ph: number }> = [];
  private clouds: Array<{ g: THREE.Group; base: number; y: number; z: number; speed: number }> = [];
  private butterflies: Array<{ g: THREE.Group; wl: THREE.Object3D; wr: THREE.Object3D; ph: number; cx: number; cz: number }> = [];
  private pollen!: THREE.Points;
  private pollenBase!: Float32Array;

  private board!: THREE.Group;
  private boardMat!: THREE.MeshToonMaterial;
  private stickMat!: THREE.MeshToonMaterial;
  private dishL!: THREE.Group;
  private dishR!: THREE.Group;
  private dice!: THREE.Mesh;
  private redPegs: Array<{ m: THREE.Object3D; moves: PegMove[] }> = [];
  private yelPegs: Array<{ m: THREE.Object3D; moves: PegMove[] }> = [];
  private fruits: Array<{ g: THREE.Group; t0: number }> = [];
  private bursts: Burst[] = [];

  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private camPos = new THREE.Vector3();
  private camTgt = new THREE.Vector3();
  private qA = new THREE.Quaternion();
  private qB = new THREE.Quaternion();
  private eul = new THREE.Euler();

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const data = new Uint8Array([105, 180, 255]);
    this.grad = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
    this.grad.minFilter = THREE.NearestFilter;
    this.grad.magFilter = THREE.NearestFilter;
    this.grad.needsUpdate = true;

    this.dotTex = this.makeDotTexture();

    this.buildWorld();
    this.pai = this.makeHedgehog(true);
    this.mai = this.makeHedgehog(false);
    this.scene.add(this.pai.root, this.mai.root);
    this.owl = this.makeOwl();
    this.scene.add(this.owl.root);
    this.buildBoard();
    this.buildFruits();
    this.buildBursts();
  }

  resize(w: number, h: number) {
    if (w < 2 || h < 2) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 竖屏/窄屏时适当拉远视角，保证角色完整入镜
    this.camera.fov = w / h < 1.3 ? 55 : 42;
    this.camera.updateProjectionMatrix();
  }

  /* ---------------- materials & helpers ---------------- */
  private toon(color: number): THREE.MeshToonMaterial {
    const key = String(color);
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
      this.matCache.set(key, m);
    }
    return m;
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private outline(m: THREE.Mesh, s = 1.045) {
    const o = new THREE.Mesh(m.geometry, this.outlineMat);
    o.scale.setScalar(s);
    o.castShadow = false;
    o.receiveShadow = false;
    m.add(o);
  }

  private makeDotTexture(): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 64;
    const g = c.getContext("2d")!;
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, "rgba(255,255,255,1)");
    grd.addColorStop(0.35, "rgba(255,255,255,0.85)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /* ---------------- world ---------------- */
  private buildWorld() {
    const s = this.scene;
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 256;
    const g = c.getContext("2d")!;
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, "#58aef0");
    grd.addColorStop(0.55, "#a8dbf6");
    grd.addColorStop(1, "#fff2cf");
    g.fillStyle = grd;
    g.fillRect(0, 0, 4, 256);
    const sky = new THREE.CanvasTexture(c);
    sky.colorSpace = THREE.SRGBColorSpace;
    s.background = sky;
    s.fog = new THREE.Fog(0xdcefe4, 24, 70);

    s.add(new THREE.HemisphereLight(0xfff6e0, 0x5f9e45, 1.15));
    const sun = new THREE.DirectionalLight(0xfff1d0, 2.3);
    sun.position.set(-6, 12, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -11;
    sc.right = 11;
    sc.top = 11;
    sc.bottom = -11;
    sc.near = 1;
    sc.far = 40;
    sun.shadow.bias = -0.0008;
    s.add(sun, sun.target);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(80, 48), this.toon(0x8fd16a));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    s.add(ground);

    // 远山
    const hills: Array<[number, number, number, number]> = [
      [-24, -36, 15, 0x79c058],
      [2, -44, 20, 0x6cb54d],
      [27, -35, 14, 0x84c862],
      [-44, -22, 13, 0x76bd56],
      [44, -24, 13, 0x76bd56]
    ];
    for (const [x, z, r, col] of hills) {
      const h = this.mesh(new THREE.SphereGeometry(r, 24, 16), this.toon(col), s, x, -r * 0.12, z);
      h.scale.y = 0.42;
      h.castShadow = false;
    }

    // 太阳
    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(2.4, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff4b8, fog: false })
    );
    sunDisc.position.set(-17, 17, -40);
    s.add(sunDisc);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.dotTex,
        color: 0xffe08a,
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending
      })
    );
    glow.scale.set(14, 14, 1);
    glow.position.copy(sunDisc.position);
    s.add(glow);

    // 云朵
    const rnd = seeded(7);
    for (let i = 0; i < 6; i += 1) {
      const cg = new THREE.Group();
      const n = 4 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k += 1) {
        const r = 0.9 + rnd() * 0.8;
        const m = this.mesh(new THREE.SphereGeometry(r, 16, 12), this.toon(0xffffff), cg, k * 1.1 - n * 0.55, rnd() * 0.5, rnd() * 0.6);
        m.castShadow = false;
      }
      cg.scale.y = 0.75;
      s.add(cg);
      this.clouds.push({ g: cg, base: i * 7, y: 9 + rnd() * 3, z: -18 - rnd() * 10, speed: 0.25 + rnd() * 0.25 });
    }

    // 果园空地（翻好土的地块）
    this.mesh(new THREE.BoxGeometry(5.2, 0.08, 2.4), this.toon(0x9a6a3e), s, 0, 0.04, -1.7);
    for (let k = 0; k < 4; k += 1) {
      this.mesh(new THREE.BoxGeometry(4.9, 0.04, 0.1), this.toon(0x7a502b), s, 0, 0.09, -2.6 + k * 0.6);
    }

    // 小木栅栏
    for (let x = -3; x <= 3.01; x += 0.75) {
      this.mesh(new THREE.BoxGeometry(0.12, 0.7, 0.12), this.toon(0xd9a066), s, x, 0.35, -3.25);
    }
    this.mesh(new THREE.BoxGeometry(6.2, 0.08, 0.05), this.toon(0xc98e55), s, 0, 0.33, -3.25);
    this.mesh(new THREE.BoxGeometry(6.2, 0.08, 0.05), this.toon(0xc98e55), s, 0, 0.58, -3.25);

    // 果树
    const trees: Array<[number, number, number]> = [
      [-5, -4, 1.05],
      [5.2, -4.6, 1.1],
      [-8, -0.5, 1.2],
      [8.2, -1.2, 1.15],
      [-3.2, -7, 0.95],
      [3.6, -7.6, 1.0],
      [0, -9.5, 1.2],
      [-11, -6, 1.3],
      [11.5, -6.5, 1.3],
      [-14, -2, 1.4],
      [14.5, -2.5, 1.4]
    ];
    trees.forEach(([x, z, sc2], idx) => this.makeTree(x, z, sc2, idx));

    // 树桩桌
    this.mesh(new THREE.CylinderGeometry(0.62, 0.74, 0.7, 20), this.toon(0x9c6b3b), s, 0, 0.35, 0.9);
    this.mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.02, 20), this.toon(0xe3b77d), s, 0, 0.705, 0.9);

    // 草丛 & 小花（实例化渲染，几百棵不卡）
    const r2 = seeded(21);
    const tuftGeo = new THREE.ConeGeometry(0.05, 0.28, 4);
    tuftGeo.translate(0, 0.14, 0);
    const tufts = new THREE.InstancedMesh(tuftGeo, this.toon(0x6dbb4a), 320);
    const flowerC = new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, 8, 6), this.toon(0xffd54f), 70);
    const petals = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 8, 6), this.toon(0xffffff), 350);
    const dummy = new THREE.Object3D();
    const avoid = (x: number, z: number) => Math.abs(x) < 3.3 && z > -3.4 && z < 3.2;
    let ti = 0;
    while (ti < 320) {
      const x = (r2() - 0.5) * 34;
      const z = -14 + r2() * 20;
      if (avoid(x, z)) continue;
      dummy.position.set(x, 0, z);
      dummy.rotation.set((r2() - 0.5) * 0.4, r2() * 6, (r2() - 0.5) * 0.4);
      dummy.scale.setScalar(0.7 + r2() * 0.8);
      dummy.updateMatrix();
      tufts.setMatrixAt(ti, dummy.matrix);
      ti += 1;
    }
    const petalColors = [0xff8fb1, 0xffffff, 0xc39bff, 0xffb35c, 0xff6b6b];
    const col = new THREE.Color();
    let fi = 0;
    while (fi < 70) {
      const x = (r2() - 0.5) * 26;
      const z = -10 + r2() * 15;
      if (avoid(x, z)) continue;
      const y = 0.12;
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.position.set(x, y, z);
      dummy.updateMatrix();
      flowerC.setMatrixAt(fi, dummy.matrix);
      col.setHex(petalColors[Math.floor(r2() * petalColors.length)]);
      for (let p = 0; p < 5; p += 1) {
        const a = (p / 5) * Math.PI * 2;
        dummy.position.set(x + Math.cos(a) * 0.08, y, z + Math.sin(a) * 0.08);
        dummy.scale.set(1, 0.5, 1);
        dummy.updateMatrix();
        petals.setMatrixAt(fi * 5 + p, dummy.matrix);
        petals.setColorAt(fi * 5 + p, col);
      }
      fi += 1;
    }
    tufts.instanceMatrix.needsUpdate = true;
    flowerC.instanceMatrix.needsUpdate = true;
    petals.instanceMatrix.needsUpdate = true;
    if (petals.instanceColor) petals.instanceColor.needsUpdate = true;
    tufts.receiveShadow = true;
    s.add(tufts, flowerC, petals);

    // 蝴蝶
    const bfColors = [0xff9ec7, 0xffe066, 0x9ad8ff];
    for (let i = 0; i < 3; i += 1) {
      const bg = new THREE.Group();
      const wingGeo = new THREE.CircleGeometry(0.13, 12);
      const wm = new THREE.MeshToonMaterial({ color: bfColors[i], gradientMap: this.grad, side: THREE.DoubleSide });
      const wl = new THREE.Group();
      const wr = new THREE.Group();
      const ml = new THREE.Mesh(wingGeo, wm);
      ml.position.x = 0.12;
      ml.rotation.x = -Math.PI / 2;
      wl.add(ml);
      const mr = new THREE.Mesh(wingGeo, wm);
      mr.position.x = -0.12;
      mr.rotation.x = -Math.PI / 2;
      wr.add(mr);
      bg.add(wl, wr);
      this.mesh(new THREE.CapsuleGeometry(0.02, 0.14, 4, 6), this.toon(0x3b2a20), bg).rotation.x = Math.PI / 2;
      s.add(bg);
      this.butterflies.push({ g: bg, wl, wr, ph: i * 2.1, cx: (i - 1) * 3.2, cz: -1.2 + i * 0.6 });
    }

    // 金色花粉 / 萤火微粒
    const n = 150;
    this.pollenBase = new Float32Array(n * 4);
    const pos = new Float32Array(n * 3);
    const r3 = seeded(99);
    for (let i = 0; i < n; i += 1) {
      this.pollenBase[i * 4] = (r3() - 0.5) * 22;
      this.pollenBase[i * 4 + 1] = r3() * 4.5;
      this.pollenBase[i * 4 + 2] = -9 + r3() * 13;
      this.pollenBase[i * 4 + 3] = r3() * 10;
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.pollen = new THREE.Points(
      pg,
      new THREE.PointsMaterial({
        map: this.dotTex,
        color: 0xffe9a0,
        size: 0.12,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    s.add(this.pollen);
  }

  private makeTree(x: number, z: number, sc: number, idx: number) {
    const tg = new THREE.Group();
    tg.position.set(x, 0, z);
    tg.scale.setScalar(sc);
    this.mesh(new THREE.CylinderGeometry(0.2, 0.3, 2.3, 10), this.toon(0x8b5a2b), tg, 0, 1.15, 0);
    const fol = new THREE.Group();
    fol.position.y = 2.6;
    tg.add(fol);
    const leaf = idx % 2 === 0 ? 0x4caf50 : 0x5cbf5a;
    const blobs: Array<[number, number, number, number]> = [
      [0, 0.3, 0, 1.25],
      [-0.8, -0.1, 0.2, 0.9],
      [0.8, -0.05, 0.1, 0.95],
      [0, 0.9, -0.1, 0.85]
    ];
    for (const [bx, by, bz, br] of blobs) this.mesh(new THREE.SphereGeometry(br, 18, 14), this.toon(leaf), fol, bx, by, bz);
    const rnd = seeded(300 + idx);
    for (let k = 0; k < 7; k += 1) {
      const a = rnd() * Math.PI * 2;
      const yy = -0.3 + rnd() * 1.1;
      this.mesh(new THREE.SphereGeometry(0.13, 10, 8), this.toon(0xe53935), fol, Math.cos(a) * 1.15, yy, Math.sin(a) * 1.0 + 0.2);
    }
    this.scene.add(tg);
    this.foliage.push({ g: fol, ph: idx * 1.3 });
  }

  /* ---------------- characters ---------------- */
  private makeHedgehog(isPai: boolean): Rig {
    const spikeCol = isPai ? 0x6b4226 : 0x9b6a3e;
    const faceCol = isPai ? 0xf3d6aa : 0xf7dcb6;
    const bodyCol = isPai ? 0xf0cf9e : 0xf5d8ad;
    const limbCol = isPai ? 0xd9a86c : 0xe0b27a;

    const root = new THREE.Group();
    const bounce = new THREE.Group();
    root.add(bounce);
    root.scale.setScalar(isPai ? 1.05 : 0.97);

    // 腿
    const mkLeg = (sx: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.2, 0.42, 0);
      this.mesh(new THREE.CapsuleGeometry(0.1, 0.16, 4, 10), this.toon(limbCol), pivot, 0, -0.17, 0);
      const foot = this.mesh(new THREE.SphereGeometry(0.12, 14, 10), this.toon(spikeCol), pivot, 0, -0.35, 0.05);
      foot.scale.set(1, 0.55, 1.4);
      bounce.add(pivot);
      return pivot;
    };
    const legL = mkLeg(1);
    const legR = mkLeg(-1);

    const upper = new THREE.Group();
    upper.position.y = 0.42;
    bounce.add(upper);

    const body = this.mesh(new THREE.SphereGeometry(0.48, 24, 18), this.toon(bodyCol), upper, 0, 0.33, 0);
    body.scale.set(1, 1.08, 0.92);
    this.outline(body);

    // 背部尖刺（实例化）
    const spikeGeo = new THREE.ConeGeometry(0.085, 0.3, 6);
    spikeGeo.translate(0, 0.15, 0);
    const spikeMat = this.toon(spikeCol);
    const dummy = new THREE.Object3D();
    const rnd = seeded(isPai ? 11 : 12);
    const fib = (N: number, keep: (d: THREE.Vector3) => boolean) => {
      const out: THREE.Vector3[] = [];
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < N; i += 1) {
        const y = 1 - (i / (N - 1)) * 2;
        const r = Math.sqrt(1 - y * y);
        const th = golden * i;
        const d = new THREE.Vector3(Math.cos(th) * r, y, Math.sin(th) * r);
        if (keep(d)) out.push(d);
      }
      return out;
    };
    const bodyDirs = fib(110, (d) => d.z < -0.12 && d.y > -0.7);
    const bodySpikes = new THREE.InstancedMesh(spikeGeo, spikeMat, bodyDirs.length);
    bodyDirs.forEach((d, i) => {
      dummy.position.set(d.x * 0.44, 0.33 + d.y * 0.48, d.z * 0.4);
      const dir = d.clone().add(new THREE.Vector3(0, 0.25, -0.2)).normalize();
      dummy.quaternion.setFromUnitVectors(UP, dir);
      dummy.scale.set(1, 0.85 + rnd() * 0.4, 1);
      dummy.updateMatrix();
      bodySpikes.setMatrixAt(i, dummy.matrix);
    });
    bodySpikes.castShadow = true;
    upper.add(bodySpikes);

    // 头
    const head = new THREE.Group();
    head.position.set(0, 0.98, 0.02);
    upper.add(head);
    const skull = this.mesh(new THREE.SphereGeometry(0.5, 28, 20), this.toon(faceCol), head);
    this.outline(skull, 1.035);

    const headDirs = fib(120, (d) => d.z < 0.18 && d.y > -0.32);
    const headSpikes = new THREE.InstancedMesh(spikeGeo, spikeMat, headDirs.length);
    headDirs.forEach((d, i) => {
      dummy.position.set(d.x * 0.43, d.y * 0.43, d.z * 0.43);
      const dir = d.clone().add(new THREE.Vector3(0, 0.15, -0.35)).normalize();
      dummy.quaternion.setFromUnitVectors(UP, dir);
      dummy.scale.set(1.05, 0.95 + rnd() * 0.45, 1.05);
      dummy.updateMatrix();
      headSpikes.setMatrixAt(i, dummy.matrix);
    });
    headSpikes.castShadow = true;
    head.add(headSpikes);

    // 五官
    const snout = this.mesh(new THREE.SphereGeometry(0.17, 18, 14), this.toon(faceCol), head, 0, -0.08, 0.42);
    snout.scale.set(1, 0.82, 1.1);
    this.mesh(new THREE.SphereGeometry(0.065, 12, 10), this.toon(0x2b1a12), head, 0, -0.03, 0.6);
    const eyes: THREE.Group[] = [];
    for (const sx of [1, -1]) {
      const eg = new THREE.Group();
      eg.position.set(sx * 0.18, 0.09, 0.39);
      const white = this.mesh(new THREE.SphereGeometry(0.095, 14, 12), this.toon(0xffffff), eg);
      white.scale.set(1, 1.18, 0.6);
      this.mesh(new THREE.SphereGeometry(0.062, 12, 10), new THREE.MeshBasicMaterial({ color: 0x1b120c }), eg, 0, -0.005, 0.045);
      this.mesh(new THREE.SphereGeometry(0.022, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), eg, sx * 0.02, 0.03, 0.09);
      head.add(eg);
      eyes.push(eg);
      const cheek = this.mesh(new THREE.SphereGeometry(0.075, 12, 8), this.toon(isPai ? 0xff9e9e : 0xff8fb8), head, sx * 0.3, -0.13, 0.36);
      cheek.scale.set(1, 0.6, 0.3);
      const ear = this.mesh(new THREE.SphereGeometry(0.1, 12, 10), this.toon(0xe9a98a), head, sx * 0.32, 0.36, 0.04);
      ear.scale.set(1, 1, 0.55);
    }
    const mouth = this.mesh(new THREE.SphereGeometry(0.1, 16, 12), this.toon(0x8a1c2b), head, 0, -0.25, 0.41);
    mouth.scale.set(0.9, 0.1, 0.5);
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.014, 6, 16, Math.PI), new THREE.MeshBasicMaterial({ color: 0x5a2a1a }));
    smile.position.set(0, -0.2, 0.445);
    smile.rotation.z = Math.PI;
    head.add(smile);

    // 手臂
    const mkArm = (sx: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.42, 0.55, 0.05);
      this.mesh(new THREE.CapsuleGeometry(0.085, 0.2, 4, 10), this.toon(limbCol), pivot, 0, -0.17, 0);
      this.mesh(new THREE.SphereGeometry(0.1, 12, 10), this.toon(limbCol), pivot, 0, -0.33, 0);
      upper.add(pivot);
      return pivot;
    };
    const armL = mkArm(1);
    const armR = mkArm(-1);

    // 配饰：派派红围巾 / 麦麦粉蝴蝶结
    let tail: THREE.Group | null = null;
    if (isPai) {
      const scarf = this.mesh(new THREE.TorusGeometry(0.33, 0.085, 10, 24), this.toon(0xe53935), upper, 0, 0.74, 0.02);
      scarf.rotation.x = Math.PI / 2;
      tail = new THREE.Group();
      tail.position.set(0.17, 0.72, 0.3);
      const tm = this.mesh(new THREE.BoxGeometry(0.15, 0.34, 0.05), this.toon(0xd32f2f), tail, 0, -0.17, 0);
      tm.rotation.z = 0.15;
      upper.add(tail);
    } else {
      const bow = new THREE.Group();
      bow.position.set(0.24, 0.4, 0.14);
      bow.rotation.set(-0.2, 0, -0.45);
      for (const sx of [1, -1]) {
        const loop = this.mesh(new THREE.SphereGeometry(0.13, 14, 10), this.toon(0xff5c9a), bow, sx * 0.13, 0, 0);
        loop.scale.set(1.3, 0.85, 0.5);
      }
      this.mesh(new THREE.SphereGeometry(0.065, 10, 8), this.toon(0xe91e63), bow);
      head.add(bow);
      const collar = this.mesh(new THREE.TorusGeometry(0.31, 0.04, 8, 24), this.toon(0xff8fc0), upper, 0, 0.76, 0.02);
      collar.rotation.x = Math.PI / 2;
    }

    return { root, bounce, upper, head, armL, armR, legL, legR, eyes, mouth, smile, tail, phaseOff: isPai ? 0 : 1.7 };
  }

  private makeOwl(): OwlRig {
    const root = new THREE.Group();
    root.scale.setScalar(0.85);
    const body = new THREE.Group();
    root.add(body);
    const torso = this.mesh(new THREE.SphereGeometry(0.5, 22, 16), this.toon(0x8d6748), body, 0, 0.55, 0);
    torso.scale.set(1, 1.15, 0.95);
    this.outline(torso, 1.04);
    const belly = this.mesh(new THREE.SphereGeometry(0.38, 18, 14), this.toon(0xf0dcb8), body, 0, 0.45, 0.22);
    belly.scale.set(1, 1.1, 0.6);
    const head = new THREE.Group();
    head.position.set(0, 0.95, 0);
    body.add(head);
    const hd = this.mesh(new THREE.SphereGeometry(0.4, 20, 16), this.toon(0x8d6748), head);
    this.outline(hd, 1.04);
    const eyes: THREE.Group[] = [];
    for (const sx of [1, -1]) {
      const eg = new THREE.Group();
      eg.position.set(sx * 0.16, 0.05, 0.3);
      this.mesh(new THREE.SphereGeometry(0.15, 14, 12), this.toon(0xfff8e1), eg).scale.set(1, 1, 0.5);
      this.mesh(new THREE.SphereGeometry(0.085, 12, 10), new THREE.MeshBasicMaterial({ color: 0x1b120c }), eg, 0, 0, 0.06);
      this.mesh(new THREE.SphereGeometry(0.028, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), eg, sx * 0.025, 0.035, 0.12);
      head.add(eg);
      eyes.push(eg);
      const tuft = this.mesh(new THREE.ConeGeometry(0.09, 0.26, 6), this.toon(0x6d4c33), head, sx * 0.24, 0.36, 0);
      tuft.rotation.z = -sx * 0.35;
    }
    const beak = this.mesh(new THREE.ConeGeometry(0.06, 0.16, 8), this.toon(0xffa726), head, 0, -0.08, 0.38);
    beak.rotation.x = 2.1;
    const mkWing = (sx: number) => {
      const p = new THREE.Group();
      p.position.set(sx * 0.45, 0.75, 0);
      const w = this.mesh(new THREE.SphereGeometry(0.34, 14, 12), this.toon(0x7a5536), p, sx * 0.08, -0.25, 0);
      w.scale.set(0.35, 1, 0.8);
      body.add(p);
      return p;
    };
    const wingL = mkWing(1);
    const wingR = mkWing(-1);
    for (const sx of [1, -1]) {
      const f = this.mesh(new THREE.SphereGeometry(0.07, 8, 6), this.toon(0xffa726), body, sx * 0.14, 0.04, 0.12);
      f.scale.set(1.2, 0.5, 1.4);
    }
    return { root, body, head, wingL, wingR, eyes };
  }

  /* ---------------- pegboard ---------------- */
  private holePos(side: -1 | 1, idx: number): THREE.Vector3 {
    const col = idx % 5;
    const row = Math.floor(idx / 5);
    return new THREE.Vector3(side * (0.38 + col * 0.15), 0.09, row === 0 ? 0.15 : -0.15);
  }

  private slotPos(side: -1 | 1, k: number): THREE.Vector3 {
    return new THREE.Vector3(side * 0.085, 0.12, 0.42 - k * 0.13);
  }

  private makePeg(color: number): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.07, 4, 10), this.toon(color));
    m.castShadow = true;
    return m;
  }

  private makeDiceTexture(n: number): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fffaf0";
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "#f4b860";
    g.lineWidth = 10;
    g.strokeRect(5, 5, 118, 118);
    g.fillStyle = n === 5 || n === 3 ? "#e53935" : "#3b2a20";
    g.font = "bold 86px Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(n), 64, 70);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildBoard() {
    const b = new THREE.Group();
    this.board = b;
    this.scene.add(b);
    this.boardMat = new THREE.MeshToonMaterial({ color: 0xd9a66b, gradientMap: this.grad, emissive: 0xffd54f, emissiveIntensity: 0 });
    this.stickMat = new THREE.MeshToonMaterial({ color: 0x8d5a2b, gradientMap: this.grad, emissive: 0xffeb3b, emissiveIntensity: 0 });
    const base = this.mesh(new THREE.BoxGeometry(3.0, 0.1, 1.1), this.boardMat, b);
    this.outline(base, 1.012);
    this.mesh(new THREE.BoxGeometry(1.25, 0.004, 0.9), this.toon(0xffcdd2), b, -0.72, 0.052, 0).castShadow = false;
    this.mesh(new THREE.BoxGeometry(1.25, 0.004, 0.9), this.toon(0xfff3c4), b, 0.72, 0.052, 0).castShadow = false;
    this.mesh(new THREE.BoxGeometry(0.07, 0.08, 1.0), this.stickMat, b, 0, 0.09, 0);
    // 红旗起点
    this.mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.2, 6), this.toon(0x5d4037), b, 0, 0.18, 0.5);
    const flagShape = new THREE.Shape();
    flagShape.moveTo(0, 0);
    flagShape.lineTo(0.12, -0.04);
    flagShape.lineTo(0, -0.08);
    flagShape.lineTo(0, 0);
    const flag = new THREE.Mesh(
      new THREE.ShapeGeometry(flagShape),
      new THREE.MeshToonMaterial({ color: 0xe53935, gradientMap: this.grad, side: THREE.DoubleSide })
    );
    flag.position.set(0, 0.28, 0.5);
    b.add(flag);

    const holeGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.012, 12);
    const holeMat = this.toon(0x4e342e);
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < 10; i += 1) {
        const p = this.holePos(side, i);
        const h = new THREE.Mesh(holeGeo, holeMat);
        h.position.set(p.x, 0.053, p.z);
        b.add(h);
      }
    }

    const bowlPts = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(0.15, 0),
      new THREE.Vector2(0.2, 0.05),
      new THREE.Vector2(0.22, 0.1),
      new THREE.Vector2(0.205, 0.1)
    ];
    const bowlGeo = new THREE.LatheGeometry(bowlPts, 22);
    const bowlMat = new THREE.MeshToonMaterial({ color: 0xc28a4e, gradientMap: this.grad, side: THREE.DoubleSide });
    const mkDish = (side: -1 | 1, color: number) => {
      const dg = new THREE.Group();
      dg.position.set(side * 1.28, 0.05, 0);
      this.mesh(bowlGeo, bowlMat, dg);
      const rnd = seeded(side > 0 ? 41 : 42);
      for (let k = 0; k < 7; k += 1) {
        const peg = this.makePeg(color);
        const a = rnd() * Math.PI * 2;
        const r = rnd() * 0.11;
        peg.position.set(Math.cos(a) * r, 0.045, Math.sin(a) * r);
        peg.rotation.set(rnd() * 0.5, rnd() * 3, Math.PI / 2);
        dg.add(peg);
      }
      b.add(dg);
      return dg;
    };
    this.dishL = mkDish(-1, 0xe53935);
    this.dishR = mkDish(1, 0xfbc02d);

    // 数字骰子：+x=3, -x=4, +y=5, -y=2, +z=1, -z=6
    const faces = [3, 4, 5, 2, 1, 6].map(
      (n) => new THREE.MeshToonMaterial({ map: this.makeDiceTexture(n), gradientMap: this.grad })
    );
    this.dice = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), faces);
    this.dice.castShadow = true;
    b.add(this.dice);

    const dishPick = (side: -1 | 1, k: number) => new THREE.Vector3(side * 1.28 + (k - 2) * 0.05, 0.12, (k % 2) * 0.05 - 0.02);
    for (let i = 0; i < 5; i += 1) {
      const m = this.makePeg(0xe53935);
      b.add(m);
      const d = dishPick(-1, i);
      const s = this.slotPos(-1, i);
      const h = this.holePos(-1, i);
      this.redPegs.push({
        m,
        moves: [
          { t: RED_TO_STICK(i), from: d, to: s },
          { t: RED_TO_HOLE(i), from: s, to: h }
        ]
      });
    }
    for (let j = 0; j < 3; j += 1) {
      const m = this.makePeg(0xfbc02d);
      b.add(m);
      const d = dishPick(1, j);
      const s = this.slotPos(1, j);
      this.yelPegs.push({
        m,
        moves: [
          { t: YEL_TO_STICK(j), from: d, to: s },
          { t: YEL_TO_DISH(j), from: s, to: d.clone() }
        ]
      });
    }
  }

  private buildFruits() {
    for (let i = 0; i < 12; i += 1) {
      const red = i < 6;
      const k = i % 6;
      const g = new THREE.Group();
      const x = (red ? -1 : 1) * (0.55 + (k % 3) * 0.75);
      const z = -2.2 + Math.floor(k / 3) * 0.85;
      g.position.set(x, 0.24, z);
      const fruit = this.mesh(new THREE.SphereGeometry(0.17, 16, 12), this.toon(red ? 0xe53935 : 0xffc107), g);
      this.outline(fruit, 1.05);
      const leaf = this.mesh(new THREE.ConeGeometry(0.05, 0.14, 6), this.toon(0x43a047), g, 0.04, 0.2, 0);
      leaf.rotation.z = -0.6;
      this.scene.add(g);
      this.fruits.push({ g, t0: red ? FRUIT_RED(k) : FRUIT_YEL(k) });
    }
  }

  private makeBurst(t0: number, origin: THREE.Vector3, n: number, colors: number[], speed: number, g: number, life: number, size: number, upBias = 0.4) {
    const rnd = seeded(Math.floor(t0 * 100));
    const vel = new Float32Array(n * 3);
    const pos = new Float32Array(n * 3);
    const cols = new Float32Array(n * 3);
    const c = new THREE.Color();
    for (let i = 0; i < n; i += 1) {
      const th = rnd() * Math.PI * 2;
      const u = rnd() * 2 - 1 + upBias;
      const r = Math.sqrt(Math.max(0, 1 - Math.min(1, u * u)));
      const sp = speed * (0.45 + rnd() * 0.55);
      vel[i * 3] = Math.cos(th) * r * sp;
      vel[i * 3 + 1] = Math.min(1, u) * sp;
      vel[i * 3 + 2] = Math.sin(th) * r * sp;
      c.setHex(colors[i % colors.length]);
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    const mat = new THREE.PointsMaterial({
      map: this.dotTex,
      size,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.visible = false;
    this.scene.add(points);
    this.bursts.push({ t0, life, origin, vel, g, points, mat });
  }

  private buildBursts() {
    const gold = [0xfff176, 0xffd54f, 0xffffff, 0xffb74d];
    this.makeBurst(10.0, new THREE.Vector3(-1.3, 0.6, -1.8), 40, [0xff5252, 0xffd54f, 0xffffff], 1.8, -1.5, 1.2, 0.14);
    this.makeBurst(13.3, new THREE.Vector3(1.3, 0.6, -1.8), 40, [0xffd54f, 0xfff176, 0xffffff], 1.8, -1.5, 1.2, 0.14);
    this.makeBurst(22.0, new THREE.Vector3(0, 2.9, 0.9), 50, gold, 1.4, -0.6, 1.6, 0.13, 0);
    this.makeBurst(23.4, new THREE.Vector3(0, 0.85, 0.9), 90, gold, 2.6, -2.6, 1.5, 0.15);
    this.makeBurst(40.0, new THREE.Vector3(-0.68, 0.9, 0.9), 40, [0xff5252, 0xffd54f, 0xffffff], 1.6, -2.0, 1.0, 0.12);
    this.makeBurst(47.0, new THREE.Vector3(0, 3.0, 2.0), 160, [0xff5252, 0xffd54f, 0x4fc3f7, 0x81c784, 0xf48fb1, 0xffffff], 4.0, -3.2, 3.0, 0.2);
    this.makeBurst(47.6, new THREE.Vector3(-1.6, 2.4, 1.8), 70, gold, 2.6, -2.0, 2.0, 0.15);
    this.makeBurst(47.9, new THREE.Vector3(1.6, 2.4, 1.8), 70, gold, 2.6, -2.0, 2.0, 0.15);
  }

  /* ---------------- per-frame ---------------- */
  private applyRig(r: Rig, p: Pose, rt: number, mouthOpen: number) {
    r.root.position.set(p.x, 0, p.z);
    r.root.rotation.y = p.rotY;
    const bob = Math.abs(Math.sin(p.phase)) * 0.06 * p.walk;
    r.bounce.position.y = p.hop + bob;
    const breath = Math.sin(rt * 2.4 + r.phaseOff) * 0.015;
    const st = p.hop * 0.3;
    r.bounce.scale.set(1 - st * 0.3 - breath * 0.5, 1 + st + breath, 1 - st * 0.3 - breath * 0.5);
    r.upper.rotation.x = p.lean;
    const sw = Math.sin(p.phase) * p.walk;
    r.legL.rotation.x = sw * 0.75;
    r.legR.rotation.x = -sw * 0.75;
    if (p.hop > 0.02) {
      r.legL.rotation.x = -0.35;
      r.legR.rotation.x = 0.25;
    }
    r.armL.rotation.set(-p.fwdL + sw * 0.55, 0, p.outL + 0.08);
    r.armR.rotation.set(-p.fwdR - sw * 0.55, 0, -p.outR - 0.08);
    r.head.rotation.set(p.pitch, p.yaw, Math.sin(rt * 1.3 + r.phaseOff) * 0.05);

    const cyc = (rt + r.phaseOff * 1.9) % 3.6;
    const blink = cyc < 0.13 ? 0.12 : 1;
    for (const e of r.eyes) e.scale.y = blink;

    let m = mouthOpen;
    if (p.hop > 0.05) m = Math.max(m, 0.55);
    r.mouth.visible = m > 0.05;
    r.mouth.scale.set(0.85 + m * 0.25, 0.08 + m * 0.9, 0.5);
    r.smile.visible = m < 0.3;
    if (r.tail) r.tail.rotation.x = 0.25 + Math.sin(rt * 7 + r.phaseOff) * 0.12 + p.walk * 0.6 + p.hop * 0.8;
  }

  private pegAt(moves: PegMove[], t: number, out: THREE.Vector3): THREE.Vector3 {
    out.copy(moves[0].from);
    for (const mv of moves) {
      if (t < mv.t) return out;
      const p = (t - mv.t) / PEG_HOP_DUR;
      if (p < 1) {
        const e = smooth(p);
        out.lerpVectors(mv.from, mv.to, e);
        out.y += Math.sin(Math.PI * p) * 0.24;
        return out;
      }
      out.copy(mv.to);
    }
    return out;
  }

  render(f: FilmFrame) {
    const { rt, idle } = f;
    const t = idle ? 0 : f.t;

    // 环境动效
    for (const fo of this.foliage) {
      fo.g.rotation.z = Math.sin(rt * 0.8 + fo.ph) * 0.035;
      fo.g.rotation.x = Math.cos(rt * 0.6 + fo.ph) * 0.02;
    }
    for (const c of this.clouds) {
      const x = ((c.base + rt * c.speed) % 48) - 24;
      c.g.position.set(x, c.y, c.z);
    }
    for (const b of this.butterflies) {
      const a = rt * 0.45 + b.ph;
      b.g.position.set(b.cx + Math.sin(a) * 3.2, 1.0 + Math.sin(rt * 1.6 + b.ph) * 0.45, b.cz - 1.5 + Math.cos(a * 0.8) * 1.6);
      b.g.rotation.y = Math.atan2(Math.cos(a) * 3.2, -Math.sin(a * 0.8) * 1.3);
      const fl = Math.sin(rt * 20 + b.ph) * 0.9;
      b.wl.rotation.z = fl;
      b.wr.rotation.z = -fl;
    }
    const pp = this.pollen.geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = pp.array as Float32Array;
    const n = arr.length / 3;
    for (let i = 0; i < n; i += 1) {
      const bx = this.pollenBase[i * 4];
      const by = this.pollenBase[i * 4 + 1];
      const bz = this.pollenBase[i * 4 + 2];
      const ph = this.pollenBase[i * 4 + 3];
      arr[i * 3] = bx + Math.sin(rt * 0.35 + ph) * 0.8;
      arr[i * 3 + 1] = 0.3 + ((by + rt * 0.18 + ph) % 4.6);
      arr[i * 3 + 2] = bz + Math.cos(rt * 0.3 + ph) * 0.5;
    }
    pp.needsUpdate = true;

    // 角色
    const pPai = idle ? idlePose(true, rt) : poseFromTracks(PAI, t, rt, true);
    const pMai = idle ? idlePose(false, rt) : poseFromTracks(MAI, t, rt, false);
    this.applyRig(this.pai, pPai, rt, f.mouthPai);
    this.applyRig(this.mai, pMai, rt, f.mouthMai);

    // 猫头鹰
    const owl = this.owl;
    const perched = idle || t >= 25.0;
    if (perched) {
      owl.root.visible = true;
      owl.root.position.set(-5, 4.35, -4.0);
      owl.root.rotation.y = 0.5;
      owl.body.rotation.x = 0;
      const cheer = !idle && win(t, 46.2, 47.8);
      const flap = cheer ? 0.3 + (Math.sin(rt * 16) * 0.5 + 0.5) * 1.1 : 0.08 + Math.sin(rt * 1.5) * 0.04;
      owl.wingL.rotation.z = flap;
      owl.wingR.rotation.z = -flap;
      owl.head.rotation.z = Math.sin(rt * 1.4) * 0.18;
      owl.head.rotation.y = Math.sin(rt * 0.5) * 0.4;
      owl.root.position.y += cheer ? Math.abs(Math.sin(rt * 8)) * 0.12 : 0;
    } else if (t >= 19.4) {
      owl.root.visible = true;
      kf3(OWL_KEYS, t, owl.root.position);
      owl.root.position.y += Math.sin(rt * 4) * 0.08;
      owl.root.rotation.y = kf(OWL_ROT, t);
      owl.body.rotation.x = win(t, 22.0, 23.4) ? 0.05 : 0.3;
      const flap = 0.2 + (Math.sin(rt * 15) * 0.5 + 0.5) * 1.35;
      owl.wingL.rotation.z = flap;
      owl.wingR.rotation.z = -flap;
      owl.head.rotation.set(0, 0, 0);
    } else {
      owl.root.visible = false;
    }
    const oBlink = (rt % 4.2) < 0.15 ? 0.15 : 1;
    for (const e of owl.eyes) e.scale.y = oBlink;

    // 魔法游戏板
    const b = this.board;
    if (idle || t < 19.4) {
      b.visible = false;
    } else {
      b.visible = true;
      if (t < 22.0) {
        b.position.copy(owl.root.position).add(this.tmpV.set(0, -0.5, 0));
        b.rotation.set(0, owl.root.rotation.y, 0);
        b.scale.setScalar(0.42);
      } else if (t < 23.4) {
        const p = prog(t, 22.0, 23.4);
        kf3(OWL_KEYS, 22.0, this.tmpV2).add(this.tmpV.set(0, -0.5, 0));
        b.position.lerpVectors(this.tmpV2, BOARD_POS, p);
        b.rotation.set(0, p * Math.PI * 2, 0);
        b.scale.setScalar(lerp(0.42, 1, p));
      } else {
        b.position.copy(BOARD_POS);
        b.rotation.set(0, 0, 0);
        b.scale.setScalar(1);
      }
      this.boardMat.emissiveIntensity = win(t, 21.6, 24.6) ? (0.35 + Math.sin(rt * 9) * 0.2) * (1 - prog(t, 23.8, 24.6)) : 0;
      this.stickMat.emissiveIntensity = win(t, 27.1, 29.3) ? 0.35 + Math.sin(rt * 10) * 0.3 : 0;
      const dishPulse = win(t, 29.6, 31.0) ? 1 + Math.abs(Math.sin((t - 29.6) * 7)) * 0.18 : 1;
      this.dishL.scale.setScalar(dishPulse);
      this.dishR.scale.setScalar(dishPulse);

      // 骰子
      const D0 = this.tmpV.set(0.26, 0.13, 0.44);
      const dice = this.dice;
      if (t < 34.3) {
        dice.position.copy(D0);
        dice.quaternion.identity();
        if (win(t, 31.6, 32.8)) {
          const hp = (t - 31.6) / 1.2;
          dice.position.y += Math.abs(Math.sin(hp * Math.PI * 3)) * 0.14;
          dice.rotation.y = hp * Math.PI * 2;
        }
      } else {
        const throwAt = (t0: number, from: THREE.Vector3, to: THREE.Vector3, target: THREE.Quaternion) => {
          const p = clamp01((t - t0) / 0.9);
          dice.position.lerpVectors(from, to, smooth(p));
          dice.position.y += Math.sin(Math.PI * Math.min(1, p / 0.8)) * 0.5 * (p < 0.8 ? 1 : 0);
          if (p >= 0.8) dice.position.y += Math.sin(((p - 0.8) / 0.2) * Math.PI) * 0.06;
          this.eul.set(p * 13, p * 9, p * 7);
          this.qA.setFromEuler(this.eul);
          const settle = clamp01((p - 0.7) / 0.3);
          dice.quaternion.copy(this.qA).slerp(target, smooth(settle));
        };
        const D1 = new THREE.Vector3(-0.24, 0.13, 0.42);
        const D2 = new THREE.Vector3(0.24, 0.13, 0.42);
        const q5 = this.qB.identity();
        if (t < 37.0) {
          throwAt(34.3, D0.clone(), D1, q5);
        } else {
          const q3 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
          throwAt(37.0, D1, D2, q3);
        }
      }

      for (const rp of this.redPegs) this.pegAt(rp.moves, t, rp.m.position);
      for (const yp of this.yelPegs) this.pegAt(yp.moves, t, yp.m.position);
    }

    // 想象中的红果果 / 黄果果
    for (const fr of this.fruits) {
      if (idle || t < fr.t0 || t > 17.2) {
        fr.g.visible = false;
        continue;
      }
      fr.g.visible = true;
      const s = easeOutBack(clamp01((t - fr.t0) / 0.4)) * (1 - prog(t, 16.2, 17.1));
      fr.g.scale.setScalar(Math.max(0.001, s));
      fr.g.position.y = 0.24 + Math.sin(rt * 3 + fr.t0) * 0.04;
      fr.g.rotation.y = rt * 0.8 + fr.t0;
    }

    // 粒子爆发
    for (const bu of this.bursts) {
      const dt = t - bu.t0;
      if (idle || dt < 0 || dt > bu.life) {
        bu.points.visible = false;
        continue;
      }
      bu.points.visible = true;
      const attr = bu.points.geometry.getAttribute("position") as THREE.BufferAttribute;
      const pa = attr.array as Float32Array;
      const cnt = pa.length / 3;
      for (let i = 0; i < cnt; i += 1) {
        pa[i * 3] = bu.origin.x + bu.vel[i * 3] * dt;
        pa[i * 3 + 1] = Math.max(0.05, bu.origin.y + bu.vel[i * 3 + 1] * dt + 0.5 * bu.g * dt * dt);
        pa[i * 3 + 2] = bu.origin.z + bu.vel[i * 3 + 2] * dt;
      }
      attr.needsUpdate = true;
      bu.mat.opacity = 1 - Math.pow(dt / bu.life, 2);
    }

    // 镜头
    if (idle) {
      const a = Math.sin(rt * 0.12) * 0.32;
      this.camPos.set(Math.sin(a) * 8.6, 2.7 + Math.sin(rt * 0.3) * 0.15, Math.cos(a) * 8.6);
      this.camTgt.set(0, 1.25, 0);
    } else {
      camAt(t, this.camPos, this.camTgt);
      this.camPos.x += Math.sin(rt * 0.5) * 0.05;
      this.camPos.y += Math.sin(rt * 0.7) * 0.03;
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTgt);

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    this.scene.traverse((o) => {
      const anyO = o as THREE.Mesh;
      if (anyO.geometry) geos.add(anyO.geometry);
      const m = anyO.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(m)) m.forEach((x) => mats.add(x));
      else if (m) mats.add(m);
    });
    mats.forEach((m) => {
      const mm = m as THREE.MeshToonMaterial;
      if (mm.map) texs.add(mm.map);
      m.dispose();
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((tx) => tx.dispose());
    this.grad.dispose();
    this.dotTex.dispose();
    if (this.scene.background instanceof THREE.Texture) this.scene.background.dispose();
    this.renderer.dispose();
  }
}
