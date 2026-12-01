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
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = kid.color || "#ffe8a3";
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = "92px 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(kid.animal, 128, 105);

  ctx.font = "900 34px 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = "#2b211c";
  ctx.fillText(kid.name.slice(0, 5), 128, 190);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 3D 抽签转盘舞台：16个孩子变成发光动物球绕舞台旋转，抽签时加速飞舞！
 */
export function Lottery3DCanvas({ kids, lottery, spinning }: Lottery3DCanvasProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ kids, lottery, spinning });
  stateRef.current = { kids, lottery, spinning };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1f2a44);

    const camera = new THREE.PerspectiveCamera(44, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 100);
    camera.position.set(0, 5.2, 12.6);
    camera.lookAt(0, 0.8, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfff5d6, 0x3b4d82, 1.1));
    const dir = new THREE.DirectionalLight(0xffffff, 1.25);
    dir.position.set(6, 12, 8);
    scene.add(dir);

    // Glowing golden stage ring
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(5.1, 0.14, 14, 64),
      new THREE.MeshStandardMaterial({ color: 0xffcf56, emissive: 0xd97706, emissiveIntensity: 0.45, roughness: 0.25 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.3;
    scene.add(ring);

    const podium = new THREE.Mesh(
      new THREE.CylinderGeometry(5.2, 5.6, 0.35, 48),
      new THREE.MeshStandardMaterial({ color: 0x304169, roughness: 0.65 })
    );
    podium.position.y = -0.5;
    scene.add(podium);

    // Center glowing star emblem
    const centerOrb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.95, 0),
      new THREE.MeshStandardMaterial({ color: 0xffb703, emissive: 0xf59e0b, emissiveIntensity: 0.6, roughness: 0.2 })
    );
    centerOrb.position.y = 1.1;
    scene.add(centerOrb);

    // 16 kid spheres orbiting
    const carousel = new THREE.Group();
    scene.add(carousel);
    const spheres: THREE.Mesh[] = [];
    const displayKids = kids.slice(0, 16);
    displayKids.forEach((kid, idx) => {
      const mat = new THREE.MeshStandardMaterial({
        map: makeCapsuleTexture(kid),
        roughness: 0.35,
        metalness: 0.08
      });
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.68, 24, 18), mat);
      const angle = (idx / Math.max(1, displayKids.length)) * Math.PI * 2;
      m.position.set(Math.cos(angle) * 4.5, 1.0, Math.sin(angle) * 4.5);
      carousel.add(m);
      spheres.push(m);
    });

    // Sparkle confetti particles
    const starCount = 140;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 18;
      positions[i * 3 + 1] = Math.random() * 8 - 0.5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 14;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xffe066, size: 0.16, transparent: true, opacity: 0.85 })
    );
    scene.add(stars);

    const ro = new ResizeObserver(() => {
      if (!el) return;
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);

    let raf = 0;
    let speed = 0.008;

    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = performance.now() * 0.001;
      const s = stateRef.current;

      const targetSpeed = s.spinning ? 0.13 : 0.008;
      speed += (targetSpeed - speed) * 0.08;
      carousel.rotation.y += speed;
      centerOrb.rotation.y += speed * 2.2;
      centerOrb.position.y = 1.1 + Math.sin(t * 3) * 0.2;
      stars.rotation.y -= 0.0018;

      spheres.forEach((m, i) => {
        m.position.y = 1.05 + Math.sin(t * (s.spinning ? 8 : 2.4) + i * 0.65) * (s.spinning ? 0.55 : 0.22);
        // Face outward slightly toward camera
        m.lookAt(camera.position);
      });

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
    };
  }, [kids]);

  return <div ref={ref} className="th-lottery-canvas" />;
}
