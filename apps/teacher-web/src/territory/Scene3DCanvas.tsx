import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { PegColor, RollerKind } from "@smart-classroom/territory-core";

export type CameraPreset = "overview" | "compare" | "territory";

export interface Board3DProps {
  mode: "demo" | "review";
  roller: RollerKind;
  pegsPerSide: number;
  /** side 0 = 前方（派派），side 1 = 后方（麦麦） */
  planted: [number, number];
  taken: [number, number];
  colors: [PegColor, PegColor];
  /** 显示木棍旁的一一对应连线与多出插钉发光 */
  showCompareLines: boolean;
  /** 交流环节：地盘按列一一对应高亮 */
  showTerritoryCompare: boolean;
  /** 骰子或转盘当前数字（1–6 或 1–7） */
  rollerValue: number | null;
  /** 每次新掷骰/转转盘递增 */
  rollTrigger: number;
  /** 哪一方刚赢了（让对应小刺猬开心跳跃） */
  cheerSide: 0 | 1 | null;
  cameraPreset: CameraPreset;
}

const RED_HEX = 0xe53935;
const YELLOW_HEX = 0xf6b718;

const WHEEL_COLORS = ["#ff6b6b", "#ffa94d", "#ffd43b", "#69db7c", "#4dabf7", "#9775fa", "#f783ac"];

function makeDiceFaceTexture(num: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fffdf4";
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = "#d49b4b";
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, 236, 236);

  const pips: Record<number, Array<[number, number]>> = {
    1: [[128, 128]],
    2: [[74, 74], [182, 182]],
    3: [[68, 68], [128, 128], [188, 188]],
    4: [[74, 74], [182, 74], [74, 182], [182, 182]],
    5: [[68, 68], [188, 68], [128, 128], [68, 188], [188, 188]],
    6: [[74, 62], [182, 62], [74, 128], [182, 128], [74, 194], [182, 194]]
  };
  ctx.fillStyle = num === 1 || num === 4 ? "#e53935" : "#263238";
  for (const [x, y] of pips[num] ?? pips[1]) {
    ctx.beginPath();
    ctx.arc(x, y, num === 1 ? 30 : 21, 0, Math.PI * 2);
    ctx.fill();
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
  const r = 242;
  const count = 7;
  const step = (Math.PI * 2) / count;

  ctx.fillStyle = "#fff";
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
    const tx = cx + Math.cos(mid) * 165;
    const ty = cy + Math.sin(mid) * 165;
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(mid + Math.PI / 2);
    ctx.font = "900 72px 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#ffffff";
    ctx.strokeText(String(i + 1), 0, 0);
    ctx.fillStyle = "#1f2933";
    ctx.fillText(String(i + 1), 0, 0);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.fillStyle = "#fffdf4";
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#d49b4b";
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildHedgehog(isPaipai: boolean): THREE.Group {
  const g = new THREE.Group();
  const spineMat = new THREE.MeshStandardMaterial({
    color: isPaipai ? 0x6d4c3d : 0x8d5b3e,
    roughness: 0.72
  });
  const faceMat = new THREE.MeshStandardMaterial({
    color: isPaipai ? 0xf7dfc1 : 0xfce6cd,
    roughness: 0.65
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x261c17, roughness: 0.3 });

  // Spiky back body
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.68, 18, 14), spineMat);
  body.scale.set(1.05, 0.92, 1.15);
  body.position.set(0, 0.62, -0.08);
  body.castShadow = true;
  g.add(body);

  // Cute spines cones
  const coneGeo = new THREE.ConeGeometry(0.16, 0.34, 6);
  const spinePositions: Array<[number, number, number, number, number]> = [
    [0, 1.24, -0.1, -0.2, 0],
    [-0.36, 1.12, -0.2, -0.3, 0.45],
    [0.36, 1.12, -0.2, -0.3, -0.45],
    [-0.55, 0.84, -0.25, -0.2, 0.85],
    [0.55, 0.84, -0.25, -0.2, -0.85],
    [0, 1.05, -0.55, -0.9, 0],
    [-0.34, 0.94, -0.58, -0.85, 0.4],
    [0.34, 0.94, -0.58, -0.85, -0.4]
  ];
  for (const [x, y, z, rx, rz] of spinePositions) {
    const c = new THREE.Mesh(coneGeo, spineMat);
    c.position.set(x, y, z);
    c.rotation.set(rx, 0, rz);
    c.castShadow = true;
    g.add(c);
  }

  // Face
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.52, 18, 14), faceMat);
  face.scale.set(1.0, 0.88, 0.95);
  face.position.set(0, 0.56, 0.36);
  face.castShadow = true;
  g.add(face);

  // Ears
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), faceMat);
    ear.position.set(sx * 0.42, 0.92, 0.25);
    g.add(ear);
  }

  // Eyes + Nose
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), darkMat);
    eye.position.set(sx * 0.2, 0.65, 0.78);
    g.add(eye);
    const blush = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff9fb2 })
    );
    blush.scale.set(1.2, 0.7, 0.4);
    blush.position.set(sx * 0.32, 0.52, 0.74);
    g.add(blush);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 10), darkMat);
  nose.position.set(0, 0.52, 0.87);
  g.add(nose);

  // Scarf for Paipai, pink bow for Maimai
  if (isPaipai) {
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.09, 10, 20),
      new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.5 })
    );
    scarf.rotation.x = Math.PI / 2;
    scarf.position.set(0, 0.24, 0.14);
    g.add(scarf);
  } else {
    const bowMat = new THREE.MeshStandardMaterial({ color: 0xf47299, roughness: 0.45 });
    const bow = new THREE.Group();
    bow.position.set(0.32, 1.08, 0.35);
    bow.rotation.z = -0.3;
    const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), bowMat);
    b1.scale.set(1.2, 0.8, 0.6);
    b1.position.x = -0.12;
    const b2 = b1.clone();
    b2.position.x = 0.12;
    const knot = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xffcf56 })
    );
    bow.add(b1, b2, knot);
    g.add(bow);
  }

  return g;
}

function buildPegMesh(colorHex: number): THREE.Group {
  const g = new THREE.Group();
  const capMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.28,
    metalness: 0.08,
    emissive: 0x000000,
    emissiveIntensity: 0
  });
  const stemMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.5 });

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.28, 12), stemMat);
  stem.position.y = 0.14;
  stem.castShadow = true;

  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 14), capMat);
  cap.scale.set(1, 0.68, 1);
  cap.position.y = 0.34;
  cap.castShadow = true;

  g.add(stem, cap);
  g.userData.capMat = capMat;
  return g;
}

/**
 * Face-up rotations so face value 1..6 sits on top (+Y) of the dice box.
 * Three.js BoxGeometry material order: [+x, -x, +y, -y, +z, -z] = [2, 5, 1, 6, 3, 4]
 */
const DICE_FACE_ROT: Record<number, [number, number, number]> = {
  1: [0, 0, 0],
  6: [Math.PI, 0, 0],
  2: [0, 0, Math.PI / 2],
  5: [0, 0, -Math.PI / 2],
  3: [-Math.PI / 2, 0, 0],
  4: [Math.PI / 2, 0, 0]
};

export function Scene3DCanvas(props: Board3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  // Imperative animation state stored in ref
  const animRef = useRef({
    lastRollTrigger: props.rollTrigger,
    diceAnimStart: -1,
    diceTarget: 1,
    wheelAngle: 0,
    wheelStartAngle: 0,
    wheelTargetAngle: 0,
    wheelAnimStart: -1,
    orbitYaw: 0,
    orbitPitch: 0,
    dragging: false,
    lastX: 0,
    lastY: 0
  });

  useEffect(() => {
    if (props.rollTrigger !== animRef.current.lastRollTrigger && props.rollerValue != null) {
      animRef.current.lastRollTrigger = props.rollTrigger;
      const now = performance.now();
      if (props.roller === "dice") {
        animRef.current.diceAnimStart = now;
        animRef.current.diceTarget = props.rollerValue;
      } else {
        const idx = Math.max(0, Math.min(6, props.rollerValue - 1));
        const sectorAngle = (Math.PI * 2) / 7;
        // Wheel mesh lies flat (XZ plane); pointer is at +Z (front of wheel).
        // Texture drawn with sector 0 starting at -PI/2 (top of canvas = -Z). Let's align sector center to +Z pointer.
        const targetMod = (Math.PI - (idx + 0.5) * sectorAngle + Math.PI * 4) % (Math.PI * 2);
        const curMod = ((animRef.current.wheelAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        let delta = targetMod - curMod;
        if (delta < 0) delta += Math.PI * 2;
        animRef.current.wheelStartAngle = animRef.current.wheelAngle;
        animRef.current.wheelTargetAngle = animRef.current.wheelAngle + Math.PI * 6 + delta;
        animRef.current.wheelAnimStart = now;
      }
    }
  }, [props.rollTrigger, props.rollerValue, props.roller]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdaf3ff);
    scene.fog = new THREE.Fog(0xdaf3ff, 22, 46);

    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 100);
    camera.position.set(0, 9.8, 10.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    // Lighting
    scene.add(new THREE.HemisphereLight(0xfffbe6, 0x62a844, 0.95));
    const sun = new THREE.DirectionalLight(0xfff5d6, 1.35);
    sun.position.set(7, 15, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 35;
    sun.shadow.camera.left = -12;
    sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12;
    sun.shadow.camera.bottom = -12;
    scene.add(sun);

    // Rolling grassy meadow ground
    const meadow = new THREE.Mesh(
      new THREE.CylinderGeometry(16, 18, 1.2, 48),
      new THREE.MeshStandardMaterial({ color: 0x7bc95b, roughness: 0.92 })
    );
    meadow.position.y = -0.62;
    meadow.receiveShadow = true;
    scene.add(meadow);

    // Cute meadow daisies around the board
    const flowerPositions: Array<[number, number, number]> = [
      [-6.8, 0.06, -3.2],
      [-7.2, 0.06, 2.4],
      [6.9, 0.06, -3.8],
      [7.4, 0.06, 2.8],
      [-4.2, 0.06, -5.0],
      [3.8, 0.06, -5.2],
      [-5.1, 0.06, 4.9],
      [4.7, 0.06, 4.8]
    ];
    for (const [fx, fy, fz] of flowerPositions) {
      const fl = new THREE.Group();
      fl.position.set(fx, fy, fz);
      const center = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xffd43b })
      );
      fl.add(center);
      for (let p = 0; p < 5; p += 1) {
        const a = (p / 5) * Math.PI * 2;
        const petal = new THREE.Mesh(
          new THREE.SphereGeometry(0.09, 8, 8),
          new THREE.MeshStandardMaterial({ color: p % 2 === 0 ? 0xffffff : 0xffe0eb })
        );
        petal.position.set(Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16);
        fl.add(petal);
      }
      scene.add(fl);
    }

    // Floating clouds
    const clouds: THREE.Group[] = [];
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    for (const [cx, cy, cz] of [
      [-8, 6.2, -10],
      [6, 6.8, -12],
      [0, 7.2, -14]
    ]) {
      const cg = new THREE.Group();
      cg.position.set(cx, cy, cz);
      for (const [dx, dy, r] of [
        [-0.8, 0, 0.7],
        [0, 0.25, 0.95],
        [0.85, 0, 0.72]
      ]) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), cloudMat);
        puff.position.set(dx, dy, 0);
        cg.add(puff);
      }
      scene.add(cg);
      clouds.push(cg);
    }

    // === 3D Wooden Pegboard (底卡5) ===
    const boardGroup = new THREE.Group();
    scene.add(boardGroup);

    // Outer wood rim
    const boardBase = new THREE.Mesh(
      new THREE.BoxGeometry(9.6, 0.36, 6.6),
      new THREE.MeshStandardMaterial({ color: 0xc98a4b, roughness: 0.62 })
    );
    boardBase.position.y = 0.18;
    boardBase.castShadow = true;
    boardBase.receiveShadow = true;
    boardGroup.add(boardBase);

    // Cream inner playfield
    const playfield = new THREE.Mesh(
      new THREE.BoxGeometry(9.0, 0.1, 6.0),
      new THREE.MeshStandardMaterial({ color: 0xfff8e6, roughness: 0.85 })
    );
    playfield.position.y = 0.37;
    playfield.receiveShadow = true;
    boardGroup.add(playfield);

    // Two territory inset mats (side 0 = front +Z, side 1 = back -Z)
    const matGeo = new THREE.BoxGeometry(8.4, 0.06, 1.55);
    const matMat = new THREE.MeshStandardMaterial({ color: 0xf4e3bd, roughness: 0.88 });
    const terrFront = new THREE.Mesh(matGeo, matMat);
    terrFront.position.set(0, 0.43, 2.02);
    terrFront.receiveShadow = true;
    const terrBack = new THREE.Mesh(matGeo, matMat);
    terrBack.position.set(0, 0.43, -2.02);
    terrBack.receiveShadow = true;
    boardGroup.add(terrFront, terrBack);

    // 10 territory holes per row (support up to 20 per side in 2 rows)
    const holeGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.04, 14);
    const holeMat = new THREE.MeshStandardMaterial({ color: 0xc9af7e, roughness: 0.9 });
    const holePositions: [Array<[number, number]>, Array<[number, number]>] = [[], []];
    for (let side = 0; side < 2; side += 1) {
      const zCenter = side === 0 ? 2.02 : -2.02;
      for (let i = 0; i < 20; i += 1) {
        const col = i % 10;
        const row = Math.floor(i / 10);
        const x = -3.6 + col * 0.8;
        const z = zCenter + (row === 0 ? (side === 0 ? -0.34 : 0.34) : side === 0 ? 0.34 : -0.34);
        holePositions[side].push([x, z]);
        const h = new THREE.Mesh(holeGeo, holeMat);
        h.position.set(x, 0.46, z);
        boardGroup.add(h);
      }
    }

    // Center Wooden Divider Stick (分界木棍)
    const stick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 8.4, 16),
      new THREE.MeshStandardMaterial({ color: 0x9b5a1e, roughness: 0.55 })
    );
    stick.rotation.z = Math.PI / 2;
    stick.position.set(0, 0.52, 0);
    stick.castShadow = true;
    boardGroup.add(stick);

    // 7 comparison slot discs on each side of the stick
    const compareSlotX = Array.from({ length: 7 }, (_, i) => -3.0 + i * 1.0);
    const slotRingGeo = new THREE.RingGeometry(0.22, 0.3, 20);
    const slotRingMat = new THREE.MeshBasicMaterial({ color: 0xd4b580, side: THREE.DoubleSide });
    for (const sx of compareSlotX) {
      for (const sz of [0.68, -0.68]) {
        const ring = new THREE.Mesh(slotRingGeo, slotRingMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(sx, 0.43, sz);
        boardGroup.add(ring);
      }
    }

    // Start flag on left side of stick
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.8, 8),
      new THREE.MeshStandardMaterial({ color: 0x8d5524 })
    );
    pole.position.set(-4.05, 0.82, 0);
    const flag = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.24, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xef4444 })
    );
    flag.position.set(-3.86, 1.06, 0);
    boardGroup.add(pole, flag);

    // === Two 3D Hedgehogs: Paipai (front-left) & Maimai (back-left) ===
    const paipai = buildHedgehog(true);
    paipai.position.set(-5.7, 0, 1.9);
    paipai.rotation.y = 0.65;
    scene.add(paipai);

    const maimai = buildHedgehog(false);
    maimai.position.set(-5.7, 0, -1.9);
    maimai.rotation.y = 2.45;
    scene.add(maimai);

    // === 3D Roller Station (right side of board): Dice (Game 1) & 1-7 Wheel (Game 2) ===
    const rollerGroup = new THREE.Group();
    rollerGroup.position.set(6.0, 0, 0);
    scene.add(rollerGroup);

    // Small wooden tray for dice/wheel
    const rollerDish = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.72, 0.24, 32),
      new THREE.MeshStandardMaterial({ color: 0xe6c287, roughness: 0.72 })
    );
    rollerDish.position.y = 0.12;
    rollerDish.receiveShadow = true;
    rollerGroup.add(rollerDish);

    // 3D Dice
    const diceMats = [2, 5, 1, 6, 3, 4].map(
      (n) => new THREE.MeshStandardMaterial({ map: makeDiceFaceTexture(n), roughness: 0.38 })
    );
    const diceMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 1.15), diceMats);
    diceMesh.position.set(0, 0.85, 0);
    diceMesh.castShadow = true;
    rollerGroup.add(diceMesh);

    // 3D 1-7 Spinner Wheel
    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(0, 0.4, 0);
    const wheelTopMat = new THREE.MeshStandardMaterial({ map: makeWheelTexture(), roughness: 0.4 });
    const wheelSideMat = new THREE.MeshStandardMaterial({ color: 0xd49b4b, roughness: 0.55 });
    const wheelDrum = new THREE.Mesh(
      new THREE.CylinderGeometry(1.38, 1.38, 0.26, 42),
      [wheelSideMat, wheelTopMat, wheelSideMat]
    );
    wheelDrum.castShadow = true;
    wheelGroup.add(wheelDrum);

    // Red 3D pointer arrow at front (+Z) of wheel
    const pointer = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.5, 4),
      new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.35 })
    );
    pointer.rotation.x = -Math.PI / 2;
    pointer.position.set(0, 0.32, 1.48);
    rollerGroup.add(wheelGroup, pointer);

    // === Peg Pools (reused meshes updated each frame) ===
    const comparePegs: [THREE.Group[], THREE.Group[]] = [[], []];
    const territoryPegs: [THREE.Group[], THREE.Group[]] = [[], []];
    for (let side = 0; side < 2; side += 1) {
      const hex = side === 0 ? RED_HEX : YELLOW_HEX;
      for (let i = 0; i < 7; i += 1) {
        const peg = buildPegMesh(hex);
        peg.visible = false;
        boardGroup.add(peg);
        comparePegs[side].push(peg);
      }
      for (let i = 0; i < 20; i += 1) {
        const peg = buildPegMesh(hex);
        peg.visible = false;
        boardGroup.add(peg);
        territoryPegs[side].push(peg);
      }
    }

    // Glowing 1-to-1 correspondence beams (compare strip & territory columns)
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.9 });
    const compareBeams: THREE.Mesh[] = [];
    for (let i = 0; i < 7; i += 1) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 1.36), beamMat);
      b.position.set(compareSlotX[i], 0.68, 0);
      b.visible = false;
      boardGroup.add(b);
      compareBeams.push(b);
    }

    const territoryBeams: THREE.Mesh[] = [];
    for (let i = 0; i < 10; i += 1) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 4.04), beamMat);
      b.position.set(-3.6 + i * 0.8, 0.72, 0);
      b.visible = false;
      boardGroup.add(b);
      territoryBeams.push(b);
    }

    // Pointer drag gentle camera orbit
    const dom = renderer.domElement;
    const onDown = (e: PointerEvent) => {
      animRef.current.dragging = true;
      animRef.current.lastX = e.clientX;
      animRef.current.lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!animRef.current.dragging) return;
      const dx = e.clientX - animRef.current.lastX;
      const dy = e.clientY - animRef.current.lastY;
      animRef.current.lastX = e.clientX;
      animRef.current.lastY = e.clientY;
      animRef.current.orbitYaw = Math.max(-0.7, Math.min(0.7, animRef.current.orbitYaw - dx * 0.004));
      animRef.current.orbitPitch = Math.max(-0.25, Math.min(0.35, animRef.current.orbitPitch + dy * 0.003));
    };
    const onUp = () => {
      animRef.current.dragging = false;
    };
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    // Resize observer
    const ro = new ResizeObserver(() => {
      if (!el) return;
      const w = el.clientWidth;
      const h = Math.max(1, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(el);

    // Animation loop
    let raf = 0;
    const targetCamPos = new THREE.Vector3();
    const targetLookAt = new THREE.Vector3();
    const currentLookAt = new THREE.Vector3(0, 0.4, 0);

    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = performance.now() * 0.001;
      const p = propsRef.current;
      const a = animRef.current;

      // Clouds gentle drift
      clouds.forEach((c, idx) => {
        c.position.x += Math.sin(t * 0.25 + idx * 2) * 0.003;
      });

      // Hedgehogs idle breathing + cheer jump
      const jump0 = p.cheerSide === 0 ? Math.abs(Math.sin(t * 7)) * 0.65 : Math.sin(t * 2.2) * 0.05;
      const jump1 = p.cheerSide === 1 ? Math.abs(Math.sin(t * 7)) * 0.65 : Math.sin(t * 2.2 + 1.4) * 0.05;
      paipai.position.y = Math.max(0, jump0);
      maimai.position.y = Math.max(0, jump1);

      // Roller visibility (hidden in review mode)
      const showRoller = p.mode === "demo";
      rollerGroup.visible = showRoller;
      diceMesh.visible = showRoller && p.roller === "dice";
      wheelGroup.visible = showRoller && p.roller === "spinner";
      pointer.visible = showRoller && p.roller === "spinner";

      // Dice roll animation
      if (diceMesh.visible) {
        const elapsed = (performance.now() - a.diceAnimStart) / 1000;
        if (a.diceAnimStart > 0 && elapsed < 0.85) {
          const u = elapsed / 0.85;
          diceMesh.position.y = 0.85 + Math.sin(u * Math.PI) * 2.1;
          diceMesh.rotation.x += 0.24;
          diceMesh.rotation.y += 0.29;
          diceMesh.rotation.z += 0.18;
        } else {
          const [rx, ry, rz] = DICE_FACE_ROT[p.rollerValue ?? a.diceTarget] ?? DICE_FACE_ROT[1];
          diceMesh.position.y = THREE.MathUtils.lerp(diceMesh.position.y, 0.85, 0.22);
          diceMesh.rotation.x = THREE.MathUtils.lerp(diceMesh.rotation.x, rx, 0.22);
          diceMesh.rotation.y = THREE.MathUtils.lerp(diceMesh.rotation.y, ry, 0.22);
          diceMesh.rotation.z = THREE.MathUtils.lerp(diceMesh.rotation.z, rz, 0.22);
        }
      }

      // Spinner 1-7 wheel animation
      if (wheelGroup.visible) {
        const elapsed = (performance.now() - a.wheelAnimStart) / 1000;
        if (a.wheelAnimStart > 0 && elapsed < 1.25) {
          const u = elapsed / 1.25;
          const ease = 1 - Math.pow(1 - u, 3);
          a.wheelAngle = a.wheelStartAngle + (a.wheelTargetAngle - a.wheelStartAngle) * ease;
        }
        wheelDrum.rotation.y = a.wheelAngle;
      }

      // Update comparison pegs & beams
      const minTaken = Math.min(p.taken[0], p.taken[1]);
      for (let side = 0; side < 2; side += 1) {
        const hex = p.colors[side] === "red" ? RED_HEX : YELLOW_HEX;
        const z = side === 0 ? 0.68 : -0.68;
        for (let i = 0; i < 7; i += 1) {
          const peg = comparePegs[side][i];
          const vis = i < p.taken[side];
          peg.visible = vis;
          if (!vis) continue;
          const capMat = peg.userData.capMat as THREE.MeshStandardMaterial;
          capMat.color.setHex(hex);
          const isExtra = p.showCompareLines && i >= minTaken;
          const bounce = isExtra ? Math.abs(Math.sin(t * 6.5 + i * 0.5)) * 0.36 : 0;
          capMat.emissive.setHex(isExtra ? 0xffb300 : 0x000000);
          capMat.emissiveIntensity = isExtra ? 0.55 + Math.sin(t * 8) * 0.25 : 0;
          peg.position.set(compareSlotX[i], 0.44 + bounce, z);
        }
      }
      for (let i = 0; i < 7; i += 1) {
        compareBeams[i].visible = p.showCompareLines && i < minTaken;
      }

      // Update territory pegs & review beams
      const minPlanted = Math.min(p.planted[0], p.planted[1]);
      for (let side = 0; side < 2; side += 1) {
        const hex = p.colors[side] === "red" ? RED_HEX : YELLOW_HEX;
        for (let i = 0; i < 20; i += 1) {
          const peg = territoryPegs[side][i];
          const vis = i < p.planted[side];
          peg.visible = vis;
          if (!vis) continue;
          const capMat = peg.userData.capMat as THREE.MeshStandardMaterial;
          capMat.color.setHex(hex);
          const isExtra = p.showTerritoryCompare && i >= minPlanted;
          const bounce = isExtra ? Math.abs(Math.sin(t * 6 + i * 0.4)) * 0.34 : 0;
          capMat.emissive.setHex(isExtra ? 0xffb300 : 0x000000);
          capMat.emissiveIntensity = isExtra ? 0.55 + Math.sin(t * 8) * 0.25 : 0;
          const [hx, hz] = holePositions[side][i];
          peg.position.set(hx, 0.46 + bounce, hz);
        }
      }
      for (let i = 0; i < 10; i += 1) {
        territoryBeams[i].visible = p.showTerritoryCompare && i < Math.min(10, minPlanted);
      }

      // Smooth camera transition by preset + gentle user orbit
      if (p.cameraPreset === "compare") {
        targetCamPos.set(0, 7.6, 3.8);
        targetLookAt.set(0, 0.5, 0);
      } else if (p.cameraPreset === "territory") {
        targetCamPos.set(0, 9.2, 5.8);
        targetLookAt.set(0, 0.45, 0);
      } else {
        targetCamPos.set(p.mode === "demo" ? 0.5 : 0, 8.8, 10.2);
        targetLookAt.set(p.mode === "demo" ? 0.4 : 0, 0.5, 0);
      }

      // Apply user orbit offset around lookAt
      const offset = targetCamPos.clone().sub(targetLookAt);
      const spherical = new THREE.Spherical().setFromVector3(offset);
      spherical.theta += a.orbitYaw;
      spherical.phi = Math.max(0.22, Math.min(1.32, spherical.phi + a.orbitPitch));
      const finalPos = targetLookAt.clone().add(new THREE.Vector3().setFromSpherical(spherical));

      camera.position.lerp(finalPos, 0.08);
      currentLookAt.lerp(targetLookAt, 0.08);
      camera.lookAt(currentLookAt);

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      renderer.dispose();
    };
  }, []);

  return <div ref={containerRef} className="th-3d-canvas" />;
}
