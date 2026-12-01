import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { Kid, LessonState } from "@smart-classroom/territory-core";

interface SettingsDrawerProps {
  lesson: LessonState;
  onSave: (patch: { kids?: Kid[]; pegsPerSide?: number }) => void;
  onClearRecords: () => void;
  onReset: (keepKids: boolean) => void;
  onClose: () => void;
}

export function SettingsDrawer({ lesson, onSave, onClearRecords, onReset, onClose }: SettingsDrawerProps) {
  const [kids, setKids] = useState<Kid[]>(() => structuredClone(lesson.kids));
  const [pegs, setPegs] = useState<number>(lesson.pegsPerSide);
  const [bulkText, setBulkText] = useState("");
  const [qrUrl, setQrUrl] = useState("");
  const [clearedNotice, setClearedNotice] = useState(false);

  const tabletUrl = `${window.location.origin}/kid/`;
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
    setKids((prev) => prev.map((k, idx) => (names[idx] ? { ...k, name: names[idx].slice(0, 10) } : k)));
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
          <section className="th-set-sec">
            <h3>📱 学生平板连接地址（支持设备防撞选号锁）</h3>
            <div className="th-qr-box">
              {qrUrl && <img src={qrUrl} alt="平板扫码" className="th-qr-img" />}
              <div className="th-qr-info">
                <div className="th-url-code">{tabletUrl}</div>
                <p>
                  每台平板首次打开选择 1–8 号平板（已被其他平板占用的编号会自动上锁防撞）。两名幼儿左右并排坐即可。
                </p>
                <div className="th-qr-links">
                  <a href={tabletUrl} target="_blank" rel="noreferrer" className="th-chip">
                    🧪 打开学生端预览
                  </a>
                  <a href={screenUrl} target="_blank" rel="noreferrer" className="th-chip">
                    🖥️ 独立大屏联动窗口
                  </a>
                </div>
              </div>
            </div>
          </section>

          <section className="th-set-sec">
            <h3>🧹 测试与课堂记录管理</h3>
            <div className="th-clear-box">
              <div className="th-clear-desc">
                <strong>清除所有测试对局与回放记录</strong>
                <p>一键清空第一局、第二局全部棋盘对局、回放画面、抽签分组与事件日志（16 人名单与插钉颗数保留不变）。</p>
              </div>
              <button
                type="button"
                className="th-btn-clear-records"
                onClick={() => {
                  if (window.confirm("确定清除所有测试/历史对局与回放记录吗？（班级名单与设置将保留）")) {
                    onClearRecords();
                    setClearedNotice(true);
                    window.setTimeout(() => setClearedNotice(false), 4000);
                  }
                }}
              >
                🗑️ 清除所有记录
              </button>
            </div>
            {clearedNotice && (
              <div className="th-clear-toast">
                ✅ 已彻底清除所有对局、回放与抽签记录！现在回放页与全部平板已恢复全新净空状态。
              </div>
            )}
          </section>

          <section className="th-set-sec">
            <h3>📌 每方插钉与地盘孔数（默认 20 颗原版底卡5）</h3>
            <div className="th-seg-row">
              <button
                type="button"
                className={`th-chip ${pegs === 20 ? "active" : ""}`}
                onClick={() => setPegs(20)}
              >
                20 颗（默认 · 教材原版 2排×10孔）
              </button>
              <button
                type="button"
                className={`th-chip ${pegs === 10 ? "active" : ""}`}
                onClick={() => setPegs(10)}
              >
                10 颗（紧凑课时 · 1排×10孔）
              </button>
            </div>
          </section>

          <section className="th-set-sec">
            <h3>📋 16 位小朋友名单（点击直接改名）</h3>
            <div className="th-bulk-row">
              <input
                type="text"
                placeholder="快速粘贴全班名单（空格或逗号分隔，如：小雨 乐乐 豆豆 ...）"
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

          <section className="th-set-sec">
            <h3>🔄 新课堂与切换</h3>
            <div className="th-seg-row">
              <button
                type="button"
                className="th-chip danger"
                onClick={() => {
                  if (window.confirm("确定清空本节课对局记录、开启新的一节课吗？（班级名单保留）")) {
                    onReset(true);
                    onClose();
                  }
                }}
              >
                🔄 开启新的一节课（保留名单）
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
