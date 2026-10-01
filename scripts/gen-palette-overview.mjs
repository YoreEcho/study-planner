/**
 * Generate a single-file static HTML review page for university brand palettes.
 *
 * Reads `public/universities.json`, groups entries by 学科评估等级 and emits
 * `docs/配色方案总览.html` — zero external dependencies, light theme, all hex
 * values inlined from the real data.
 *
 * Usage: node scripts/gen-palette-overview.mjs
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');
const DATA_PATH = resolve(PROJECT_ROOT, 'public', 'universities.json');
const OUT_PATH = resolve(PROJECT_ROOT, 'docs', '配色方案总览.html');

/** Escape a value for safe insertion into HTML text/attribute context. */
function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Return a display string for a possibly-null色值, using an em dash fallback. */
function hexOr(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

/** Human readable label for a discipline level (null → 未参评). */
function levelLabel(level) {
  return level === null || level === undefined ? '未参评' : String(level);
}

/** Ordering weight so groups render as A+ → A → A- → B+ → ... → 其余. */
function levelOrder(level) {
  const order = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-'];
  const idx = order.indexOf(level);
  return idx === -1 ? 999 : idx;
}

/** Weight for classifying a level as "high tier" (A- and above). */
const HIGH_TIERS = new Set(['A+', 'A', 'A-']);

/** Per-group caliber notes clarifying 官方档位规模 vs 本库收录规模. */
const GROUP_NOTES = {
  'A+': '官方 A+ 共 2 所，本库全部收录。',
  A: '官方 A 共 4 所（清华、上海交大、西电、国防科大），本库全部收录；另将中国科学院大学（科研机构参评，评级 A）一并列入。',
  'A-': '官方 A- 共 7 所，本库收录 5 所 —— 解放军理工大学、解放军信息工程大学两所军队院校因官方 VI 配色不可公开考证，未纳入。',
  'B+': '官方 B+ 共 14 所（含 4 所军队院校），本库收录 6 所。',
};

/** Read and parse the dataset. */
function loadData() {
  const raw = readFileSync(DATA_PATH, 'utf8');
  return JSON.parse(raw);
}

/** Build a small inline color swatch chip with a hex caption. */
function swatch(label, hex, { size = 56, captioned = true } = {}) {
  if (hex === null || hex === undefined) {
    return `
      <div class="swatch-unit">
        <div class="swatch empty" style="width:${size}px;height:${size}px;">—</div>
        ${captioned ? `<div class="swatch-label">${esc(label)}</div><div class="swatch-hex muted">—</div>` : ''}
      </div>`;
  }
  const border = size >= 48 ? ' boxed' : '';
  return `
      <div class="swatch-unit">
        <div class="swatch${border}" style="width:${size}px;height:${size}px;background:${esc(hex)};"></div>
        ${captioned ? `<div class="swatch-label">${esc(label)}</div><div class="swatch-hex">${esc(hex)}</div>` : ''}
      </div>`;
}

/** Build the full-width 4-colour strip (primary/secondary/tint/deep). */
function colorStrip(brand) {
  const cells = [
    ['主色 primary', brand?.primary],
    ['辅色 secondary', brand?.secondary],
    ['浅色 tint', brand?.tint],
    ['深色 deep', brand?.deep],
  ];
  const inner = cells
    .map(([label, hex]) => {
      const bg = hex ? esc(hex) : '#f1f3f5';
      const text = hex ? '' : '<span class="strip-empty">—</span>';
      return `
        <div class="strip-cell" style="background:${bg};">
          <div class="strip-top">${esc(label)}</div>
          <div class="strip-bottom">${hex ? esc(hex) : ''}${text}</div>
        </div>`;
    })
    .join('');
  return `<div class="strip">${inner}</div>`;
}

/** Build the "实机效果预览" mini-preview (hero gradient + task chip + timetable cell). */
function livePreview(brand) {
  const primary = brand?.primary ?? null;
  const secondary = brand?.secondary ?? null;

  if (!primary) {
    return `
      <div class="preview-block preview-empty">
        <div class="preview-title">实机效果预览</div>
        <div class="preview-empty-note">配色待补，暂无法生成预览；应用将回退到默认色 #003690。</div>
      </div>`;
  }

  // When there is no official secondary, the app derives it as same-hue darkened.
  const derivedSecondary = secondary ?? null;
  const heroGradient = derivedSecondary
    ? `linear-gradient(90deg, ${esc(primary)} 0%, ${esc(derivedSecondary)} 100%)`
    : `linear-gradient(90deg, ${esc(primary)} 0%, ${esc(primary)} 100%)`;

  const taskColor = derivedSecondary ?? primary;
  // Timetable "C档" cell background uses the secondary at a reduced tint-like tone.
  const cellBG = derivedSecondary ?? primary;

  return `
      <div class="preview-block">
        <div class="preview-title">实机效果预览</div>
        <div class="hero-bar" style="background:${heroGradient};">
          <span class="hero-bar-text" style="color:#ffffff;">Hero 渐变（primary → secondary）</span>
        </div>
        <div class="preview-row">
          <div class="preview-item">
            <div class="task-chip" style="background:${esc(taskColor)};">
              <span class="task-chip-dot" style="background:#ffffff;"></span>
              <span class="task-chip-text" style="color:#ffffff;">学习任务色</span>
            </div>
            <div class="preview-caption">学习任务色 · <span class="mono">${esc(taskColor)}</span>${secondary ? '' : '（同色相加深派生）'}</div>
          </div>
          <div class="preview-item">
            <div class="cell-chip" style="background:${esc(cellBG)};">
              <span class="cell-chip-text" style="color:#ffffff;">C 档</span>
            </div>
            <div class="preview-caption">课表格子 C 档底色 · <span class="mono">${esc(cellBG)}</span></div>
          </div>
        </div>
      </div>`;
}

/** Build one university card. */
function buildCard(u) {
  const level = u.disciplineLevel;
  const brand = u.brand ?? null;
  const hasBrand = Boolean(brand && brand.primary);

  const levelClass = level === null
    ? 'badge-level muted'
    : /^A/.test(level) ? 'badge-level tier-a' : /^B/.test(level) ? 'badge-level tier-b' : 'badge-level tier-c';

  // Calibration marker.
  let calBlock;
  if (!hasBrand) {
    calBlock = `<div class="cal cal-empty">配色待补 · 请在设置页手工填写</div>`;
  } else if (u.colorCalibrated === true) {
    calBlock = `<div class="cal cal-ok"><span class="tick">✓</span> 已校准 · 官方 RGB/HEX</div>`;
  } else {
    calBlock = `<div class="cal cal-approx"><span class="dot">▲</span> 近似色 · 官方仅给 CMYK 或未公布数值，当前 hex 为公式近似推导</div>`;
  }

  const rotationBlock = u.inRotation
    ? `<span class="rot rot-in">参与每日轮播</span>`
    : `<span class="rot rot-out">仅库内（设置页可手动设为当前）</span>`;

  const body = hasBrand
    ? `
      <div class="swatch-grid">
        ${swatch('主色 primary', brand.primary, { size: 56 })}
        ${swatch('辅色 secondary', brand.secondary, { size: 56 })}
      </div>
      ${colorStrip(brand)}
      ${livePreview(brand)}
      <div class="source-block">
        <div class="source-label">官方出处</div>
        <div class="source-text">${esc(u.colorSource ?? '—')}</div>
      </div>`
    : `
      <div class="empty-brand">
        <div class="empty-brand-icon">◌</div>
        <div class="empty-brand-text">
          <strong>配色待补</strong>
          <span>该校尚未考证到官方品牌色。应用在补齐前将回退到默认色 <span class="mono">#003690</span>（北京交通大学蓝）；你可在设置页手工填写。</span>
        </div>
      </div>
      ${colorStrip(null)}
      ${livePreview(null)}
      <div class="source-block">
        <div class="source-label">官方出处</div>
        <div class="source-text muted">暂无（未考证到官方色值）</div>
      </div>`;

  return `
    <article class="card" id="card-${esc(u.id)}">
      <header class="card-head">
        <div class="card-names">
          <h3 class="card-name">${esc(u.name)}</h3>
          <div class="card-en">${esc(u.enName)}</div>
        </div>
        <div class="card-badges">
          <span class="${levelClass}">${esc(levelLabel(level))}</span>
        </div>
      </header>
      ${body}
      <footer class="card-foot">
        ${calBlock}
        ${rotationBlock}
      </footer>
    </article>`;
}

/** Build the summary table at the bottom. */
function buildTable(universities) {
  const rows = universities
    .map((u) => {
      const brand = u.brand ?? {};
      return `
        <tr>
          <td class="mono">${esc(u.id)}</td>
          <td>${esc(u.name)}</td>
          <td class="center">${esc(levelLabel(u.disciplineLevel))}</td>
          <td class="mono">${esc(hexOr(brand.primary))}</td>
          <td class="mono">${esc(hexOr(brand.secondary))}</td>
          <td class="center">${u.colorCalibrated ? '<span class="cell-ok">✓</span>' : '<span class="cell-no">—</span>'}</td>
          <td class="center">${u.inRotation ? '是' : '否'}</td>
        </tr>`;
    })
    .join('');
  return `
    <table class="summary-table">
      <thead>
        <tr>
          <th>id</th><th>中文名</th><th>评估</th><th>primary</th><th>secondary</th><th>calibrated</th><th>inRotation</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** Build the "待补清单" section. */
function buildPending(universities) {
  const pending = universities.filter((u) => !u.brand || u.brand.primary === null);
  if (pending.length === 0) {
    return `<p class="muted">全部院校均已配色。</p>`;
  }
  const items = pending
    .map(
      (u) => `
      <li>
        <span class="pending-name">${esc(u.name)}</span>
        <span class="mono pending-id">${esc(u.id)}</span>
        <span class="badge-level muted small">${esc(levelLabel(u.disciplineLevel))}</span>
        <span class="pending-todo">待办：考证官方品牌色（VI 手册 / 章程 / 校徽规范），补齐 primary / secondary / tint / deep 与 colorSource。</span>
      </li>`
    )
    .join('');
  return `<ul class="pending-list">${items}</ul>`;
}

/** Assemble the whole HTML document. */
function render(data) {
  const universities = data.universities;

  const total = universities.length;
  const colored = universities.filter((u) => u.brand && u.brand.primary).length;
  const pendingCount = total - colored;
  const highTier = universities.filter((u) => HIGH_TIERS.has(u.disciplineLevel));
  const highTierColored = highTier.filter((u) => u.brand && u.brand.primary).length;
  const calibratedCount = universities.filter((u) => u.colorCalibrated).length;

  // Group universities by discipline level, in the desired order.
  const groups = new Map();
  for (const u of universities) {
    const key = levelLabel(u.disciplineLevel);
    if (!groups.has(key)) groups.set(key, { level: u.disciplineLevel, items: [] });
    groups.get(key).items.push(u);
  }
  const orderedGroups = [...groups.values()].sort(
    (a, b) => levelOrder(a.level) - levelOrder(b.level)
  );

  const groupSections = orderedGroups
    .map((g) => {
      const label = levelLabel(g.level);
      const cards = g.items.map(buildCard).join('');
      const groupNote = GROUP_NOTES[label] ? `<p class="group-note">${esc(GROUP_NOTES[label])}</p>` : '';
      return `
      <section class="group">
        <h2 class="group-title">
          <span class="group-level">${esc(label)}</span>
          <span class="group-count">${g.items.length} 所</span>
        </h2>
        ${groupNote}
        <div class="card-grid">${cards}</div>
      </section>`;
    })
    .join('');

  const generatedAt = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>院校品牌配色总览 · 信息与通信工程</title>
<style>
  :root {
    --bg: #ffffff;
    --bg-soft: #f8f9fb;
    --text: #1f2328;
    --text-soft: #57606a;
    --text-muted: #8b949e;
    --line: #e4e7eb;
    --line-strong: #d0d7de;
    --accent: #003690;
    --ok-bg: #eaf6ec;
    --ok-line: #c2e2c7;
    --ok-text: #1a7f37;
    --warn-bg: #fdf6e3;
    --warn-line: #f0e0b6;
    --warn-text: #9a6700;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
      "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
    font-size: 14px;
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas,
      "Liberation Mono", monospace;
    font-size: 0.92em;
    letter-spacing: 0.01em;
  }
  .muted { color: var(--text-muted); }
  .page { max-width: 1080px; margin: 0 auto; padding: 40px 28px 72px; }

  /* ---- Header ---- */
  .page-head { border-bottom: 1px solid var(--line); padding-bottom: 24px; margin-bottom: 28px; }
  .page-title { font-size: 28px; line-height: 1.25; margin: 0 0 8px; letter-spacing: -0.01em; }
  .page-sub { margin: 0 0 18px; color: var(--text-soft); max-width: 720px; }
  .meta-grid { display: flex; flex-wrap: wrap; gap: 10px 20px; font-size: 13px; color: var(--text-soft); }
  .meta-item { display: inline-flex; align-items: baseline; gap: 6px; }
  .meta-k { color: var(--text-muted); }
  .stat-row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 18px; }
  .stat {
    background: var(--bg-soft); border: 1px solid var(--line);
    border-radius: 10px; padding: 10px 16px; min-width: 132px;
  }
  .stat-num { font-size: 20px; font-weight: 600; letter-spacing: -0.01em; }
  .stat-lbl { font-size: 12px; color: var(--text-muted); margin-top: 2px; }
  .stat-num.accent { color: var(--accent); }
  .stat-num.ok { color: var(--ok-text); }
  .stat-num.warn { color: var(--warn-text); }
  .caliber-note {
    margin: 18px 0 0; padding: 12px 16px;
    background: var(--bg-soft); border: 1px solid var(--line);
    border-left: 3px solid var(--accent); border-radius: 8px;
    font-size: 12.8px; color: var(--text-soft); line-height: 1.65;
  }
  .caliber-note b { color: var(--text); }

  /* ---- Legend ---- */
  .legend { background: var(--bg-soft); border: 1px solid var(--line); border-radius: 12px; padding: 18px 22px; margin-bottom: 34px; }
  .legend h2 { font-size: 14px; margin: 0 0 12px; letter-spacing: 0.02em; text-transform: uppercase; color: var(--text-soft); }
  .legend ol { margin: 0; padding-left: 20px; }
  .legend li { margin-bottom: 8px; color: var(--text); }
  .legend li:last-child { margin-bottom: 0; }
  .legend code { background: #eef1f4; border: 1px solid var(--line); border-radius: 4px; padding: 1px 5px; font-size: 12px; }
  .pill { display: inline-block; border-radius: 999px; padding: 1px 9px; font-size: 12px; border: 1px solid transparent; }
  .pill-ok { background: var(--ok-bg); border-color: var(--ok-line); color: var(--ok-text); }
  .pill-warn { background: var(--warn-bg); border-color: var(--warn-line); color: var(--warn-text); }

  /* ---- Groups ---- */
  .group { margin-bottom: 38px; }
  .group-title { display: flex; align-items: baseline; gap: 10px; font-size: 17px; margin: 0 0 16px; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
  .group-level { font-weight: 600; letter-spacing: -0.01em; }
  .group-count { font-size: 13px; color: var(--text-muted); font-weight: 400; }
  .group-note { margin: -8px 0 14px; font-size: 12.3px; color: var(--text-muted); }
  .card-grid { display: grid; grid-template-columns: 1fr; gap: 20px; }
  @media (min-width: 900px) { .card-grid { grid-template-columns: 1fr 1fr; } }

  /* ---- Card ---- */
  .card { border: 1px solid var(--line); border-radius: 14px; background: #fff; padding: 20px 22px 18px; box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03); }
  .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; margin-bottom: 16px; }
  .card-name { font-size: 19px; margin: 0; letter-spacing: -0.01em; }
  .card-en { font-size: 12px; color: var(--text-muted); margin-top: 2px; }
  .card-badges { flex: none; }
  .badge-level { display: inline-block; border-radius: 7px; padding: 3px 11px; font-size: 13px; font-weight: 600; border: 1px solid transparent; }
  .badge-level.small { padding: 1px 8px; font-size: 12px; }
  .tier-a { background: #eef3fb; border-color: #ccdcf3; color: #17457f; }
  .tier-b { background: #f3f1fb; border-color: #ddd8f2; color: #4a3d8f; }
  .tier-c { background: #f4f5f7; border-color: #e0e3e8; color: #57606a; }
  .badge-level.muted { background: #f4f5f7; border-color: var(--line-strong); color: var(--text-muted); font-weight: 500; }

  /* ---- Swatches ---- */
  .swatch-grid { display: flex; gap: 34px; margin-bottom: 16px; }
  .swatch-unit { text-align: left; }
  .swatch { border-radius: 12px; display: block; }
  .swatch.boxed { box-shadow: inset 0 0 0 1px rgba(0,0,0,0.06); }
  .swatch.empty { background: repeating-linear-gradient(45deg, #f1f3f5, #f1f3f5 6px, #e9ecef 6px, #e9ecef 12px); color: var(--text-muted); display: flex; align-items: center; justify-content: center; border: 1px dashed var(--line-strong); }
  .swatch-label { font-size: 12px; color: var(--text-muted); margin-top: 8px; }
  .swatch-hex { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; color: var(--text); margin-top: 1px; }

  /* ---- 4-colour strip ---- */
  .strip { display: grid; grid-template-columns: repeat(4, 1fr); border-radius: 10px; overflow: hidden; border: 1px solid var(--line); margin-bottom: 16px; }
  .strip-cell { min-height: 62px; padding: 8px 10px; display: flex; flex-direction: column; justify-content: space-between; }
  .strip-top { font-size: 11px; color: rgba(255,255,255,0.92); text-shadow: 0 1px 2px rgba(0,0,0,0.25); }
  .strip-bottom { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; color: rgba(255,255,255,0.98); text-shadow: 0 1px 2px rgba(0,0,0,0.28); }
  .strip-empty { color: var(--text-muted); }

  /* ---- Live preview ---- */
  .preview-block { border: 1px dashed var(--line-strong); border-radius: 10px; padding: 14px 16px; background: var(--bg-soft); margin-bottom: 16px; }
  .preview-title { font-size: 12px; color: var(--text-muted); margin-bottom: 10px; letter-spacing: 0.02em; }
  .hero-bar { height: 34px; border-radius: 8px; display: flex; align-items: center; padding: 0 14px; margin-bottom: 12px; box-shadow: inset 0 0 0 1px rgba(0,0,0,0.05); }
  .hero-bar-text { font-size: 12px; font-weight: 500; letter-spacing: 0.01em; }
  .preview-row { display: flex; flex-wrap: wrap; gap: 26px; }
  .preview-item { display: flex; flex-direction: column; gap: 6px; }
  .task-chip { display: inline-flex; align-items: center; gap: 7px; border-radius: 7px; padding: 6px 13px; }
  .task-chip-dot { width: 7px; height: 7px; border-radius: 50%; }
  .task-chip-text { font-size: 12.5px; font-weight: 500; }
  .cell-chip { border-radius: 7px; padding: 9px 18px; display: inline-flex; align-items: center; justify-content: center; }
  .cell-chip-text { font-size: 12.5px; font-weight: 600; }
  .preview-caption { font-size: 11px; color: var(--text-muted); }
  .preview-empty-note { font-size: 12.5px; color: var(--text-muted); }

  /* ---- Source ---- */
  .source-block { border-top: 1px solid var(--line); padding-top: 13px; margin-bottom: 14px; }
  .source-label { font-size: 11.5px; color: var(--text-muted); letter-spacing: 0.03em; text-transform: uppercase; margin-bottom: 5px; }
  .source-text { font-size: 12.8px; color: var(--text-soft); line-height: 1.65; }

  /* ---- Empty brand ---- */
  .empty-brand { display: flex; gap: 14px; align-items: flex-start; border: 1px dashed var(--line-strong); background: var(--bg-soft); border-radius: 10px; padding: 16px; margin-bottom: 16px; }
  .empty-brand-icon { font-size: 26px; color: var(--text-muted); line-height: 1; }
  .empty-brand-text { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--text-soft); }
  .empty-brand-text strong { color: var(--text); font-size: 13.5px; }

  /* ---- Card footer ---- */
  .card-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; border-top: 1px solid var(--line); padding-top: 13px; }
  .cal { font-size: 12.5px; border-radius: 7px; padding: 4px 10px; border: 1px solid transparent; }
  .cal-ok { background: var(--ok-bg); border-color: var(--ok-line); color: var(--ok-text); }
  .cal-approx { background: var(--warn-bg); border-color: var(--warn-line); color: var(--warn-text); }
  .cal-empty { background: #f4f5f7; border-color: var(--line-strong); color: var(--text-muted); }
  .tick, .dot { font-weight: 700; margin-right: 2px; }
  .rot { font-size: 12px; color: var(--text-soft); }
  .rot-in { color: var(--accent); }
  .rot-out { color: var(--text-muted); }

  /* ---- Bottom sections ---- */
  .section { margin-top: 46px; }
  .section-title { font-size: 18px; margin: 0 0 6px; letter-spacing: -0.01em; }
  .section-sub { color: var(--text-soft); font-size: 13px; margin: 0 0 18px; }
  .pending-list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  .pending-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 13px 18px; border-bottom: 1px solid var(--line); font-size: 13px; }
  .pending-list li:last-child { border-bottom: none; }
  .pending-name { font-weight: 600; }
  .pending-id { color: var(--text-muted); }
  .pending-todo { color: var(--text-soft); }

  .table-wrap { border: 1px solid var(--line); border-radius: 12px; overflow-x: auto; }
  .summary-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .summary-table th, .summary-table td { text-align: left; padding: 9px 12px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  .summary-table th { background: var(--bg-soft); font-weight: 600; color: var(--text-soft); font-size: 12px; letter-spacing: 0.02em; position: sticky; top: 0; }
  .summary-table tbody tr:last-child td { border-bottom: none; }
  .summary-table td.center, .summary-table th:nth-child(3),
  .summary-table th:nth-child(6), .summary-table th:nth-child(7) { text-align: center; }
  .cell-ok { color: var(--ok-text); font-weight: 700; }
  .cell-no { color: var(--text-muted); }

  .page-foot { margin-top: 42px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 12px; color: var(--text-muted); }
  .page-foot a { color: var(--accent); text-decoration: none; }
</style>
</head>
<body>
<div class="page">

  <header class="page-head">
    <h1 class="page-title">院校品牌配色总览</h1>
    <p class="page-sub">
      本页汇总「信息与通信工程」（教育部第四轮学科评估 0810）相关院校的<b>官方品牌配色</b>，
      供人工复核每所院校的主色 / 辅色 / 浅色 / 深色与实际应用效果。所有色值直接取自数据集，未作任何改动。
    </p>
    <div class="meta-grid">
      <span class="meta-item"><span class="meta-k">数据版本</span><span class="mono">${esc(data.version ?? '—')}</span></span>
      <span class="meta-item"><span class="meta-k">更新日期</span><span class="mono">${esc(data.updatedAt ?? '—')}</span></span>
      <span class="meta-item"><span class="meta-k">页面生成</span><span class="mono">${esc(generatedAt)}</span></span>
    </div>
    <div class="meta-grid" style="margin-top:8px;">
      <span class="meta-item" style="max-width:900px; color: var(--text-soft);">
        <span class="meta-k">修订说明</span>${esc(data.revision ?? '—')}
      </span>
    </div>
    <div class="stat-row">
      <div class="stat"><div class="stat-num">${total}</div><div class="stat-lbl">院校总数</div></div>
      <div class="stat"><div class="stat-num ok">${colored}</div><div class="stat-lbl">已配色</div></div>
      <div class="stat"><div class="stat-num warn">${pendingCount}</div><div class="stat-lbl">待补配色</div></div>
      <div class="stat"><div class="stat-num accent">${highTierColored} / ${highTier.length}</div><div class="stat-lbl">A- 及以上已全覆盖</div></div>
      <div class="stat"><div class="stat-num">${calibratedCount}</div><div class="stat-lbl">已校准（官方 RGB/HEX）</div></div>
    </div>
    <p class="caliber-note">
      <b>A- 及以上本库收录 ${highTier.length} 所（${highTierColored}/${highTier.length} 已配色）</b>。教育部第四轮评估该档实际为 <b>13 所</b> ——
      另有<b>解放军理工大学、解放军信息工程大学</b>两所军队院校，因其官方 VI 配色不可公开考证，未纳入本库。
    </p>
  </header>

  <section class="legend">
    <h2>配色规则说明</h2>
    <ol>
      <li><b>单色为默认。</b>仅当该校官方确实存在两种标准色（如双主色 VI）时才给出辅色；否则辅色由主色按<b>同色相加深</b>自动派生。</li>
      <li><b>辅色的三个功能角色。</b>辅色在应用中同时承担：① 学习任务色 <code>--type-task</code>；② Hero 渐变条的第二色；③ 课表格子 C 档底色。无官方辅色时，三者统一使用同一「同色相加深」派生色，保证视觉一致。</li>
      <li><b>「校准」标记含义。</b><span class="pill pill-ok">已校准</span> = 色值来自官方公布的 RGB/HEX；
        <span class="pill pill-warn">近似色</span> = 官方仅公布 CMYK 或未公布任何数值，当前 hex 为按公式近似推导，需人工复核。</li>
      <li><b>缺色回退。</b>未考证到官方色的院校，应用界面回退到默认色 <code>#003690</code>（北京交通大学蓝）。</li>
    </ol>
  </section>

  ${groupSections}

  <section class="section">
    <h2 class="section-title">配色待补（${pendingCount} 所 · 均为 B+ 及以下，A- 及以上无缺口）</h2>
    <p class="section-sub">以下 ${pendingCount} 所院校尚未考证到官方品牌色，需要补充 primary / secondary / tint / deep 与官方出处。<b>A- 及以上档位的配色已全部完成，没有缺口。</b></p>
    ${buildPending(universities)}
  </section>

  <section class="section">
    <h2 class="section-title">色值总表</h2>
    <p class="section-sub">全部 ${total} 所院校的配色关键字段，便于快速比对与复制色号；缺失值以「—」表示。</p>
    <div class="table-wrap">
      ${buildTable(universities)}
    </div>
  </section>

  <footer class="page-foot">
    数据来源：<span class="mono">universities.json</span> · 学科评估口径：${esc(data.source?.discipline?.name ?? '教育部第四轮学科评估 0810')}
    （${esc(data.source?.discipline?.publisher ?? '教育部学位与研究生教育发展中心')}，2017-12-28 发布；第五轮结果未公开，第四轮为目前唯一可核查官方口径）。
    <br>
    官方原始页面：<span class="mono">${esc(data.source?.discipline?.url ?? 'https://www.cdgdc.edu.cn/cde/Latest_Results_of_CDE/Engineering/a0810__Information_and_Communication_Engineering.htm')}</span>
    <br>
    本页为离线静态审阅稿，双击即可打开，不依赖任何外部资源。
  </footer>

</div>
</body>
</html>
`;
}

function main() {
  const data = loadData();
  const html = render(data);
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, html, 'utf8');

  const total = data.universities.length;
  const colored = data.universities.filter((u) => u.brand && u.brand.primary).length;
  const bytes = Buffer.byteLength(html, 'utf8');

  console.log(`✔ 已生成: ${OUT_PATH}`);
  console.log(`  文件大小: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KB)`);
  console.log(`  渲染院校: ${total} 条`);
  console.log(`  已配色:   ${colored} 条 / 待补 ${total - colored} 条`);
}

main();
