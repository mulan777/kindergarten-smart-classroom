import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  buildReport,
  findKid,
  plantedOf,
  type LessonState
} from "@smart-classroom/territory-core";
import { teacherSound } from "./sound";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

const STAIR_COLORS = [0xff6b6b, 0xff922b, 0xfcc419, 0x51cf66, 0x339af0, 0x845ef7, 0xf06595];

interface FinaleStageProps {
  lesson: LessonState;
  readOnly?: boolean;
}

function makeNumberPlateTexture(num: number, hex: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 160;
  c.height = 160;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(0, 0, 160, 160);
  ctx.strokeStyle = `#${hex.toString(16).padStart(6, "0")}`;
  ctx.lineWidth = 14;
  ctx.strokeRect(8, 8, 144, 144);
  ctx.fillStyle = "#1e293b";
  ctx.font = "900 96px 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(num), 80, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 环节 ⑧：总结升华
 * - 默认主画面：《🌈 森林合作荣誉墙 & 生活小约定》（1~2分钟利落温馨收尾，不排输赢名次！）
 * - 可选开关：《🧱 3D 互动 1～7 数字阶梯塔》（老师看课堂剩余时间自由决定讲或不讲！）
 * - 附：课后数据报告查看与 Excel(CSV) 导出
 */
export function FinaleStage({ lesson, readOnly = false }: FinaleStageProps) {
  const [viewMode, setViewMode] = useState<"honor" | "stairs" | "report">("honor");
  const [unlockedStep, setUnlockedStep] = useState<number>(7);
  const [comparePair, setComparePair] = useState<[number, number]>([7, 5]);
  const growTimersRef = useRef<number[]>([]);

  function clearGrowTimers() {
    for (const id of growTimersRef.current) window.clearTimeout(id);
    growTimersRef.current = [];
  }

  useEffect(() => {
    return () => clearGrowTimers();
  }, []);

  const summary = useMemo(() => {
    const all = [
      ...(lesson.currentGame === 1 ? Object.values(lesson.matches) : lesson.archive.game1),
      ...(lesson.currentGame === 2 ? Object.values(lesson.matches) : lesson.archive.game2)
    ];
    let totalPlanted = 0;
    let totalRounds = 0;
    let tieRounds = 0;
    let directRounds = 0;
    for (const m of all) {
      totalPlanted += plantedOf(m.sides[0]) + plantedOf(m.sides[1]);
      totalRounds += m.rounds.length;
      for (const r of m.rounds) {
        if (r.outcome === "tie") tieRounds += 1;
        if (r.directCompare) directRounds += 1;
      }
    }
    return { totalPlanted, totalRounds, tieRounds, directRounds };
  }, [lesson]);

  const reportRows = useMemo(() => buildReport(lesson), [lesson]);

  // === 课后评估报告页 ===
  if (viewMode === "report" && !readOnly) {
    return (
      <div className="th-report-wrap">
        <div className="th-report-head">
          <div className="th-tabs">
            <button type="button" className="th-chip" onClick={() => setViewMode("honor")}>
              🌈 合作荣誉墙（结课主画面）
            </button>
            <button type="button" className="th-chip" onClick={() => setViewMode("stairs")}>
              🧱 3D《1～7数字阶梯塔》（选讲）
            </button>
            <button type="button" className="th-chip active">
              📊 课后数据报告
            </button>
          </div>
          <a className="th-btn-go" href={`${API_BASE}/territory/report.csv`} download="占地盘课堂报告.csv">
            📥 导出 Excel (CSV)
          </a>
        </div>

        <div className="th-table-box">
          <table className="th-table">
            <thead>
              <tr>
                <th>小朋友</th>
                <th>第一局（骰子1–6）</th>
                <th>第二局（转盘1–7）</th>
                <th>按数取物（吻合/偏差）</th>
                <th>比较操作（正确/偏差）</th>
                <th>🌟 直接看数比大小</th>
                <th>求助</th>
              </tr>
            </thead>
            <tbody>
              {reportRows.map((r) => {
                const g1 = r.games.find((g) => g.gameNo === 1);
                const g2 = r.games.find((g) => g.gameNo === 2);
                return (
                  <tr key={r.kidId} className={r.takeWrong >= 2 || r.judgeWrong >= 2 ? "attn" : ""}>
                    <td>
                      <span className="em">{r.animal}</span> <b>{r.name}</b>
                    </td>
                    <td>
                      {g1 ? (
                        <span>
                          vs {findKid(lesson, g1.opponentId)?.name ?? "-"} · <b>{g1.myPlanted}:{g1.opponentPlanted}</b>
                        </span>
                      ) : (
                        <span className="muted">未记录</span>
                      )}
                    </td>
                    <td>
                      {g2 ? (
                        <span>
                          vs {findKid(lesson, g2.opponentId)?.name ?? "-"} · <b>{g2.myPlanted}:{g2.opponentPlanted}</b>
                        </span>
                      ) : (
                        <span className="muted">未记录</span>
                      )}
                    </td>
                    <td>
                      {r.takeCorrect + r.takeWrong > 0 ? (
                        <span>
                          <b className="ok">{r.takeCorrect}</b> / <b className={r.takeWrong > 0 ? "warn" : ""}>{r.takeWrong}</b>
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>
                      {r.judgeCorrect + r.judgeWrong > 0 ? (
                        <span>
                          <b className="ok">{r.judgeCorrect}</b> / <b className={r.judgeWrong > 0 ? "warn" : ""}>{r.judgeWrong}</b>
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>{r.directCompareCount > 0 ? `🌟 ${r.directCompareCount} 轮` : "-"}</td>
                    <td>{r.helpCount > 0 ? `🙋 ${r.helpCount}` : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // === 可选拓展：3D 互动《1～7 数字阶梯塔》（老师看时间充裕时点开） ===
  if (viewMode === "stairs") {
    return (
      <Staircase3DView
        unlockedStep={unlockedStep}
        comparePair={comparePair}
        onGrowFromOne={() => {
          teacherSound.unlock();
          clearGrowTimers();
          setUnlockedStep(0);
          for (let i = 1; i <= 7; i += 1) {
            growTimersRef.current.push(
              window.setTimeout(() => {
                setUnlockedStep(i);
                teacherSound.sfxHolePlug(i);
              }, i * 380)
            );
          }
        }}
        onPickNumber={(n) => {
          clearGrowTimers();
          teacherSound.sfxPop(n);
          setUnlockedStep(7);
          setComparePair((prev) => [prev[1], n]);
        }}
        onPresetPair={(a, b) => {
          clearGrowTimers();
          teacherSound.sfxReveal();
          setUnlockedStep(7);
          setComparePair([a, b]);
        }}
        onBackHonor={() => {
          clearGrowTimers();
          setViewMode("honor");
        }}
        readOnly={readOnly}
      />
    );
  }

  // === 默认主画面：《森林合作荣誉墙 & 生活小约定》（随时可直接收尾下课，不排输赢名次！） ===
  return (
    <div className="th-honor-root">
      <div className="th-honor-card">
        <div className="th-honor-header">
          <div>
            <h1>🌈 派派和麦麦的森林合作勋章</h1>
            <p>今天大家都会看数字取插钉、一个对一个比多少，还能和好朋友、新朋友友好商量！</p>
          </div>
          {!readOnly && (
            <div className="th-hud-group">
              <button
                type="button"
                className="th-btn-hero small"
                onClick={() => {
                  teacherSound.sfxReveal();
                  setViewMode("stairs");
                }}
                title="时间充裕时可点此展开 3D 1-7 数字阶梯塔；时间不够直接用当前页收尾即可"
              >
                🧱 选讲拓展：3D《1～7 数字阶梯塔》
              </button>
              <button type="button" className="th-chip" onClick={() => setViewMode("report")}>
                📊 课后数据报告
              </button>
            </div>
          )}
        </div>

        <div className="th-honor-badges">
          <div className="th-hbadge green">
            <span className="icon">🌱</span>
            <div className="val">{summary.totalPlanted > 0 ? `${summary.totalPlanted} 颗` : "棒棒哒"}</div>
            <div className="lbl">全班精准种下果园插钉（按数取物小能手）</div>
          </div>
          <div className="th-hbadge amber">
            <span className="icon">🤝</span>
            <div className="val">{summary.totalRounds > 0 ? `${summary.totalRounds} 轮` : "友好合作"}</div>
            <div className="lbl">
              同伴协商比多少{summary.tieRounds > 0 ? `（含 ${summary.tieRounds} 次平局守规则收回重掷！）` : "（多者插孔、少者收回）"}
            </div>
          </div>
          <div className="th-hbadge blue">
            <span className="icon">🌟</span>
            <div className="val">1 ～ 7</div>
            <div className="lbl">不仅会排一排比多少，看着数字也能比大小啦！</div>
          </div>
        </div>

        {/* 16 位小朋友合作笑脸勋章环 */}
        <div className="th-honor-kids">
          {lesson.kids.filter((k) => k.present).map((k) => (
            <div key={k.id} className="th-hkid-pill" style={{ background: k.color }}>
              <span className="em">{k.animal}</span>
              <span className="nm">{k.name}</span>
              <span className="medal">🏅</span>
            </div>
          ))}
        </div>

        {/* 生活延伸约定 */}
        <div className="th-life-bridge">
          <span>🏡 <b>回家和爸爸妈妈玩一玩：</b>分水果、摆碗筷、搭积木的时候，不争不抢先商量，排成两排<b>一个对一个比多少</b>！</span>
          {!readOnly && (
            <button
              type="button"
              className="th-btn-go"
              onClick={() => {
                teacherSound.sfxFanfare();
                teacherSound.speakKeys(["final_done"]);
              }}
            >
              🎉 颁发全班合作勋章
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Staircase3DView({
  unlockedStep,
  comparePair,
  onGrowFromOne,
  onPickNumber,
  onPresetPair,
  onBackHonor,
  readOnly
}: {
  unlockedStep: number;
  comparePair: [number, number];
  onGrowFromOne: () => void;
  onPickNumber: (n: number) => void;
  onPresetPair: (a: number, b: number) => void;
  onBackHonor: () => void;
  readOnly: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ unlockedStep, comparePair });
  stateRef.current = { unlockedStep, comparePair };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdaf3ff);

    const camera = new THREE.PerspectiveCamera(38, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 80);
    camera.position.set(0, 4.9, 12.6);
    camera.lookAt(0, 2.1, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.4));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfffef2, 0x67b850, 1.2));
    const dir = new THREE.DirectionalLight(0xffffff, 0.85);
    dir.position.set(5, 12, 8);
    scene.add(dir);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(28, 16),
      new THREE.MeshLambertMaterial({ color: 0x86cf6e })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    // 1..7 七座彩色插钉阶梯塔
    const columns: Array<{ group: THREE.Group; blocks: THREE.Mesh[]; mats: THREE.MeshLambertMaterial[] }> = [];
    const blockGeo = new THREE.CylinderGeometry(0.42, 0.44, 0.52, 20);

    for (let n = 1; n <= 7; n += 1) {
      const colGroup = new THREE.Group();
      const x = -4.8 + (n - 1) * 1.6;
      colGroup.position.set(x, 0, 0);

      // 数字底座牌
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(1.18, 0.24, 1.18),
        new THREE.MeshLambertMaterial({ color: 0xc98a4b })
      );
      plate.position.y = 0.12;
      const numTile = new THREE.Mesh(
        new THREE.PlaneGeometry(0.95, 0.95),
        new THREE.MeshBasicMaterial({ map: makeNumberPlateTexture(n, STAIR_COLORS[n - 1]) })
      );
      numTile.rotation.x = -Math.PI / 2;
      numTile.position.set(0, 0.25, 0.72);
      colGroup.add(plate, numTile);

      const blocks: THREE.Mesh[] = [];
      const mats: THREE.MeshLambertMaterial[] = [];
      for (let k = 0; k < n; k += 1) {
        const mat = new THREE.MeshLambertMaterial({ color: STAIR_COLORS[n - 1], emissive: 0x000000 });
        const b = new THREE.Mesh(blockGeo, mat);
        b.position.y = 0.52 + k * 0.58;
        colGroup.add(b);
        blocks.push(b);
        mats.push(mat);
      }

      scene.add(colGroup);
      columns.push({ group: colGroup, blocks, mats });
    }

    const ro = new ResizeObserver(() => {
      if (!el) return;
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = performance.now() * 0.001;
      const { unlockedStep: us, comparePair: cp } = stateRef.current;
      const minC = Math.min(cp[0], cp[1]);
      const maxC = Math.max(cp[0], cp[1]);

      columns.forEach((col, idx) => {
        const n = idx + 1;
        const vis = n <= us;
        const targetScale = vis ? 1 : 0.001;
        col.group.scale.y = THREE.MathUtils.lerp(col.group.scale.y, targetScale, 0.18);
        col.group.visible = col.group.scale.y > 0.02;

        const isSelected = cp[0] === n || cp[1] === n;
        col.mats.forEach((m, k) => {
          // 如果当前选了两个数对比，高出来的那几层台阶跳动发光！
          const isExtraLayer = isSelected && n === maxC && cp[0] !== cp[1] && k >= minC;
          m.emissive.setHex(isExtraLayer ? 0x5c3800 : isSelected ? 0x222222 : 0x000000);
          col.blocks[k].position.y = 0.52 + k * 0.58 + (isExtraLayer ? Math.abs(Math.sin(t * 6 + k)) * 0.12 : 0);
        });
      });

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      blockGeo.dispose();
      renderer.dispose();
    };
  }, []);

  const [a, b] = comparePair;
  const diff = Math.abs(a - b);

  return (
    <div className="th-stage-full">
      <div ref={ref} className="t-3d-canvas-wrap" />

      <div className="th-3d-hud-top">
        <div className="th-demo-banner">
          🧱 <b>发现 1～7 数字阶梯的秘密：</b>每往右走一步，插钉就<b>多 1 颗</b>！现在比一比{" "}
          <b>{a}</b> 和 <b>{b}</b> →{" "}
          {a === b ? "一样高！" : `${Math.max(a, b)} 更高，多出了发光的 ${diff} 颗！`}
        </div>
      </div>

      {!readOnly && (
        <div className="th-3d-hud-bottom">
          <div className="th-hud-group">
            <button type="button" className="th-btn-go" onClick={onGrowFromOne}>
              ✨ 从 1 到 7 逐级长高
            </button>
            <button type="button" className="th-chip" onClick={() => onPresetPair(5, 4)}>
              5 和 4
            </button>
            <button type="button" className="th-chip" onClick={() => onPresetPair(7, 5)}>
              7 和 5
            </button>
            <button type="button" className="th-chip" onClick={() => onPresetPair(7, 3)}>
              7 和 3
            </button>
          </div>

          <div className="th-hud-group">
            <span style={{ fontWeight: 900, fontSize: 14 }}>点任意两个数字比高度：</span>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <button
                key={n}
                type="button"
                className={`th-num-dot ${a === n || b === n ? "armed" : ""}`}
                onClick={() => onPickNumber(n)}
              >
                {n}
              </button>
            ))}
          </div>

          <div className="th-hud-group">
            <button type="button" className="th-btn-hero small" onClick={onBackHonor}>
              ↩ 返回合作荣誉墙（结课）
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
