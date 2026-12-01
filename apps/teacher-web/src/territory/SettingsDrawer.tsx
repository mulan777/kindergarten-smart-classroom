import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { Kid, LessonState } from "@smart-classroom/territory-core";

interface SettingsDrawerProps {
  lesson: LessonState;
  onSave: (patch: { kids?: Kid[]; pegsPerSide?: number }) => void;
  onReset: (keepKids: boolean) => void;
  onClose: () => void;
}

export function SettingsDrawer({ lesson, onSave, onReset, onClose }: SettingsDrawerProps) {
  const [kids, setKids] = useState<Kid[]>(() => structuredClone(lesson.kids));
  const [pegs, setPegs] = useState<number>(lesson.pegsPerSide);
  const [bulkText, setBulkText] = useState("");
  const [qrUrl, setQrUrl] = useState("");

  const tabletUrl = `${window.location.origin}/kid`;
  const screenUrl = `${window.location.origin}/?screen=1`;

  useEffect(() => {
    void QRCode.toDataURL(tabletUrl, { width: 180, margin: 1 }).then(setQrUrl).catch(() => {});
  }, [tabletUrl]);

  function applyBulk() {
    const names = bulkText
      .split(/[\n,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) return;
    setKids((prev) =>
      prev.map((k, idx) => (names[idx] ? { ...k, name: names[idx].slice(0, 10) } : k))
    );
    setBulkText("");
  }

  return (
    <div className="th-modal-backdrop" onClick={onClose}>
      <div className="th-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="th-drawer-head">
          <h2>👩‍🏫 班级名单与课堂设置</h2>
          <button type="button" className="th-chip" onClick={onClose}>
            ✕ 关闭
          </button>
        </div>

        <div className="th-drawer-body">
          {/* Tablet URL & QR */}
          <section className="th-set-sec">
            <h3>📱 学生平板连接地址（安卓 App / 浏览器）</h3>
            <div className="th-qr-box">
              {qrUrl && <img src={qrUrl} alt="平板扫码" className="th-qr-img" />}
              <div className="th-qr-info">
                <div className="th-url-code">{tabletUrl}</div>
                <p>安卓 App WebView 打开上面这个网址，每台平板首次打开选一次「1–8号平板」即可。</p>
                <div className="th-qr-links">
                  <a href={`${tabletUrl}?tablet=1`} target="_blank" rel="noreferrer" className="th-chip">
                    🧪 打开1号平板预览
                  </a>
                  <a href={screenUrl} target="_blank" rel="noreferrer" className="th-chip">
                    🖥️ 独立大屏窗口
                  </a>
                </div>
              </div>
            </div>
          </section>

          {/* Pegs per side */}
          <section className="th-set-sec">
            <h3>📌 每人插钉数量（下一局生效）</h3>
            <div className="th-seg-row">
              <button
                type="button"
                className={`th-chip ${pegs === 10 ? "active" : ""}`}
                onClick={() => setPegs(10)}
              >
                10 颗（推荐：两局共约14分钟）
              </button>
              <button
                type="button"
                className={`th-chip ${pegs === 20 ? "active" : ""}`}
                onClick={() => setPegs(20)}
              >
                20 颗（教材原版两行）
              </button>
            </div>
          </section>

          {/* Bulk import */}
          <section className="th-set-sec">
            <h3>📋 16 位小朋友名单（点击可修改姓名）</h3>
            <div className="th-bulk-row">
              <input
                type="text"
                placeholder="快速粘贴名单（空格/逗号分隔，如：小明 小红 豆豆 ...）"
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
              />
              <button type="button" className="th-chip" onClick={applyBulk}>
                一键填入
              </button>
            </div>

            <div className="th-kids-edit-grid">
              {kids.map((k, i) => (
                <div key={k.id} className="th-kid-edit" style={{ background: k.color }}>
                  <span className="em">{k.animal}</span>
                  <input
                    type="text"
                    value={k.name}
                    maxLength={10}
                    onChange={(e) => {
                      const val = e.target.value;
                      setKids((prev) => prev.map((x, idx) => (idx === i ? { ...x, name: val } : x)));
                    }}
                  />
                  <label className="th-present-chk" title="是否出勤">
                    <input
                      type="checkbox"
                      checked={k.present}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setKids((prev) => prev.map((x, idx) => (idx === i ? { ...x, present: checked } : x)));
                      }}
                    />
                  </label>
                </div>
              ))}
            </div>
          </section>

          {/* Danger / classic link */}
          <section className="th-set-sec">
            <h3>🔄 新课堂与切换</h3>
            <div className="th-seg-row">
              <button
                type="button"
                className="th-chip danger"
                onClick={() => {
                  if (window.confirm("确定清空本节课的两局记录、开始新课吗？（小朋友名单会保留）")) {
                    onReset(true);
                    onClose();
                  }
                }}
              >
                🔄 开始新的一节课（保留名单）
              </button>
              <a href="/?mode=classic" className="th-chip">
                返回原版画板课堂 →
              </a>
            </div>
          </section>
        </div>

        <div className="th-drawer-foot">
          <button
            type="button"
            className="th-btn-hero"
            onClick={() => {
              onSave({ kids, pegsPerSide: pegs });
              onClose();
            }}
          >
            ✓ 保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
