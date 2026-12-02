import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { GridEvent, PegColor, PegZone, RollerKind, SideIndex } from "@smart-classroom/territory-core";

export interface TactileBoard3DProps {
  roller: RollerKind;
  pegsPerSide: number;
  colors: [PegColor, PegColor];
  dishCount: [number, number];
  stickSlots: [boolean[], boolean[]];
  holes: [boolean[], boolean[]];
  rollerValue: number | null;
  rollSeq: number;
  /** 显示木棍两侧的一一对应辅助光线 */
  showStickBeams?: boolean;
  /** 交流环节：将散插的地盘插钉整齐左对齐，并显示地盘逐列对比光束 */
  alignTerritoryCompare?: boolean;
  /** 是否允许手指触摸掷骰与拖动插钉（学生对局 & 教师示范为 true；纯回放可设 false） */
  interactive?: boolean;
  /** 回放模式下最新一步事件，用于驱动插钉在盘子/木棍/孔位之间真实抛物线飞行 */
  replayEvent?: GridEvent | null;
  replayStepKey?: number;
  onRoll?: (bySide: SideIndex | null) => void;
  onMovePeg?: (side: SideIndex, from: PegZone, to: PegZone) => void;
  onPickupSfx?: () => void;
  onTapStickHint?: () => void;
}

const RED_HEX = 0xe53935;
const RED_TINT = 0xffdad6;
const YELLOW_HEX = 0xf59f00;
const YELLOW_TINT = 0xfff0bf;
const WHEEL_COLORS = ["#ff6b6b", "#ffa94d", "#ffd43b", "#69db7c", "#4dabf7", "#9775fa", "#f783ac"];

const DISH_POS: [[number, number], [number, number]] = [
  [-5.95, 0.55],
  [5.95, 0.55]
];
const ROLLER_POS: [number, number] = [0, -3.55];
const STICK_Z = 0.55;
const STICK_ROW_Z: [number, number] = [1.08, 0.02]; // side 0 (下排), side 1 (上排)
const STICK_SLOT_X = Array.from({ length: 7 }, (_, i) => -2.85 + i * 0.95);

function computeHoleCoords(side: SideIndex, index: number, pegsPerSide: number): [number, number] {
  const col = index % 10;
  const row = Math.floor(index / 10);
  const x = -3.42 + col * 0.76;
  if (pegsPerSide <= 10) {
    return [x, side === 0 ? 2.32 : -1.22];
  }
  if (side === 0) {
    return [x, row === 0 ? 2.0 : 2.64];
  }
  return [x, row === 0 ? -0.9 : -1.54];
}

/** 20 颗插钉在侧边木盘内的自然环形坐标偏移 */
const DISH_OFFSETS: Array<[number, number]> = (() => {
  const pts: Array<[number, number]> = [[0, 0]];
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2 + 0.2;
    pts.push([Math.cos(a) * 0.52, Math.sin(a) * 0.52]);
  }
  for (let i = 0; i < 13; i += 1) {
    const a = (i / 13) * Math.PI * 2 + 0.08;
    pts.push([Math.cos(a) * 1.02, Math.sin(a) * 1.02]);
  }
  return pts;
})();

function zoneWorldXZ(
  side: SideIndex,
  zone: { zone: "dish" } | { zone: "stick"; index: number } | { zone: "hole"; index: number },
  pegsPerSide: number,
  dishIdx = 0
): [number, number, number] {
  if (zone.zone === "dish") {
    const [dx, dz] = DISH_POS[side];
    const [ox, oz] = DISH_OFFSETS[Math.max(0, Math.min(19, dishIdx))] ?? [0, 0];
    return [dx + ox, 0.24, dz + oz];
  }
  if (zone.zone === "stick") {
    const idx = Math.max(0, Math.min(6, zone.index));
    return [STICK_SLOT_X[idx], 0.44, STICK_ROW_Z[side]];
  }
  const [hx, hz] = computeHoleCoords(side, Math.max(0, zone.index), pegsPerSide);
  return [hx, 0.46, hz];
}

/** 生成 3D 阿拉伯数字骰子贴图（1–6 大号清晰数字，符合教材“数字骰子1-6”） */
function makeNumeralDiceTexture(num: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fffdf5";
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = "#d99b43";
  ctx.lineWidth = 16;
  ctx.strokeRect(10, 10, 236, 236);

  ctx.fillStyle = num === 1 || num === 4 ? "#dc2626" : "#1e293b";
  ctx.font = "900 156px 'Microsoft YaHei', 'PingFang SC', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(num), 128, 132);

  // 给数字 6 加底线区分方向
  if (num === 6) {
    ctx.fillRect(82, 204, 92, 12);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWheelTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  const cx = 256;
  const cy = 256;
  const r = 244;
  const count = 7;
  const step = (Math.PI * 2) / count;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < count; i += 1) {
    const start = -Math.PI / 2 + i * step;
    const end = start + step;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, start, end);
    ctx.closePath();
    ctx.fillStyle = WHEEL_COLORS[i];
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();

    const mid = (start + end) / 2;
    const tx = cx + Math.cos(mid) * 164;
    const ty = cy + Math.sin(mid) * 164;
    ctx.save();
    ctx.translate(tx, ty);
    // 文字顶部朝向圆心：当扇区停在底部红指针正上方时，中奖数字 100% 正立易认
    ctx.rotate(mid - Math.PI / 2);
    ctx.font = "900 76px 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#ffffff";
    ctx.strokeText(String(i + 1), 0, 0);
    ctx.fillStyle = "#1e293b";
    ctx.fillText(String(i + 1), 0, 0);
    // 给数字 6 加白色描边底线，旋转过程中也不与 9 混淆
    if (i + 1 === 6) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-26, 36, 52, 10);
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(-23, 38, 46, 6);
    }
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, 44, 0, Math.PI * 2);
  ctx.fillStyle = "#fffdf5";
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#d99b43";
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 计算 1–7 转盘让数字 val（1..7）扇区正中心精准对准底部红色指针（+Z，θ = 0）时的 rotation.y：
 * Three.js CylinderGeometry 顶面 UV 满足 θ = -φ，Canvas 扇区中心 φ_i = -π/2 + (i + 0.5) * step，
 * 故初始局部角 θ_i = π/2 - (i + 0.5) * step；施加 rotation.y = α 后 θ_world = θ_i + α = 0
 * => α = (i + 0.5) * step - π/2 (mod 2π)。
 */
function spinnerAngleForValue(val: number): number {
  const idx = Math.max(0, Math.min(6, Math.round(val) - 1));
  const sector = (Math.PI * 2) / 7;
  return (((idx + 0.5) * sector - Math.PI / 2) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
}

const DICE_FACE_ROT: Record<number, [number, number, number]> = {
  1: [0, 0, 0],
  6: [Math.PI, 0, 0],
  2: [0, 0, Math.PI / 2],
  5: [0, 0, -Math.PI / 2],
  3: [-Math.PI / 2, 0, 0],
  4: [Math.PI / 2, 0, 0]
};

interface SharedPegGeos {
  stem: THREE.CylinderGeometry;
  cap: THREE.SphereGeometry;
  shadow: THREE.CircleGeometry;
}

function createPegVisual(geos: SharedPegGeos, hex: number): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: hex, emissive: 0x000000 });
  const stem = new THREE.Mesh(geos.stem, mat);
  stem.position.y = 0.13;
  const cap = new THREE.Mesh(geos.cap, mat);
  cap.scale.set(1, 0.68, 1);
  cap.position.y = 0.32;
  const sh = new THREE.Mesh(
    geos.shadow,
    new THREE.MeshBasicMaterial({ color: 0x1d140b, transparent: true, opacity: 0.22, depthWrite: false })
  );
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.015;
  g.add(sh, stem, cap);
  g.userData.mat = mat;
  g.userData.shadow = sh;
  return g;
}

function buildCuteHedgehog(isPaipai: boolean): THREE.Group {
  const g = new THREE.Group();
  const spineMat = new THREE.MeshLambertMaterial({ color: isPaipai ? 0x6d4c3d : 0x8a583b });
  const faceMat = new THREE.MeshLambertMaterial({ color: 0xf9e2c7 });
  const darkMat = new THREE.MeshBasicMaterial({ color: 0x241914 });

  const sh = new THREE.Mesh(
    new THREE.CircleGeometry(0.68, 18),
    new THREE.MeshBasicMaterial({ color: 0x1e2b14, transparent: true, opacity: 0.22, depthWrite: false })
  );
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.02;
  g.add(sh);

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.58, 14, 12), spineMat);
  body.scale.set(1.05, 0.9, 1.12);
  body.position.set(0, 0.52, -0.06);
  g.add(body);

  const coneGeo = new THREE.ConeGeometry(0.14, 0.3, 5);
  for (const [x, y, z, rx, rz] of [
    [0, 1.06, -0.1, -0.2, 0],
    [-0.32, 0.96, -0.18, -0.3, 0.45],
    [0.32, 0.96, -0.18, -0.3, -0.45],
    [-0.46, 0.72, -0.2, -0.2, 0.82],
    [0.46, 0.72, -0.2, -0.2, -0.82]
  ]) {
    const c = new THREE.Mesh(coneGeo, spineMat);
    c.position.set(x, y, z);
    c.rotation.set(rx, 0, rz);
    g.add(c);
  }

  const face = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 12), faceMat);
  face.scale.set(1, 0.88, 0.95);
  face.position.set(0, 0.48, 0.32);
  g.add(face);

  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), darkMat);
    eye.position.set(sx * 0.17, 0.56, 0.68);
    g.add(eye);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), darkMat);
  nose.position.set(0, 0.45, 0.76);
  g.add(nose);

  if (isPaipai) {
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.36, 0.08, 8, 16),
      new THREE.MeshLambertMaterial({ color: 0xef4444 })
    );
    scarf.rotation.x = Math.PI / 2;
    scarf.position.set(0, 0.21, 0.12);
    g.add(scarf);
  } else {
    const bowMat = new THREE.MeshLambertMaterial({ color: 0xf472b6 });
    const bow = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), bowMat);
    bow.scale.set(1.7, 0.75, 0.6);
    bow.position.set(0.24, 0.92, 0.28);
    g.add(bow);
  }
  return g;
}

interface ActiveDrag {
  pointerId: number;
  side: SideIndex;
  from: { zone: "dish" } | { zone: "stick"; index: number } | { zone: "hole"; index: number };
  startX: number;
  startZ: number;
  curX: number;
  curZ: number;
  maxDist: number;
  hoverTarget: PegZone | null;
}

interface FlightAnim {
  side: SideIndex;
  color: PegColor;
  fromPos: [number, number, number];
  toPos: [number, number, number];
  hideDest: { zone: "dish" } | { zone: "stick"; index: number } | { zone: "hole"; index: number };
  startAt: number;
  durMs: number;
}

export function TactileBoard3D(props: TactileBoard3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const animRef = useRef({
    lastRollSeq: props.rollSeq,
    lastReplayKey: props.replayStepKey ?? -1,
    diceStart: -1,
    diceTarget: props.rollerValue ?? 1,
    wheelAngle: spinnerAngleForValue(props.rollerValue ?? 1),
    wheelStartAngle: spinnerAngleForValue(props.rollerValue ?? 1),
    wheelTargetAngle: spinnerAngleForValue(props.rollerValue ?? 1),
    wheelStart: -1,
    drags: new Map<number, ActiveDrag>(),
    flights: [] as FlightAnim[],
    holeCurXZ: [
      Array.from({ length: 20 }, () => [0, 0] as [number, number]),
      Array.from({ length: 20 }, () => [0, 0] as [number, number])
    ],
    holeInit: false
  });

  // 当倒计时收屏或切换为只读模式时，立即释放半空中的拖拽状态，避免悬浮插钉定格
  useEffect(() => {
    if (props.interactive === false) {
      animRef.current.drags.clear();
    }
  }, [props.interactive]);

  // 触发 3D 骰子翻滚 / 1-7 转盘旋转动画
  useEffect(() => {
    if (props.rollSeq !== animRef.current.lastRollSeq && props.rollerValue != null) {
      animRef.current.lastRollSeq = props.rollSeq;
      const now = performance.now();
      if (props.roller === "dice") {
        animRef.current.diceStart = now;
        animRef.current.diceTarget = props.rollerValue;
      } else {
        const targetMod = spinnerAngleForValue(props.rollerValue);
        const curMod = ((animRef.current.wheelAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        let delta = targetMod - curMod;
        if (delta < 0) delta += Math.PI * 2;
        animRef.current.wheelStartAngle = animRef.current.wheelAngle;
        animRef.current.wheelTargetAngle = animRef.current.wheelAngle + Math.PI * 6 + delta;
        animRef.current.wheelStart = now;
      }
    }
  }, [props.rollSeq, props.rollerValue, props.roller]);

  // 回放模式下：每当步进到一个 move / roll 事件，自动生成 3D 飞行动画
  useEffect(() => {
    const key = props.replayStepKey ?? -1;
    if (key === animRef.current.lastReplayKey) return;
    animRef.current.lastReplayKey = key;
    const ev = props.replayEvent;
    if (!ev) return;
    const now = performance.now();
    if (ev.kind === "roll") {
      if (props.roller === "dice") {
        animRef.current.diceStart = now;
        animRef.current.diceTarget = ev.value;
      } else {
        const targetMod = spinnerAngleForValue(ev.value);
        const curMod = ((animRef.current.wheelAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        let delta = targetMod - curMod;
        if (delta < 0) delta += Math.PI * 2;
        animRef.current.wheelStartAngle = animRef.current.wheelAngle;
        animRef.current.wheelTargetAngle = animRef.current.wheelAngle + Math.PI * 4 + delta;
        animRef.current.wheelStart = now;
      }
    } else if (ev.kind === "move") {
      const s = ev.side;
      const fromPos = zoneWorldXZ(s, ev.from, props.pegsPerSide, props.dishCount[s]);
      const toPos = zoneWorldXZ(s, ev.to, props.pegsPerSide, Math.max(0, props.dishCount[s] - 1));
      animRef.current.flights.push({
        side: s,
        color: props.colors[s],
        fromPos,
        toPos,
        hideDest: ev.to,
        startAt: now,
        durMs: 360
      });
    }
  }, [props.replayStepKey, props.replayEvent, props.pegsPerSide, props.dishCount, props.colors, props.roller]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdcf2d4);

    const camera = new THREE.PerspectiveCamera(37, 1.6, 0.1, 80);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    // 严格限制高分屏像素比在 1.5 以内，确保 4K 集显一体机与安卓平板稳跑 60fps
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    const updateCameraFit = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      const aspect = w / h;
      camera.aspect = aspect;
      // 窄屏自适应拉远镜头，确保左右两个木盘与顶部骰子碟永远完整同屏！
      const zoomScale = aspect < 1.56 ? 1.56 / Math.max(0.85, aspect) : 1.0;
      camera.position.set(0, 12.6 * zoomScale, 6.4 * zoomScale);
      camera.lookAt(0, 0.25, 0.05);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    updateCameraFit();

    // 轻快柔和日光（无实时阴影贴图开销）
    scene.add(new THREE.HemisphereLight(0xfffdf2, 0x73b35a, 1.15));
    const sun = new THREE.DirectionalLight(0xfff4d4, 0.85);
    sun.position.set(5, 14, 7);
    scene.add(sun);

    // 草地桌面背景
    const tableGround = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 24),
      new THREE.MeshLambertMaterial({ color: 0x87cf6e })
    );
    tableGround.rotation.x = -Math.PI / 2;
    tableGround.position.y = -0.02;
    scene.add(tableGround);

    // === 中央 3D 多用插板 + 底卡5 ===
    const boardGroup = new THREE.Group();
    scene.add(boardGroup);

    const boardShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(8.9, 5.75),
      new THREE.MeshBasicMaterial({ color: 0x26471c, transparent: true, opacity: 0.22 })
    );
    boardShadow.rotation.x = -Math.PI / 2;
    boardShadow.position.set(0.08, 0.01, 0.65);
    boardGroup.add(boardShadow);

    const woodRim = new THREE.Mesh(
      new THREE.BoxGeometry(8.5, 0.34, 5.45),
      new THREE.MeshLambertMaterial({ color: 0xc98a4b })
    );
    woodRim.position.set(0, 0.17, 0.55);
    boardGroup.add(woodRim);

    const innerCard = new THREE.Mesh(
      new THREE.BoxGeometry(8.02, 0.08, 5.02),
      new THREE.MeshLambertMaterial({ color: 0xfef9ea })
    );
    innerCard.position.set(0, 0.36, 0.55);
    boardGroup.add(innerCard);

    // 上下两块地盘底垫（动态跟左右孩子颜色呼应，一眼认出哪块是自己的地盘！）
    const terrMatSide0 = new THREE.MeshLambertMaterial({ color: RED_TINT });
    const terrMatSide1 = new THREE.MeshLambertMaterial({ color: YELLOW_TINT });
    const terrFront = new THREE.Mesh(new THREE.BoxGeometry(7.72, 0.05, 1.44), terrMatSide0);
    terrFront.position.set(0, 0.41, 2.32);
    const terrBack = new THREE.Mesh(new THREE.BoxGeometry(7.72, 0.05, 1.44), terrMatSide1);
    terrBack.position.set(0, 0.41, -1.22);
    boardGroup.add(terrFront, terrBack);

    // 左右木盘到各自地盘的彩色引导连桥（让左右并坐的孩子零困惑识别所属区域）
    const bridgeMat0 = new THREE.MeshBasicMaterial({ color: RED_HEX, transparent: true, opacity: 0.34 });
    const bridgeMat1 = new THREE.MeshBasicMaterial({ color: YELLOW_HEX, transparent: true, opacity: 0.34 });
    const bridge0 = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.26), bridgeMat0);
    bridge0.rotation.x = -Math.PI / 2;
    bridge0.rotation.z = -0.55;
    bridge0.position.set(-4.65, 0.04, 1.75);
    const bridge1 = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.26), bridgeMat1);
    bridge1.rotation.x = -Math.PI / 2;
    bridge1.rotation.z = -0.55;
    bridge1.position.set(4.65, 0.04, -0.65);
    scene.add(bridge0, bridge1);

    // 地盘孔洞网格（2×20）
    const holeGeo = new THREE.CylinderGeometry(0.155, 0.155, 0.04, 14);
    const holeDarkMat = new THREE.MeshBasicMaterial({ color: 0xb79b6c });
    const holeMeshes: [THREE.Mesh[], THREE.Mesh[]] = [[], []];
    for (let side = 0; side < 2; side += 1) {
      for (let i = 0; i < 20; i += 1) {
        const h = new THREE.Mesh(holeGeo, holeDarkMat);
        boardGroup.add(h);
        holeMeshes[side].push(h);
      }
    }

    // 中央分界长木棍 + 红旗起点 + 上下各 7 个比对凹槽
    const stickMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.145, 0.145, 7.65, 14),
      new THREE.MeshLambertMaterial({ color: 0x94521a })
    );
    stickMesh.rotation.z = Math.PI / 2;
    stickMesh.position.set(0, 0.5, STICK_Z);
    boardGroup.add(stickMesh);

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 0.82, 8),
      new THREE.MeshLambertMaterial({ color: 0x7c4718 })
    );
    pole.position.set(-3.72, 0.82, STICK_Z);
    const flag = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.24, 0.05),
      new THREE.MeshLambertMaterial({ color: 0xef4444 })
    );
    flag.position.set(-3.52, 1.06, STICK_Z);
    boardGroup.add(pole, flag);

    const slotRingGeo = new THREE.RingGeometry(0.2, 0.29, 18);
    const slotMat0 = new THREE.MeshBasicMaterial({ color: 0xe68a85, side: THREE.DoubleSide });
    const slotMat1 = new THREE.MeshBasicMaterial({ color: 0xe8bc54, side: THREE.DoubleSide });
    for (const sx of STICK_SLOT_X) {
      const r0 = new THREE.Mesh(slotRingGeo, slotMat0);
      r0.rotation.x = -Math.PI / 2;
      r0.position.set(sx, 0.415, STICK_ROW_Z[0]);
      const r1 = new THREE.Mesh(slotRingGeo, slotMat1);
      r1.rotation.x = -Math.PI / 2;
      r1.position.set(sx, 0.415, STICK_ROW_Z[1]);
      boardGroup.add(r0, r1);
    }

    // === 左右两侧装插钉的实木圆盘 + 派派/麦麦小刺猬 ===
    const dishRimMats: [THREE.MeshLambertMaterial, THREE.MeshLambertMaterial] = [
      new THREE.MeshLambertMaterial({ color: RED_HEX }),
      new THREE.MeshLambertMaterial({ color: YELLOW_HEX })
    ];
    const dishBowlMat = new THREE.MeshLambertMaterial({ color: 0xf4dca8 });
    const dishWoodMat = new THREE.MeshLambertMaterial({ color: 0xd19453 });

    for (let side = 0; side < 2; side += 1) {
      const [dx, dz] = DISH_POS[side];
      const dg = new THREE.Group();
      dg.position.set(dx, 0, dz);

      const dShadow = new THREE.Mesh(
        new THREE.CircleGeometry(1.74, 28),
        new THREE.MeshBasicMaterial({ color: 0x26471c, transparent: true, opacity: 0.22 })
      );
      dShadow.rotation.x = -Math.PI / 2;
      dShadow.position.set(0.06, 0.01, 0.08);
      dg.add(dShadow);

      const outer = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.48, 0.24, 30), dishWoodMat);
      outer.position.y = 0.12;
      const inner = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.32, 0.06, 28), dishBowlMat);
      inner.position.y = 0.22;
      const colorRing = new THREE.Mesh(new THREE.TorusGeometry(1.52, 0.065, 8, 32), dishRimMats[side]);
      colorRing.rotation.x = Math.PI / 2;
      colorRing.position.y = 0.25;

      dg.add(outer, inner, colorRing);
      scene.add(dg);
    }

    const paipai = buildCuteHedgehog(true);
    paipai.position.set(-6.05, 0, -1.68);
    paipai.rotation.y = 0.72;
    scene.add(paipai);

    const maimai = buildCuteHedgehog(false);
    maimai.position.set(6.05, 0, -1.68);
    maimai.rotation.y = -0.72;
    scene.add(maimai);

    // === 顶部中央共用小木碟：3D 数字骰子 (1-6) & 3D 数字转盘 (1-7) ===
    const rollerGroup = new THREE.Group();
    rollerGroup.position.set(ROLLER_POS[0], 0, ROLLER_POS[1]);
    scene.add(rollerGroup);

    const saucerShadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.56, 28),
      new THREE.MeshBasicMaterial({ color: 0x26471c, transparent: true, opacity: 0.22 })
    );
    saucerShadow.rotation.x = -Math.PI / 2;
    saucerShadow.position.set(0.05, 0.01, 0.07);
    rollerGroup.add(saucerShadow);

    const saucer = new THREE.Mesh(
      new THREE.CylinderGeometry(1.44, 1.3, 0.22, 30),
      new THREE.MeshLambertMaterial({ color: 0xfff8eb })
    );
    saucer.position.y = 0.11;
    const saucerRim = new THREE.Mesh(
      new THREE.TorusGeometry(1.38, 0.07, 8, 30),
      new THREE.MeshLambertMaterial({ color: 0xd99b43 })
    );
    saucerRim.rotation.x = Math.PI / 2;
    saucerRim.position.y = 0.22;
    rollerGroup.add(saucer, saucerRim);

    const diceMats = [2, 5, 1, 6, 3, 4].map(
      (n) => new THREE.MeshLambertMaterial({ map: makeNumeralDiceTexture(n) })
    );
    const diceMesh = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.12, 1.12), diceMats);
    diceMesh.position.set(0, 0.8, 0);
    rollerGroup.add(diceMesh);

    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(0, 0.34, 0);
    const wheelTopMat = new THREE.MeshLambertMaterial({ map: makeWheelTexture() });
    const wheelSideMat = new THREE.MeshLambertMaterial({ color: 0xd99b43 });
    const wheelDrum = new THREE.Mesh(
      new THREE.CylinderGeometry(1.28, 1.28, 0.22, 38),
      [wheelSideMat, wheelTopMat, wheelSideMat]
    );
    wheelGroup.add(wheelDrum);

    const wheelPointer = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.48, 4),
      new THREE.MeshLambertMaterial({ color: 0xe53935 })
    );
    wheelPointer.rotation.x = -Math.PI / 2;
    wheelPointer.position.set(0, 0.46, 1.34);
    rollerGroup.add(wheelGroup, wheelPointer);

    // === 预分配全部 3D 插钉池（盘子2×20 + 木棍2×7 + 地盘2×20 + 拖拽悬浮4 + 飞行动画6） ===
    const pegGeos: SharedPegGeos = {
      stem: new THREE.CylinderGeometry(0.105, 0.105, 0.26, 10),
      cap: new THREE.SphereGeometry(0.255, 14, 10),
      shadow: new THREE.CircleGeometry(0.26, 12)
    };

    const dishPegs: [THREE.Group[], THREE.Group[]] = [[], []];
    const stickPegs: [THREE.Group[], THREE.Group[]] = [[], []];
    const holePegs: [THREE.Group[], THREE.Group[]] = [[], []];
    for (let side = 0; side < 2; side += 1) {
      const hex = side === 0 ? RED_HEX : YELLOW_HEX;
      for (let i = 0; i < 20; i += 1) {
        const dp = createPegVisual(pegGeos, hex);
        scene.add(dp);
        dishPegs[side].push(dp);

        const hp = createPegVisual(pegGeos, hex);
        scene.add(hp);
        holePegs[side].push(hp);
      }
      for (let i = 0; i < 7; i += 1) {
        const sp = createPegVisual(pegGeos, hex);
        scene.add(sp);
        stickPegs[side].push(sp);
      }
    }

    const dragPegPool = Array.from({ length: 4 }, () => {
      const p = createPegVisual(pegGeos, RED_HEX);
      p.visible = false;
      scene.add(p);
      return p;
    });
    const dragHighlightPool = Array.from({ length: 4 }, () => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.26, 0.38, 22),
        new THREE.MeshBasicMaterial({ color: 0x16a34a, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      scene.add(ring);
      return ring;
    });

    const flightPegPool = Array.from({ length: 8 }, () => {
      const p = createPegVisual(pegGeos, RED_HEX);
      p.visible = false;
      scene.add(p);
      return p;
    });

    // 一一对应光束（木棍 7 列 + 地盘 10 列）
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.92 });
    const stickBeams = STICK_SLOT_X.map((sx) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 1.06), beamMat);
      b.position.set(sx, 0.58, STICK_Z);
      b.visible = false;
      boardGroup.add(b);
      return b;
    });
    const terrBeams = Array.from({ length: 10 }, (_, col) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 3.55), beamMat);
      b.position.set(-3.42 + col * 0.76, 0.62, 0.55);
      b.visible = false;
      boardGroup.add(b);
      return b;
    });

    // === 多指触控 Raycast 与真实物理拖拽判定 ===
    const raycaster = new THREE.Raycaster();
    const hitPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.42);
    const hitVec = new THREE.Vector3();

    const screenToWorldXZ = (clientX: number, clientY: number): [number, number] | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const ok = raycaster.ray.intersectPlane(hitPlane, hitVec);
      return ok ? [hitVec.x, hitVec.z] : null;
    };

    const detectHoverTarget = (side: SideIndex, wx: number, wz: number): PegZone | null => {
      const p = propsRef.current;
      // 1) 拖向自己侧边木盘区域 -> 收回盘子
      const [dx, dz] = DISH_POS[side];
      if (Math.hypot(wx - dx, wz - dz) < 2.05 || (side === 0 && wx < -4.25) || (side === 1 && wx > 4.25)) {
        return { zone: "dish" };
      }
      // 2) 拖向中间木棍比对区（宽松吸附带，适合中班幼儿手指）
      const rowZ = STICK_ROW_Z[side];
      if (wx >= -3.85 && wx <= 3.85 && Math.abs(wz - rowZ) <= 0.72) {
        let bestIdx = 0;
        let bestD = Infinity;
        for (let i = 0; i < 7; i += 1) {
          const d = Math.abs(wx - STICK_SLOT_X[i]);
          if (d < bestD) {
            bestD = d;
            bestIdx = i;
          }
        }
        // 若该槽已有钉则优先找最近空槽
        if (p.stickSlots[side][bestIdx]) {
          let emptyIdx = -1;
          let emptyD = Infinity;
          for (let i = 0; i < 7; i += 1) {
            if (!p.stickSlots[side][i]) {
              const d = Math.abs(wx - STICK_SLOT_X[i]);
              if (d < emptyD) {
                emptyD = d;
                emptyIdx = i;
              }
            }
          }
          if (emptyIdx < 0) return null;
          bestIdx = emptyIdx;
        }
        return { zone: "stick", index: bestIdx };
      }
      // 3) 拖向自己的地盘孔区 -> 精确吸附手指下方最近的空孔！
      const inMyTerr =
        wx >= -4.25 &&
        wx <= 4.25 &&
        (side === 0 ? wz >= 1.32 && wz <= 3.68 : wz >= -2.58 && wz <= -0.22);
      if (inMyTerr) {
        let bestHole = -1;
        let bestD = Infinity;
        for (let i = 0; i < p.pegsPerSide; i += 1) {
          if (p.holes[side][i]) continue;
          const [hx, hz] = computeHoleCoords(side, i, p.pegsPerSide);
          const d = Math.hypot(wx - hx, wz - hz);
          if (d < bestD) {
            bestD = d;
            bestHole = i;
          }
        }
        if (bestHole >= 0) return { zone: "hole", index: bestHole };
      }
      return null;
    };

    const dom = renderer.domElement;
    dom.style.touchAction = "none";
    const pendingRolls = new Map<number, SideIndex | null>();

    const onPointerDown = (e: PointerEvent) => {
      const p = propsRef.current;
      if (p.interactive === false) return;
      const pt = screenToWorldXZ(e.clientX, e.clientY);
      if (!pt) return;
      const [wx, wz] = pt;

      // 1) 点击顶部共用小碟（骰子 / 转盘）：在 pointerup 触发以保证安卓/触屏首次触摸即可解锁浏览器音频！
      if (Math.hypot(wx - ROLLER_POS[0], wz - ROLLER_POS[1]) < 1.68) {
        try {
          dom.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        pendingRolls.set(e.pointerId, wx < -0.25 ? 0 : wx > 0.25 ? 1 : null);
        return;
      }

      // 2) 检查是否从左盘或右盘拿起插钉（不调用 e.preventDefault，保留 Chromium mousedown/touchend 音频激活手势！）
      for (const side of [0, 1] as SideIndex[]) {
        const [dx, dz] = DISH_POS[side];
        if (Math.hypot(wx - dx, wz - dz) < 1.82 && p.dishCount[side] > 0) {
          try {
            dom.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          p.onPickupSfx?.();
          animRef.current.drags.set(e.pointerId, {
            pointerId: e.pointerId,
            side,
            from: { zone: "dish" },
            startX: wx,
            startZ: wz,
            curX: wx,
            curZ: wz,
            maxDist: 0,
            hoverTarget: null
          });
          return;
        }
      }

      // 3) 检查是否按住了木棍旁已有的插钉（准备插进地盘 或 拿回旁边木盘）
      for (const side of [0, 1] as SideIndex[]) {
        const rz = STICK_ROW_Z[side];
        if (Math.abs(wz - rz) < 0.56) {
          for (let i = 0; i < 7; i += 1) {
            if (!p.stickSlots[side][i]) continue;
            if (Math.hypot(wx - STICK_SLOT_X[i], wz - rz) < 0.54) {
              try {
                dom.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              p.onPickupSfx?.();
              animRef.current.drags.set(e.pointerId, {
                pointerId: e.pointerId,
                side,
                from: { zone: "stick", index: i },
                startX: wx,
                startZ: wz,
                curX: wx,
                curZ: wz,
                maxDist: 0,
                hoverTarget: null
              });
              return;
            }
          }
        }
      }

      // 4) 检查是否按住了地盘孔里已插的插钉（支持调整孔位或拔回木盘）
      for (const side of [0, 1] as SideIndex[]) {
        for (let i = 0; i < p.pegsPerSide; i += 1) {
          if (!p.holes[side][i]) continue;
          const [hx, hz] = computeHoleCoords(side, i, p.pegsPerSide);
          if (Math.hypot(wx - hx, wz - hz) < 0.44) {
            try {
              dom.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            p.onPickupSfx?.();
            animRef.current.drags.set(e.pointerId, {
              pointerId: e.pointerId,
              side,
              from: { zone: "hole", index: i },
              startX: wx,
              startZ: wz,
              curX: wx,
              curZ: wz,
              maxDist: 0,
              hoverTarget: null
            });
            return;
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const drag = animRef.current.drags.get(e.pointerId);
      if (!drag) return;
      const pt = screenToWorldXZ(e.clientX, e.clientY);
      if (!pt) return;
      drag.curX = pt[0];
      drag.curZ = pt[1];
      const dist = Math.hypot(drag.curX - drag.startX, drag.curZ - drag.startZ);
      if (dist > drag.maxDist) drag.maxDist = dist;
      drag.hoverTarget = detectHoverTarget(drag.side, drag.curX, drag.curZ);
    };

    const finishPointer = (e: PointerEvent, cancelled: boolean) => {
      if (pendingRolls.has(e.pointerId)) {
        const rollSide = pendingRolls.get(e.pointerId) ?? null;
        pendingRolls.delete(e.pointerId);
        if (!cancelled) {
          propsRef.current.onRoll?.(rollSide);
        }
        return;
      }
      const drag = animRef.current.drags.get(e.pointerId);
      if (!drag) return;
      animRef.current.drags.delete(e.pointerId);
      const p = propsRef.current;
      if (cancelled) return;

      // 如果在侧边木盘上轻点了一下（没有远距离拖动），自动沿 3D 抛物线从旁盘飞向木棍下一空槽！
      if (drag.maxDist < 0.36 && drag.from.zone === "dish") {
        const nextSlot = p.stickSlots[drag.side].findIndex((v) => !v);
        if (nextSlot >= 0) {
          const fromPos = zoneWorldXZ(drag.side, { zone: "dish" }, p.pegsPerSide, Math.max(0, p.dishCount[drag.side] - 1));
          const toPos = zoneWorldXZ(drag.side, { zone: "stick", index: nextSlot }, p.pegsPerSide);
          animRef.current.flights.push({
            side: drag.side,
            color: p.colors[drag.side],
            fromPos,
            toPos,
            hideDest: { zone: "stick", index: nextSlot },
            startAt: performance.now(),
            durMs: 280
          });
          p.onMovePeg?.(drag.side, { zone: "dish" }, { zone: "stick", index: nextSlot });
        }
        return;
      }

      if (drag.maxDist < 0.32 && drag.from.zone === "stick") {
        p.onTapStickHint?.();
        return;
      }

      if (drag.maxDist >= 0.32 && drag.hoverTarget) {
        const target = drag.hoverTarget;
        // 附加一段短促顺滑的落位弹性过渡
        const toResolved =
          target.zone === "dish"
            ? ({ zone: "dish" } as const)
            : target.zone === "stick"
              ? ({ zone: "stick", index: target.index } as const)
              : ({ zone: "hole", index: target.index } as const);
        const toPos = zoneWorldXZ(drag.side, toResolved, p.pegsPerSide, p.dishCount[drag.side]);
        animRef.current.flights.push({
          side: drag.side,
          color: p.colors[drag.side],
          fromPos: [drag.curX, 1.05, drag.curZ],
          toPos,
          hideDest: toResolved,
          startAt: performance.now(),
          durMs: 150
        });
        p.onMovePeg?.(drag.side, drag.from, target);
      }
    };

    const onPointerUp = (e: PointerEvent) => finishPointer(e, false);
    const onPointerCancel = (e: PointerEvent) => finishPointer(e, true);

    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("pointercancel", onPointerCancel);

    const ro = new ResizeObserver(() => updateCameraFit());
    ro.observe(el);

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const nowMs = performance.now();
      const t = nowMs * 0.001;
      const p = propsRef.current;
      const a = animRef.current;

      // 清理已完成的飞行动画
      a.flights = a.flights.filter((f) => nowMs - f.startAt < f.durMs);

      // 同步双方主题色（支持一键互换红黄）
      const hex0 = p.colors[0] === "red" ? RED_HEX : YELLOW_HEX;
      const hex1 = p.colors[1] === "red" ? RED_HEX : YELLOW_HEX;
      terrMatSide0.color.setHex(p.colors[0] === "red" ? RED_TINT : YELLOW_TINT);
      terrMatSide1.color.setHex(p.colors[1] === "red" ? RED_TINT : YELLOW_TINT);
      dishRimMats[0].color.setHex(hex0);
      dishRimMats[1].color.setHex(hex1);
      bridgeMat0.color.setHex(hex0);
      bridgeMat1.color.setHex(hex1);
      slotMat0.color.setHex(p.colors[0] === "red" ? 0xe68a85 : 0xe8bc54);
      slotMat1.color.setHex(p.colors[1] === "red" ? 0xe68a85 : 0xe8bc54);

      // 小刺猬呼吸与微动
      paipai.position.y = Math.sin(t * 2.3) * 0.04;
      maimai.position.y = Math.sin(t * 2.3 + 1.5) * 0.04;

      // 切换骰子 / 转盘可见性与物理旋转
      diceMesh.visible = p.roller === "dice";
      wheelGroup.visible = p.roller === "spinner";
      wheelPointer.visible = p.roller === "spinner";

      if (diceMesh.visible) {
        const elap = (nowMs - a.diceStart) / 1000;
        if (a.diceStart > 0 && elap < 0.72) {
          const u = elap / 0.72;
          diceMesh.position.y = 0.8 + Math.sin(u * Math.PI) * 1.95;
          diceMesh.rotation.x += 0.28;
          diceMesh.rotation.y += 0.32;
          diceMesh.rotation.z += 0.21;
        } else {
          const [rx, ry, rz] = DICE_FACE_ROT[p.rollerValue ?? a.diceTarget] ?? DICE_FACE_ROT[1];
          diceMesh.position.y = THREE.MathUtils.lerp(diceMesh.position.y, 0.8, 0.25);
          diceMesh.rotation.x = THREE.MathUtils.lerp(diceMesh.rotation.x, rx, 0.25);
          diceMesh.rotation.y = THREE.MathUtils.lerp(diceMesh.rotation.y, ry, 0.25);
          diceMesh.rotation.z = THREE.MathUtils.lerp(diceMesh.rotation.z, rz, 0.25);
        }
      }

      if (wheelGroup.visible) {
        const elap = (nowMs - a.wheelStart) / 1000;
        if (a.wheelStart > 0 && elap < 1.1) {
          const u = Math.max(0, Math.min(1, elap / 1.1));
          const ease = 1 - Math.pow(1 - u, 3);
          a.wheelAngle = a.wheelStartAngle + (a.wheelTargetAngle - a.wheelStartAngle) * ease;
        } else if (a.wheelStart > 0) {
          a.wheelAngle = a.wheelTargetAngle;
          a.wheelStart = -1;
        } else if (p.rollerValue != null) {
          const wanted = spinnerAngleForValue(p.rollerValue);
          const curMod = ((a.wheelAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          if (Math.abs(wanted - curMod) > 0.01) {
            a.wheelAngle = wanted;
          }
        }
        wheelDrum.rotation.y = a.wheelAngle;
      }

      // 更新地盘孔洞位置（10孔 1排 vs 20孔 2排）
      for (let side = 0; side < 2; side += 1) {
        for (let i = 0; i < 20; i += 1) {
          const hm = holeMeshes[side][i];
          const vis = i < p.pegsPerSide;
          hm.visible = vis;
          if (vis) {
            const [hx, hz] = computeHoleCoords(side as SideIndex, i, p.pegsPerSide);
            hm.position.set(hx, 0.445, hz);
          }
        }
      }

      // 统计正在被手指抓起的源位置，使被抓起的那颗静态插钉即时隐藏
      let liftedDish: [number, number] = [0, 0];
      const liftedStick: [Set<number>, Set<number>] = [new Set(), new Set()];
      const liftedHole: [Set<number>, Set<number>] = [new Set(), new Set()];
      for (const d of a.drags.values()) {
        if (d.from.zone === "dish") liftedDish[d.side] += 1;
        else if (d.from.zone === "stick") liftedStick[d.side].add(d.from.index);
        else liftedHole[d.side].add(d.from.index);
      }
      for (const f of a.flights) {
        if (f.hideDest.zone === "dish") liftedDish[f.side] += 1;
        else if (f.hideDest.zone === "stick") liftedStick[f.side].add(f.hideDest.index);
        else liftedHole[f.side].add(f.hideDest.index);
      }

      // 1) 渲染左右木盘里的真实 3D 插钉
      for (const side of [0, 1] as SideIndex[]) {
        const hex = side === 0 ? hex0 : hex1;
        const count = Math.max(0, p.dishCount[side] - liftedDish[side]);
        const [dx, dz] = DISH_POS[side];
        for (let i = 0; i < 20; i += 1) {
          const peg = dishPegs[side][i];
          const vis = i < count;
          peg.visible = vis;
          if (!vis) continue;
          (peg.userData.mat as THREE.MeshLambertMaterial).color.setHex(hex);
          (peg.userData.mat as THREE.MeshLambertMaterial).emissive.setHex(0x000000);
          const [ox, oz] = DISH_OFFSETS[i];
          peg.position.set(dx + ox, 0.24, dz + oz);
        }
      }

      // 2) 渲染分界木棍两侧的 3D 插钉 + 可选一一对应光束
      const sCount0 = p.stickSlots[0].filter(Boolean).length;
      const sCount1 = p.stickSlots[1].filter(Boolean).length;
      const minStick = Math.min(sCount0, sCount1);
      for (const side of [0, 1] as SideIndex[]) {
        const hex = side === 0 ? hex0 : hex1;
        for (let i = 0; i < 7; i += 1) {
          const peg = stickPegs[side][i];
          const vis = Boolean(p.stickSlots[side][i]) && !liftedStick[side].has(i);
          peg.visible = vis;
          if (!vis) continue;
          const mat = peg.userData.mat as THREE.MeshLambertMaterial;
          mat.color.setHex(hex);
          const paired = Boolean(p.showStickBeams && p.stickSlots[0][i] && p.stickSlots[1][i]);
          const isExtra = Boolean(p.showStickBeams && !paired);
          const bounce = isExtra ? Math.abs(Math.sin(t * 6.5 + i * 0.5)) * 0.28 : 0;
          mat.emissive.setHex(isExtra ? 0x553300 : 0x000000);
          peg.position.set(STICK_SLOT_X[i], 0.44 + bounce, STICK_ROW_Z[side]);
        }
      }
      for (let i = 0; i < 7; i += 1) {
        stickBeams[i].visible = Boolean(p.showStickBeams && p.stickSlots[0][i] && p.stickSlots[1][i]);
      }

      // 3) 渲染双方地盘孔位里的插钉（支持真实散插位置 <-> 一键左对齐比地盘平滑动画！）
      const plantedIndices: [number[], number[]] = [[], []];
      for (const side of [0, 1] as SideIndex[]) {
        for (let i = 0; i < p.pegsPerSide; i += 1) {
          if (p.holes[side][i] && !liftedHole[side].has(i)) {
            plantedIndices[side].push(i);
          }
        }
      }
      const minPlanted = Math.min(plantedIndices[0].length, plantedIndices[1].length);

      for (const side of [0, 1] as SideIndex[]) {
        const hex = side === 0 ? hex0 : hex1;
        const list = plantedIndices[side];
        for (let k = 0; k < 20; k += 1) {
          const peg = holePegs[side][k];
          const vis = k < list.length;
          peg.visible = vis;
          if (!vis) continue;
          const realHoleIdx = list[k];
          const targetHoleIdx = p.alignTerritoryCompare ? k : realHoleIdx;
          const [tx, tz] = computeHoleCoords(side, targetHoleIdx, p.pegsPerSide);
          if (!a.holeInit || (a.holeCurXZ[side][k][0] === 0 && a.holeCurXZ[side][k][1] === 0)) {
            a.holeCurXZ[side][k] = [tx, tz];
          } else {
            a.holeCurXZ[side][k][0] = THREE.MathUtils.lerp(a.holeCurXZ[side][k][0], tx, 0.22);
            a.holeCurXZ[side][k][1] = THREE.MathUtils.lerp(a.holeCurXZ[side][k][1], tz, 0.22);
          }
          const mat = peg.userData.mat as THREE.MeshLambertMaterial;
          mat.color.setHex(hex);
          const isExtra = Boolean(p.alignTerritoryCompare && k >= minPlanted);
          const bounce = isExtra ? Math.abs(Math.sin(t * 6 + k * 0.4)) * 0.3 : 0;
          mat.emissive.setHex(isExtra ? 0x553300 : 0x000000);
          peg.position.set(a.holeCurXZ[side][k][0], 0.45 + bounce, a.holeCurXZ[side][k][1]);
        }
      }
      a.holeInit = true;

      for (let col = 0; col < 10; col += 1) {
        const showCol = Boolean(p.alignTerritoryCompare && col < Math.min(10, minPlanted));
        terrBeams[col].visible = showCol;
      }
      void minStick;

      // 4) 渲染手指正在实时拖动的悬浮 3D 插钉 + 目标高亮圈
      const dragList = [...a.drags.values()];
      for (let i = 0; i < dragPegPool.length; i += 1) {
        const dMesh = dragPegPool[i];
        const ring = dragHighlightPool[i];
        const d = dragList[i];
        if (!d) {
          dMesh.visible = false;
          ring.visible = false;
          continue;
        }
        dMesh.visible = true;
        const hex = d.side === 0 ? hex0 : hex1;
        (dMesh.userData.mat as THREE.MeshLambertMaterial).color.setHex(hex);
        dMesh.position.set(d.curX, 1.18, d.curZ);
        const sh = dMesh.userData.shadow as THREE.Mesh;
        sh.position.y = -0.74;

        if (d.hoverTarget) {
          ring.visible = true;
          if (d.hoverTarget.zone === "dish") {
            const [dx, dz] = DISH_POS[d.side];
            ring.position.set(dx, 0.28, dz);
            ring.scale.setScalar(4.1);
          } else if (d.hoverTarget.zone === "stick") {
            ring.position.set(STICK_SLOT_X[d.hoverTarget.index], 0.44, STICK_ROW_Z[d.side]);
            ring.scale.setScalar(1.1);
          } else {
            const [hx, hz] = computeHoleCoords(d.side, d.hoverTarget.index, p.pegsPerSide);
            ring.position.set(hx, 0.46, hz);
            ring.scale.setScalar(1.0);
          }
        } else {
          ring.visible = false;
        }
      }

      // 5) 渲染抛物线飞行中的 3D 插钉（回放动作 / 点击飞出 / 松手落槽）
      for (let i = 0; i < flightPegPool.length; i += 1) {
        const fMesh = flightPegPool[i];
        const fl = a.flights[i];
        if (!fl) {
          fMesh.visible = false;
          continue;
        }
        const u = Math.max(0, Math.min(1, (nowMs - fl.startAt) / fl.durMs));
        const ease = 1 - Math.pow(1 - u, 2.4);
        fMesh.visible = true;
        const hex = fl.color === "red" ? RED_HEX : YELLOW_HEX;
        (fMesh.userData.mat as THREE.MeshLambertMaterial).color.setHex(hex);
        const x = THREE.MathUtils.lerp(fl.fromPos[0], fl.toPos[0], ease);
        const z = THREE.MathUtils.lerp(fl.fromPos[2], fl.toPos[2], ease);
        const y = THREE.MathUtils.lerp(fl.fromPos[1], fl.toPos[1], ease) + Math.sin(u * Math.PI) * 1.45;
        fMesh.position.set(x, y, z);
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("pointercancel", onPointerCancel);
      renderer.dispose();
    };
  }, []);

  return <div ref={containerRef} className="t-3d-canvas-wrap" />;
}
