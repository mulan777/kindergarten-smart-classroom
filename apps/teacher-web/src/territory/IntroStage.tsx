import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { teacherSound } from "./sound";

interface IntroStageProps {
  pegsPerSide: number;
  onNextToDemo: () => void;
  readOnly?: boolean;
}

type IntroBeat = 0 | 1 | 2;
type FocusProp = "all" | "board" | "dishes" | "dice";

function buildStoryHedgehog(isPaipai: boolean): THREE.Group {
  const g = new THREE.Group();
  const spineMat = new THREE.MeshLambertMaterial({ color: isPaipai ? 0x6d4c3d : 0x8a583b });
  const faceMat = new THREE.MeshLambertMaterial({ color: 0xf9e2c7 });
  const darkMat = new THREE.MeshBasicMaterial({ color: 0x241914 });

  const sh = new THREE.Mesh(
    new THREE.CircleGeometry(0.85, 20),
    new THREE.MeshBasicMaterial({ color: 0x1e3514, transparent: true, opacity: 0.22 })
  );
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.02;
  g.add(sh);

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 14), spineMat);
  body.scale.set(1.06, 0.92, 1.12);
  body.position.set(0, 0.68, -0.06);
  g.add(body);

  const coneGeo = new THREE.ConeGeometry(0.18, 0.38, 6);
  for (const [x, y, z, rx, rz] of [
    [0, 1.36, -0.1, -0.2, 0],
    [-0.4, 1.24, -0.2, -0.3, 0.45],
    [0.4, 1.24, -0.2, -0.3, -0.45],
    [-0.58, 0.94, -0.22, -0.2, 0.82],
    [0.58, 0.94, -0.22, -0.2, -0.82]
  ]) {
    const c = new THREE.Mesh(coneGeo, spineMat);
    c.position.set(x, y, z);
    c.rotation.set(rx, 0, rz);
    g.add(c);
  }

  const face = new THREE.Mesh(new THREE.SphereGeometry(0.58, 16, 14), faceMat);
  face.scale.set(1, 0.88, 0.95);
  face.position.set(0, 0.62, 0.42);
  g.add(face);

  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 10), darkMat);
    eye.position.set(sx * 0.22, 0.72, 0.88);
    g.add(eye);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 10), darkMat);
  nose.position.set(0, 0.58, 0.98);
  g.add(nose);

  if (isPaipai) {
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.46, 0.1, 8, 18),
      new THREE.MeshLambertMaterial({ color: 0xef4444 })
    );
    scarf.rotation.x = Math.PI / 2;
    scarf.position.set(0, 0.28, 0.16);
    g.add(scarf);
  } else {
    const bow = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 10, 8),
      new THREE.MeshLambertMaterial({ color: 0xf472b6 })
    );
    bow.scale.set(1.75, 0.8, 0.6);
    bow.position.set(0.3, 1.18, 0.36);
    g.add(bow);
  }
  return g;
}

function makeBigSixDiceFace(num: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 192;
  c.height = 192;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fffdf5";
  ctx.fillRect(0, 0, 192, 192);
  ctx.strokeStyle = "#d99b43";
  ctx.lineWidth = 12;
  ctx.strokeRect(8, 8, 176, 176);
  ctx.fillStyle = num === 1 || num === 4 ? "#dc2626" : "#1e293b";
  ctx.font = "900 118px 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(num), 96, 100);
  if (num === 6) ctx.fillRect(62, 152, 68, 9);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 环节 ①：情境开场《派派和麦麦分果园》
 * 3 幕课堂导入（故事冲突 -> 认识底板/插钉盘/数字骰子三件宝贝 -> 邀请小嘉宾上台示范）
 */
export function IntroStage({ pegsPerSide, onNextToDemo, readOnly = false }: IntroStageProps) {
  const [beat, setBeat] = useState<IntroBeat>(0);
  const [focusProp, setFocusProp] = useState<FocusProp>("all");
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ beat, focusProp });
  stateRef.current = { beat, focusProp };

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xd5f2ff);

    const camera = new THREE.PerspectiveCamera(38, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 80);
    camera.position.set(0, 5.2, 11.4);
    camera.lookAt(0, 1.0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.4));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfffef0, 0x67b850, 1.2));
    const sun = new THREE.DirectionalLight(0xfff3d1, 0.9);
    sun.position.set(6, 12, 8);
    scene.add(sun);

    // 阳光草地小山丘
    const hill = new THREE.Mesh(
      new THREE.CylinderGeometry(13, 15, 1.2, 40),
      new THREE.MeshLambertMaterial({ color: 0x7ecf63 })
    );
    hill.position.y = -0.6;
    scene.add(hill);

    // 背景两棵可爱果树
    for (const [tx, tz, fruitHex] of [
      [-6.5, -3.2, 0xef4444],
      [6.5, -3.2, 0xf59f00]
    ] as const) {
      const tree = new THREE.Group();
      tree.position.set(tx, 0, tz);
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.38, 1.8, 10),
        new THREE.MeshLambertMaterial({ color: 0x8b5a2b })
      );
      trunk.position.y = 0.9;
      const crown = new THREE.Mesh(
        new THREE.SphereGeometry(1.45, 14, 12),
        new THREE.MeshLambertMaterial({ color: 0x43a047 })
      );
      crown.position.y = 2.4;
      tree.add(trunk, crown);
      for (const [fx, fy, fz] of [
        [-0.55, 2.3, 1.15],
        [0.48, 2.7, 1.05],
        [0.0, 1.95, 1.28]
      ]) {
        const fr = new THREE.Mesh(
          new THREE.SphereGeometry(0.18, 10, 8),
          new THREE.MeshLambertMaterial({ color: fruitHex })
        );
        fr.position.set(fx, fy, fz);
        tree.add(fr);
      }
      scene.add(tree);
    }

    // 派派（左）和麦麦（右）主角
    const paipai = buildStoryHedgehog(true);
    paipai.position.set(-2.9, 0, 0.8);
    paipai.rotation.y = 0.55;
    scene.add(paipai);

    const maimai = buildStoryHedgehog(false);
    maimai.position.set(2.9, 0, 0.8);
    maimai.rotation.y = -0.55;
    scene.add(maimai);

    // 第二幕飞入展示的三件宝贝：中央底板 + 左右插钉木盘 + 顶部数字骰子碟
    const propsGroup = new THREE.Group();
    scene.add(propsGroup);

    const boardProp = new THREE.Group();
    const wood = new THREE.Mesh(
      new THREE.BoxGeometry(4.6, 0.24, 3.0),
      new THREE.MeshLambertMaterial({ color: 0xc98a4b })
    );
    wood.position.y = 0.12;
    const card = new THREE.Mesh(
      new THREE.BoxGeometry(4.25, 0.06, 2.68),
      new THREE.MeshLambertMaterial({ color: 0xfef9ea })
    );
    card.position.y = 0.26;
    const stick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 4.0, 12),
      new THREE.MeshLambertMaterial({ color: 0x94521a })
    );
    stick.rotation.z = Math.PI / 2;
    stick.position.y = 0.34;
    boardProp.add(wood, card, stick);
    propsGroup.add(boardProp);

    const dishesProp = new THREE.Group();
    for (const [dx, hex] of [
      [-3.45, 0xe53935],
      [3.45, 0xf59f00]
    ] as const) {
      const d = new THREE.Group();
      d.position.set(dx, 0, 0.2);
      const bowl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 0.82, 0.2, 24),
        new THREE.MeshLambertMaterial({ color: 0xf4dca8 })
      );
      bowl.position.y = 0.1;
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(0.9, 0.06, 8, 24),
        new THREE.MeshLambertMaterial({ color: hex })
      );
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.2;
      d.add(bowl, rim);
      for (let i = 0; i < 7; i += 1) {
        const a = (i / 7) * Math.PI * 2;
        const p = new THREE.Mesh(
          new THREE.SphereGeometry(0.17, 10, 8),
          new THREE.MeshLambertMaterial({ color: hex })
        );
        p.position.set(i === 0 ? 0 : Math.cos(a) * 0.46, 0.28, i === 0 ? 0 : Math.sin(a) * 0.46);
        d.add(p);
      }
      dishesProp.add(d);
    }
    propsGroup.add(dishesProp);

    const diceProp = new THREE.Group();
    diceProp.position.set(0, 0, -2.35);
    const saucer = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.85, 0.18, 24),
      new THREE.MeshLambertMaterial({ color: 0xfff8eb })
    );
    saucer.position.y = 0.09;
    const diceMats = [2, 5, 1, 6, 3, 4].map(
      (n) => new THREE.MeshLambertMaterial({ map: makeBigSixDiceFace(n) })
    );
    const diceCube = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.92, 0.92), diceMats);
    diceCube.position.y = 0.68;
    diceProp.add(saucer, diceCube);
    propsGroup.add(diceProp);

    const ro = new ResizeObserver(() => {
      if (!el) return;
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);

    let raf = 0;
    const targetCam = new THREE.Vector3(0, 5.2, 11.4);
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = performance.now() * 0.001;
      const { beat: b, focusProp: fp } = stateRef.current;

      // 主角欢快弹跳与朝向
      const targetX0 = b === 0 ? -2.2 : -5.1;
      const targetX1 = b === 0 ? 2.2 : 5.1;
      paipai.position.x = THREE.MathUtils.lerp(paipai.position.x, targetX0, 0.08);
      maimai.position.x = THREE.MathUtils.lerp(maimai.position.x, targetX1, 0.08);
      paipai.position.y = Math.abs(Math.sin(t * 3.4)) * (b === 2 ? 0.42 : 0.18);
      maimai.position.y = Math.abs(Math.sin(t * 3.4 + 1.2)) * (b === 2 ? 0.42 : 0.18);

      // 三件宝贝在第2、3幕登场
      const showProps = b >= 1;
      const targetScale = showProps ? 1 : 0.001;
      propsGroup.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.12);
      propsGroup.visible = propsGroup.scale.x > 0.02;

      boardProp.position.y = fp === "board" ? 0.25 + Math.abs(Math.sin(t * 5)) * 0.25 : 0;
      dishesProp.position.y = fp === "dishes" ? 0.25 + Math.abs(Math.sin(t * 5)) * 0.25 : 0;
      diceProp.position.y = fp === "dice" ? 0.25 + Math.abs(Math.sin(t * 5)) * 0.25 : 0;
      diceCube.rotation.y = t * 0.9;
      diceCube.rotation.x = Math.sin(t * 0.7) * 0.35;

      if (b === 0) targetCam.set(0, 4.4, 10.2);
      else targetCam.set(0, 6.8, 9.6);
      camera.position.lerp(targetCam, 0.07);
      camera.lookAt(0, 0.75, -0.2);

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
    };
  }, []);

  function speakStoryBeat(nextBeat: IntroBeat) {
    teacherSound.unlock();
    setBeat(nextBeat);
    setFocusProp("all");
    if (nextBeat === 0) {
      teacherSound.speakText("派派和麦麦来到森林果园，他们都想种大大的地盘，怎样分才公平又不吵架呢？");
    } else if (nextBeat === 1) {
      teacherSound.sfxReveal();
      teacherSound.speakText("看！这里有分界长木棍底板、两盘插钉，还有一个数字骰子！");
    } else {
      teacherSound.sfxFanfare();
      teacherSound.speakText("这个游戏名字叫占地盘，谁愿意上来代表派派，和老师先玩一次呀？");
    }
  }

  return (
    <div className="th-stage-full">
      <div ref={canvasRef} className="t-3d-canvas-wrap" />

      {/* 顶部情境故事标题与对话泡泡 */}
      <div className="th-3d-hud-top">
        <div className="th-intro-step-pills">
          <button
            type="button"
            className={`th-chip ${beat === 0 ? "active" : ""}`}
            onClick={() => !readOnly && speakStoryBeat(0)}
          >
            🌟 第一幕：森林果园遇到难题
          </button>
          <button
            type="button"
            className={`th-chip ${beat === 1 ? "active" : ""}`}
            onClick={() => !readOnly && speakStoryBeat(1)}
          >
            🎁 第二幕：认识三件游戏宝贝
          </button>
          <button
            type="button"
            className={`th-chip ${beat === 2 ? "active" : ""}`}
            onClick={() => !readOnly && speakStoryBeat(2)}
          >
            🙋 第三幕：请小嘉宾上台试玩
          </button>
        </div>

        {beat === 0 && (
          <div className="th-story-card">
            <div className="story-bubbles">
              <span className="b-red">🦔 派派：“我想种大大的红果果地盘！”</span>
              <span className="b-yellow">🦔 麦麦：“我也想种大大的黄果果地盘！”</span>
            </div>
            <div className="story-question">
              💬 提问小朋友：两个好朋友都想要大地盘，怎样<b>不争不抢、公平又开心</b>地分果园呢？
            </div>
          </div>
        )}

        {beat === 1 && (
          <div className="th-story-card">
            <div className="story-question">
              ✨ 派派和麦麦带来了一个好玩的游戏叫<b>《占地盘》</b>！点一点看看有哪些宝贝：
            </div>
            <div className="th-prop-cards">
              <button
                type="button"
                className={`th-prop-btn ${focusProp === "board" ? "on" : ""}`}
                onClick={() => {
                  teacherSound.sfxPop(1);
                  setFocusProp("board");
                  teacherSound.speakText(`中间有分界长木棍，上下两块地盘各有${pegsPerSide}个插孔`);
                }}
              >
                🪵 <b>底板与分界长木棍</b>
                <small>沿红旗起点一个对一个排开</small>
              </button>
              <button
                type="button"
                className={`th-prop-btn ${focusProp === "dishes" ? "on" : ""}`}
                onClick={() => {
                  teacherSound.sfxPop(3);
                  setFocusProp("dishes");
                  teacherSound.speakText(`左右两边各有一盘插钉，每人${pegsPerSide}颗`);
                }}
              >
                🔴🟡 <b>左右两盘插钉（各{pegsPerSide}颗）</b>
                <small>从旁边拿出来，输了也要收回去</small>
              </button>
              <button
                type="button"
                className={`th-prop-btn ${focusProp === "dice" ? "on" : ""}`}
                onClick={() => {
                  teacherSound.sfxPop(5);
                  setFocusProp("dice");
                  teacherSound.speakText("共用的1到6数字骰子，商量好谁先掷，掷到几就拿几颗钉");
                }}
              >
                🎲 <b>1–6 数字骰子与小碟</b>
                <small>自己商量先后，看数字拿插钉</small>
              </button>
            </div>
          </div>
        )}

        {beat === 2 && (
          <div className="th-story-card">
            <div className="story-question big">
              🦔 派派和麦麦问大家：<b>“这个游戏要两个人合作玩，你们谁愿意上来代表派派或麦麦，和老师先玩一次呀？”</b>
            </div>
          </div>
        )}
      </div>

      {/* 底部推进控制栏 */}
      {!readOnly && (
        <div className="th-3d-hud-bottom">
          <div className="th-hud-group">
            <button type="button" className="th-chip" onClick={() => speakStoryBeat(beat)}>
              🔊 播报本幕语音
            </button>
          </div>

          <div className="th-hud-group">
            {beat < 2 ? (
              <button
                type="button"
                className="th-btn-hero"
                onClick={() => speakStoryBeat((beat + 1) as IntroBeat)}
              >
                {beat === 0 ? "下一幕：请出游戏宝贝 🎁 →" : "下一幕：邀请小嘉宾上台 🙋 →"}
              </button>
            ) : (
              <button
                type="button"
                className="th-btn-go"
                onClick={() => {
                  teacherSound.sfxFanfare();
                  onNextToDemo();
                }}
              >
                🎬 请小嘉宾上台 · 进入 3D 师生示范 →
              </button>
            )}
          </div>

          <div className="th-hud-group">
            <button type="button" className="th-chip" onClick={onNextToDemo}>
              直接去示范台 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
