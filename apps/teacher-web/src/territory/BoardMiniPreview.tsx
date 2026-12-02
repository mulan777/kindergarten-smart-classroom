import { findKid, plantedOf, stickOf, type Kid, type MatchState } from "@smart-classroom/territory-core";

interface BoardMiniPreviewProps {
  match: MatchState;
  kids: Kid[];
  showHeader?: boolean;
}

/**
 * 1:1 真实孔位微缩底板（精确渲染每个孩子在 2×10 或 1×10 格子里插的真实坐标 + 分界木棍 7 槽 + 左右木盘余量）
 * 同时服务于：
 * 1. 教师监控页 8 块实时镜像卡
 * 2. 交流评价页“多块底板操作结果同屏展览对比墙”（教材 P79）
 */
export function BoardMiniPreview({ match, kids, showHeader = false }: BoardMiniPreviewProps) {
  const k0 = findKid({ kids }, match.sides[0].kidId);
  const k1 = findKid({ kids }, match.sides[1].kidId);
  const pegs = match.config.pegsPerSide;
  const rows = pegs > 10 ? 2 : 1;
  const c0 = match.sides[0].color;
  const c1 = match.sides[1].color;
  const p0 = plantedOf(match.sides[0]);
  const p1 = plantedOf(match.sides[1]);

  return (
    <div className="th-real-miniboard">
      {showHeader && (
        <div className="th-rmb-players">
          <span className={`p-tag ${c0}`}>
            👈 {k0 ? `${k0.animal}${k0.name}` : "左席"} ({p0}格)
          </span>
          {match.rollerValue != null && (
            <span className="roll-pill">
              {match.config.roller === "spinner" ? "🎡" : "🎲"} {match.rollerValue}
            </span>
          )}
          <span className={`p-tag ${c1}`}>
            ({p1}格) {k1 ? `${k1.animal}${k1.name}` : "右席"} 👉
          </span>
        </div>
      )}

      <div className="th-rmb-body">
        {/* 左侧木盘缩略 */}
        <div className={`th-rmb-dish ${c0}`} title="左边木盘剩余插钉">
          <span className="cnt">{match.sides[0].dishCount}</span>
          <span className="lbl">左盘</span>
        </div>

        {/* 中央真实孔位底卡5 */}
        <div className="th-rmb-card">
          {/* 上区地盘 (side 1, 右席小朋友) */}
          <div className={`th-rmb-terr border-${c1}`}>
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="th-rmb-row">
                {Array.from({ length: 10 }, (_, col) => {
                  // 与 3D 视图一致：上方远排为 row 1，靠近木棍为 row 0
                  const actualRow = rows === 2 ? 1 - r : 0;
                  const idx = actualRow * 10 + col;
                  const filled = Boolean(match.sides[1].holes[idx]);
                  return <span key={col} className={`hcell ${filled ? `on ${c1}` : ""}`} />;
                })}
              </div>
            ))}
          </div>

          {/* 中央木棍比对区 (7 槽) */}
          <div className="th-rmb-compare">
            <div className="srow">
              {match.sides[1].stickSlots.map((on, i) => (
                <span key={i} className={`scell ${on ? `on ${c1}` : ""}`} />
              ))}
            </div>
            <div className="wood-bar" />
            <div className="srow">
              {match.sides[0].stickSlots.map((on, i) => (
                <span key={i} className={`scell ${on ? `on ${c0}` : ""}`} />
              ))}
            </div>
          </div>

          {/* 下区地盘 (side 0, 左席小朋友) */}
          <div className={`th-rmb-terr border-${c0}`}>
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="th-rmb-row">
                {Array.from({ length: 10 }, (_, col) => {
                  const idx = r * 10 + col;
                  const filled = Boolean(match.sides[0].holes[idx]);
                  return <span key={col} className={`hcell ${filled ? `on ${c0}` : ""}`} />;
                })}
              </div>
            ))}
          </div>
        </div>

        {/* 右侧木盘缩略 */}
        <div className={`th-rmb-dish ${c1}`} title="右边木盘剩余插钉">
          <span className="cnt">{match.sides[1].dishCount}</span>
          <span className="lbl">右盘</span>
        </div>
      </div>

      {!showHeader && (
        <div className="th-rmb-foot-names">
          <span>👈 {k0 ? `${k0.animal}${k0.name}` : "待入座"}</span>
          <span>
            木棍 {stickOf(match.sides[0])}:{stickOf(match.sides[1])}
          </span>
          <span>{k1 ? `${k1.animal}${k1.name}` : "待入座"} 👉</span>
        </div>
      )}
    </div>
  );
}
