import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { Kid, LotteryState } from "@smart-classroom/territory-core";

interface Lottery3DCanvasProps {
  kids: Kid[];
  lottery: LotteryState | null;
  spinning: boolean;
}

function makeCapsuleTexture(kid: Kid): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 160;
  c.height = 160;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = kid.color || "#ffe8a3";
  ctx.fillRect(0, 0, 160, 160);

  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.beginPath();
  ctx.arc(80, 80, 66, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = "900 30px 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#1e293b";
  ctx.fillText(kid.name.slice(0, 4), 80, 82);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 轻量化 60fps 3D 抽签舞台（去除慢速大尺寸 Emoji 贴图光栅化与高开销材质，切页瞬开 <16ms）
 */
export function Lottery3DCanvas({ kids, lottery, spinning }: Lottery3DCanvasProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ kids, lottery, spinning });
  stateRef.current = { kids, lottery, spinning };
  // 仅当名单内容真正变更时重建贴图，避免 16 位学生签到广播导致 WebGL 画布反复黑屏重建
  const kidsSig = kids
    .slice(0, 16)
    .map((k) => `${k.id}:${k.name}:${k.color}`)
    .join("|");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1e293b);

    const camera = new THREE.PerspectiveCamera(44, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 80);
    camera.position.set(0, 5.2, 12.6);
    camera.lookAt(0, 0.8, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfff5d6, 0x3b4d82, 1.25));
    const dir = new THREE.DirectionalLight(0xffffff, 0.95);
    dir.position.set(6, 12, 8);
    scene.add(dir);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(5.1, 0.14, 10, 48),
      new THREE.MeshLambertMaterial({ color: 0xffcf56, emissive: 0x7c4a03 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.3;
    scene.add(ring);

    const podium = new THREE.Mesh(
      new THREE.CylinderGeometry(5.2, 5.6, 0.35, 36),
      new THREE.MeshLambertMaterial({ color: 0x304169 })
    );
    podium.position.y = -0.5;
    scene.add(podium);

    const centerOrb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.95, 0),
      new THREE.MeshLambertMaterial({ color: 0xffb703, emissive: 0x92400e })
    );
    centerOrb.position.y = 1.1;
    scene.add(centerOrb);

    const carousel = new THREE.Group();
    scene.add(carousel);
    const sphereGeo = new THREE.SphereGeometry(0.66, 16, 12);
    const spheres: THREE.Mesh[] = [];
    const displayKids = stateRef.current.kids.slice(0, 16);
    const createdTextures: THREE.CanvasTexture[] = [];
    const createdMats: THREE.Material[] = [];
    displayKids.forEach((kid, idx) => {
      const tex = makeCapsuleTexture(kid);
      createdTextures.push(tex);
      const mat = new THREE.MeshLambertMaterial({ map: tex });
      createdMats.push(mat);
      const m = new THREE.Mesh(sphereGeo, mat);
      const angle = (idx / Math.max(1, displayKids.length)) * Math.PI * 2;
      m.position.set(Math.cos(angle) * 4.5, 1.0, Math.sin(angle) * 4.5);
      carousel.add(m);
      spheres.push(m);
    });

    const ro = new ResizeObserver(() => {
      if (!el) return;
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);

    let raf = 0;
    let speed = 0.009;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = performance.now() * 0.001;
      const s = stateRef.current;
      const targetSpeed = s.spinning ? 0.14 : 0.009;
      speed += (targetSpeed - speed) * 0.08;
      carousel.rotation.y += speed;
      centerOrb.rotation.y += speed * 2.2;
      centerOrb.position.y = 1.1 + Math.sin(t * 3) * 0.2;
      spheres.forEach((m, i) => {
        m.position.y = 1.05 + Math.sin(t * (s.spinning ? 8 : 2.4) + i * 0.65) * (s.spinning ? 0.52 : 0.2);
        m.lookAt(camera.position);
      });
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      sphereGeo.dispose();
      ring.geometry.dispose();
      podium.geometry.dispose();
      centerOrb.geometry.dispose();
      createdTextures.forEach((tx) => tx.dispose());
      createdMats.forEach((mt) => mt.dispose());
      renderer.dispose();
    };
  }, [kidsSig]);

  return <div ref={ref} className="th-lottery-canvas" />;
}
