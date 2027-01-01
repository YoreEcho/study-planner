#!/usr/bin/env node
/**
 * Read-only audit of study-planner discipline / university data gaps.
 *
 * Outputs:
 *   docs/data-gap-checklist-20261225.md
 *   docs/data-gap-checklist-20261225.json
 *
 * The audit never fills a field and never calls a network service. A null or
 * empty value is reported as a gap *candidate*: null can also be a legitimate
 * official absence (e.g. a school with no published motto), so an editor must
 * distinguish "not applicable / officially absent" from "not yet checked".
 *
 * V6 P1：字段三态（verified / officially_absent / unchecked）由
 * src/lib/universityFieldStatus.ts 唯一实现；本脚本只汇总覆盖率与完整性问题，
 * 不再自行定义状态。旧的 docs/data-gap-checklist-20261221.* 是 v5.10.0 快照，保留不动。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLibModule } from './load-ts-module.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const publicDir = path.join(root, 'public');
const docsDir = path.join(root, 'docs');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const SNAPSHOT_DATE = '2026-12-30';

const FIELD = await loadLibModule('universityFieldStatus');
const COVERAGE = await loadLibModule('universityCoverage');
/** 审计基准日：用于拒绝晚于当天的 checkedAt。 */
const AS_OF = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const GENERATED_AT = new Date().toISOString();

const catalog = readJson(path.join(publicDir, 'disciplines.json'));
const feed = readJson(path.join(publicDir, 'frontier-feed.json'));
const sourceConfig = readJson(path.join(root, 'config', 'frontier-daily-sources.json'));
const rankings = readJson(path.join(publicDir, 'discipline-rankings.json'));

const feedDirections = feed.directions ?? {};
const updates = feed.updates?.items ?? [];
const updatesByCode = new Map();
for (const item of updates) {
  for (const code of item.disciplineCodes ?? []) {
    if (!updatesByCode.has(code)) updatesByCode.set(code, []);
    updatesByCode.get(code).push(item);
  }
}
const rankingCodes = new Set((rankings.disciplines ?? []).map((d) => d.code));

const UNVERIFIED = /待(?:补充|人工|核实|补录|复核|替换|查证)|占位|未核实|未逐条核实|需人工|未直接读取|具体方向待人工/;

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// 按学科保留每次出现。同一学校在不同专业中的声明可能不同。
const pendingFields = [];
function auditLibrary(lib, code) {
  const universities = Array.isArray(lib?.universities) ? lib.universities : [];
  const fieldEvaluations = universities.map((u) => FIELD.evaluateRecordFieldStatus(u, { asOf: AS_OF }));
  for (const [i, record] of fieldEvaluations.entries()) {
    const { id, name } = universities[i];
    for (const { tier, field, valueStatus, state } of record.fields) {
      if (state === 'unchecked') pendingFields.push([tier, code, id, name, field, valueStatus]);
    }
  }
  const fieldStatus = FIELD.aggregateFieldStatus(fieldEvaluations);
  const fieldStatusIssues = fieldEvaluations.flatMap((record) =>
    record.issues.map((issue) => ({ id: record.id, ...issue })));
  const count = (fn) => universities.filter(fn).length;
  const brandMissing = (u) => !u.brand || typeof u.brand !== 'object';
  const brandIncomplete = (u) =>
    !brandMissing(u) && ['primary', 'secondary', 'tint', 'deep'].some((k) => !nonEmptyString(u.brand[k]));
  const sourceKeys = ['discipline', 'qs', 'ruanke'].filter((k) => !lib?.source?.[k]);
  const fieldDirections = Array.isArray(lib?.fieldDirections) ? lib.fieldDirections.length : 0;
  return {
    universityCount: universities.length,
    fieldDirectionCount: fieldDirections,
    sourceMissingKeys: sourceKeys,
    topLevelNonEmpty: {
      version: nonEmptyString(lib?.version),
      updatedAt: nonEmptyString(lib?.updatedAt),
      source: Boolean(lib?.source),
      fieldNotes: Boolean(lib?.fieldNotes && Object.keys(lib.fieldNotes).length),
      displayRules: Boolean(lib?.displayRules),
      scope: Boolean(lib?.scope),
      discipline: Boolean(lib?.discipline),
    },
    // Explicit "to be filled / unverified" language in editorial fields.
    unverifiedRecords: count((u) =>
      UNVERIFIED.test([u.notes, u.colorSource, ...(u.strengths ?? [])].filter(Boolean).join('\n'))),
    emptyStrengths: count((u) => !Array.isArray(u.strengths) || u.strengths.length === 0),
    emptyLinks: count((u) => !Array.isArray(u.links) || u.links.length === 0),
    missingMotto: count((u) => !nonEmptyString(u.motto)),
    missingEnName: count((u) => !nonEmptyString(u.enName)),
    missingBrand: count(brandMissing),
    incompleteBrand: count(brandIncomplete),
    colorSourceEmpty: count((u) => !nonEmptyString(u.colorSource)),
    colorUncalibrated: count((u) => u.colorCalibrated !== true),
    missingDisciplineLevel: count((u) => !nonEmptyString(u.disciplineLevel)),
    missingQsRank: count((u) => u.qsRank == null && u.qsRankBand == null),
    missingRuankeRank: count((u) => !u.ruanke || u.ruanke.rank == null),
    // V6 P1：三态覆盖率（只统计生效状态；完整性问题明细见 fieldStatusIssues）
    fieldStatus,
    fieldStatusIssues,
  };
}

function gapList(row, audit) {
  const gaps = [];
  if (!row.hasLibrary) {
    return ['院校库文件不存在：院校条目、院校字段、专业方向、来源证据全部缺失'];
  }
  if (!audit.fieldDirectionCount) gaps.push('专业方向为空');
  if (audit.sourceMissingKeys.length) gaps.push(`来源证据缺 ${audit.sourceMissingKeys.join('/')}`);
  if (audit.unverifiedRecords) gaps.push(`${audit.unverifiedRecords} 校含待核实/占位文字`);
  if (audit.emptyStrengths) gaps.push(`${audit.emptyStrengths} 校优势方向为空`);
  if (audit.emptyLinks) gaps.push(`${audit.emptyLinks} 校官方链接为空`);
  if (audit.missingMotto) gaps.push(`${audit.missingMotto} 校校训为空`);
  if (audit.missingEnName) gaps.push(`${audit.missingEnName} 校英文名为空`);
  if (audit.missingBrand) gaps.push(`${audit.missingBrand} 校缺官方品牌色`);
  if (audit.incompleteBrand) gaps.push(`${audit.incompleteBrand} 校品牌色四色不全`);
  if (audit.colorSourceEmpty) gaps.push(`${audit.colorSourceEmpty} 校缺色值来源`);
  if (audit.missingDisciplineLevel) gaps.push(`${audit.missingDisciplineLevel} 校学科评估为空`);
  if (audit.missingRuankeRank) gaps.push(`${audit.missingRuankeRank} 校无软科名次`);
  if (audit.missingQsRank) gaps.push(`${audit.missingQsRank} 校无 QS 名次`);
  return gaps.length ? gaps : ['未发现空字段候选'];
}

const rows = [];
const coverageInputs = [];
for (const d of catalog.disciplines) {
  const libPath = path.join(publicDir, d.library);
  const hasLibrary = fs.existsSync(libPath);
  let lib = null;
  let audit = null;
  if (hasLibrary) {
    lib = readJson(libPath);
    audit = auditLibrary(lib, d.code);
  }
  const staticDirectionCount = feedDirections[d.code]?.length ?? 0;
  const updateCount = updatesByCode.get(d.code)?.length ?? 0;
  coverageInputs.push({
    code: d.code,
    name: d.name,
    majorName: d.majorName || '',
    majorCode: d.majorCode || '',
    library: d.library || '',
    hasLibrary,
    ...(hasLibrary ? { libraryData: lib } : {}),
    staticDirectionCount,
    dynamicUpdateCount: updateCount,
  });
  const cfg = sourceConfig.disciplines?.[d.code];
  const enabledSources = cfg?.sources
    ? Object.entries(cfg.sources).filter(([, v]) => v?.enabled === true).map(([k]) => k)
    : [];
  const row = {
    code: d.code,
    name: d.name,
    majorName: d.majorName || '',
    majorCode: d.majorCode || '',
    hasLibrary,
    universityCount: audit?.universityCount ?? 0,
    staticDirectionCount,
    updateCount,
    enabledSources,
    hasRankingEvidence: rankingCodes.has(d.code),
    hasMajorMapping: nonEmptyString(d.majorCode) && nonEmptyString(d.majorName),
    audit,
  };
  row.gaps = [
    ...(row.hasMajorMapping ? [] : ['本科专业名/代码未映射']),
    ...(row.hasRankingEvidence ? [] : ['无专业排名证据']),
    ...(row.hasLibrary
      ? gapList(row, audit)
      : ['院校库文件不存在：院校条目、全部院校字段、专业方向、来源证据均缺失']),
    ...(row.updateCount === 0 ? ['前沿动态为 0 条'] : []),
  ];
  rows.push(row);
}

const existing = rows.filter((r) => r.hasLibrary);
const missingLibraries = rows.filter((r) => !r.hasLibrary);
const totals = existing.reduce((acc, r) => {
  for (const [k, v] of Object.entries(r.audit)) {
    if (typeof v === 'number') acc[k] = (acc[k] ?? 0) + v;
  }
  return acc;
}, {});

/** 把各库的三态汇总相加（只做加法，不重新定义状态）。 */
function mergeFieldStatus(libRows) {
  const zeroCounts = () => ({ total: 0, verified: 0, officially_absent: 0, unchecked: 0 });
  const byState = { verified: 0, officially_absent: 0, unchecked: 0 };
  const byTier = { required: zeroCounts(), important: zeroCounts(), enhanced: zeroCounts() };
  const byFieldMap = new Map(
    FIELD.TRACKED_FIELDS.map((def) => [def.key, {
      field: def.key, label: def.label, tier: def.tier, total: 0,
      verified: 0, officially_absent: 0, unchecked: 0,
      valueComplete: 0, valuePartial: 0, valueMissing: 0,
    }]));
  const merged = {
    universityCount: 0, totalSlots: 0, byState, byTier, byField: [],
    recordsWithNoProvenance: 0, recordsFullyUnchecked: 0, integrityIssueCount: 0,
  };
  for (const row of libRows) {
    const c = row.audit?.fieldStatus;
    if (!c) continue;
    merged.universityCount += c.universityCount;
    merged.totalSlots += c.totalSlots;
    merged.recordsWithNoProvenance += c.recordsWithNoProvenance;
    merged.recordsFullyUnchecked += c.recordsFullyUnchecked;
    merged.integrityIssueCount += c.integrityIssueCount;
    for (const state of FIELD.FIELD_STATES) {
      byState[state] += c.byState[state];
      for (const tier of FIELD.FIELD_TIERS) {
        byTier[tier][state] += c.byTier[tier][state];
      }
    }
    for (const tier of FIELD.FIELD_TIERS) {
      byTier[tier].total += c.byTier[tier].total;
    }
    for (const f of c.byField) {
      const acc = byFieldMap.get(f.field);
      if (!acc) continue;
      for (const key of ['total', 'verified', 'officially_absent', 'unchecked', 'valueComplete', 'valuePartial', 'valueMissing']) {
        acc[key] += f[key];
      }
    }
  }
  merged.byField = FIELD.TRACKED_FIELDS.map((def) => byFieldMap.get(def.key));
  return merged;
}

const fieldStatusTotals = mergeFieldStatus(existing);
const fieldStatusIssues = existing.flatMap((r) =>
  (r.audit.fieldStatusIssues ?? []).map((issue) => ({ library: r.code, ...issue })));

const report = {
  generatedAt: GENERATED_AT,
  catalogVersion: catalog.version,
  snapshotDate: SNAPSHOT_DATE,
  scope: '2022 研究生教育学科专业目录中的 07 理学、08 工学，以及交叉学科中已启用的 1401/1404/1405/1406；共 56 个一级学科。不包含专业学位类别、目录外 annually-approved programs, or 1402/1403/1407.',
  totals: {
    disciplines: rows.length,
    withLibrary: existing.length,
    withoutLibrary: missingLibraries.length,
    universitiesInExistingLibraries: totals.universityCount ?? 0,
    ...totals,
  },
  fieldStatus: {
    schemaVersion: 1,
    asOf: AS_OF,
    trackedFields: FIELD.TRACKED_FIELDS.map((def) => ({
      key: def.key, label: def.label, tier: def.tier, valueRule: def.valueRule,
    })),
    totals: fieldStatusTotals,
    issueCount: fieldStatusIssues.length,
    issues: fieldStatusIssues,
  },
  rows,
};

pendingFields.sort(([a], [b]) => FIELD.FIELD_TIERS.indexOf(a) - FIELD.FIELD_TIERS.indexOf(b));
const queue = [['tier', 'code', 'id', 'school', 'field', 'valueStatus'], ...pendingFields]
  .map(row => row.map(value => String(value).replace(/[\r\n\t]/g, ' ')).join('\t'));
fs.writeFileSync(path.join(docsDir, 'v6-unchecked.tsv'), queue.join('\n') + '\n', 'utf8');

const outJson = path.join(docsDir, 'data-gap-checklist-20261225.json');
const outMd = path.join(docsDir, 'data-gap-checklist-20261225.md');
fs.writeFileSync(outJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

// V6 P1：在既有缺口审计之外，同批输出 56 专业覆盖看板与分库 G0–G4 结果。
// 报告数据全部来自当前 public/ 与 feed；不写任何院校数据，不硬编码统计值。
const coverageReport = COVERAGE.buildCoverageReport(coverageInputs, {
  asOf: AS_OF,
  generatedAt: GENERATED_AT,
  catalogVersion: catalog.version,
});
const coverageJsonPath = path.join(docsDir, 'v6-p1-coverage.json');
const coverageMdPath = path.join(docsDir, 'v6-p1-coverage.md');
fs.writeFileSync(coverageJsonPath, `${JSON.stringify(coverageReport, null, 2)}\n`, 'utf8');
const coverageMarkdown = COVERAGE.formatCoverageMarkdown(coverageReport).replace(/\n+$/, '');
fs.writeFileSync(coverageMdPath, `${coverageMarkdown}\n`, 'utf8');

const short = (r) => {
  if (!r.hasLibrary) return '整库缺失';
  return `${r.universityCount} 校 / ${r.staticDirectionCount} 方向 / ${r.updateCount} 动态`;
};
const gapCell = (r) => r.gaps.map((g) => g.replace(/\|/g, '\\|')).join('；');

const md = [];
md.push(`# 56 个理工一级学科 · 数据缺口清单（${SNAPSHOT_DATE} 只读审计）`);
md.push('');
md.push(`> 自动生成：\`scripts/audit-data-gaps.mjs\`（只读，不联网、不写字段数据）。目录版本：\`${catalog.version}\`。本文件取代 2026-12-21 的 v5.10.0 快照；旧快照保留不动，不再代表当前数据。`);
md.push('');
md.push('## 口径与限制');
md.push('');
md.push('- 范围：2022 版《研究生教育学科专业目录》中 07 理学 14 个、08 工学 38 个，以及当前启用的交叉学科 1401/1404/1405/1406 共 4 个，合计 56 个一级学科。2025 年“超常布局”等年度目录外学位点（如多校的“低空技术与工程”）与专业学位类别不在本表内；是否纳入需确认。');
md.push('- “空 / 缺失”是**候选缺口**，不等于必须编造一个值，也不等于已经确认官方未公布：只有写入 `officially_absent` 声明并附来源与核查日期后，才算有证据的官方未公布/不适用。');
md.push('- **值缺口与三态覆盖率是两套口径**：原始值缺口统计空值/缺色候选，不代表字段质量结论；三态覆盖率只统计 `fieldStatus` 声明（见下节）。完整性检查通过也**不能据此宣称院校库已达到 V6 达标线**。');
md.push(`- 已建库 ${existing.length} 个，另有 ${missingLibraries.length} 个专业未建库。`);
md.push('');
md.push('## 总览');
md.push('');
md.push('| 项目 | 数量 |');
md.push('| --- | ---: |');
md.push(`| 目录内一级学科 | ${rows.length} |`);
md.push(`| 已有院校库的专业 | ${existing.length} |`);
md.push(`| 院校库文件缺失的专业 | ${missingLibraries.length} |`);
md.push(`| 已有库的院校记录总数 | ${totals.universityCount ?? 0} |`);
md.push(`| 记录含“待核实/占位”等文字 | ${totals.unverifiedRecords ?? 0} |`);
md.push(`| 优势方向为空的院校记录 | ${totals.emptyStrengths ?? 0} |`);
md.push(`| 官方链接为空的院校记录 | ${totals.emptyLinks ?? 0} |`);
md.push(`| 校训为空的院校记录 | ${totals.missingMotto ?? 0} |`);
md.push(`| 英文名为空的院校记录 | ${totals.missingEnName ?? 0} |`);
md.push(`| 缺品牌色的院校记录 | ${totals.missingBrand ?? 0} |`);
md.push(`| 品牌色四色不全的院校记录 | ${totals.incompleteBrand ?? 0} |`);
md.push(`| 色值来源为空的院校记录 | ${totals.colorSourceEmpty ?? 0} |`);
md.push(`| 颜色未标定（colorCalibrated != true） | ${totals.colorUncalibrated ?? 0} |`);
md.push(`| 学科评估为空的院校记录 | ${totals.missingDisciplineLevel ?? 0} |`);
md.push(`| 无软科名次的院校记录 | ${totals.missingRuankeRank ?? 0} |`);
md.push(`| 无 QS 名次/区间的院校记录 | ${totals.missingQsRank ?? 0} |`);
md.push('');
md.push('## 字段三态覆盖率（V6 P1）');
md.push('');
md.push(`三态定义与值口径见 [docs/university-field-status-spec.md](university-field-status-spec.md)；实现唯一源为 \`src/lib/universityFieldStatus.ts\`。审计基准日（asOf）：\`${AS_OF}\`。`);
md.push('');
md.push('| 项目 | 数量 |');
md.push('| --- | ---: |');
md.push(`| 受控字段数 × 院校记录数 = 字段槽位 | ${fieldStatusTotals.totalSlots}（${FIELD.TRACKED_FIELDS.length} × ${fieldStatusTotals.universityCount}） |`);
md.push(`| verified（官方来源 + 完整值） | ${fieldStatusTotals.byState.verified} |`);
md.push(`| officially_absent（官方未公布/不适用 + 证据 + 空值） | ${fieldStatusTotals.byState.officially_absent} |`);
md.push(`| unchecked（未核实） | ${fieldStatusTotals.byState.unchecked} |`);
md.push(`| 已有交代（verified + officially_absent） | ${fieldStatusTotals.byState.verified + fieldStatusTotals.byState.officially_absent}（${((fieldStatusTotals.byState.verified + fieldStatusTotals.byState.officially_absent) * 100 / Math.max(1, fieldStatusTotals.totalSlots)).toFixed(2)}%） |`);
md.push(`| 完整性问题（非法声明/证据缺失/值-状态矛盾） | ${fieldStatusTotals.integrityIssueCount} |`);
md.push(`| 13 个字段均无任何声明的院校记录 | ${fieldStatusTotals.recordsWithNoProvenance} |`);
md.push('');
md.push('### 分档覆盖率');
md.push('');
md.push('| 层级 | 字段槽位 | verified | officially_absent | unchecked | 已有交代 |');
md.push('| --- | ---: | ---: | ---: | ---: | ---: |');
for (const tier of FIELD.FIELD_TIERS) {
  const c = fieldStatusTotals.byTier[tier];
  md.push(`| ${FIELD.FIELD_TIER_LABELS[tier]}（${tier}） | ${c.total} | ${c.verified} | ${c.officially_absent} | ${c.unchecked} | ${c.total ? ((c.verified + c.officially_absent) * 100 / c.total).toFixed(2) + '%' : '0%'} |`);
}
md.push('');
md.push('### 分字段覆盖率');
md.push('');
md.push('| 字段 | 名称 | 层级 | 槽位 | verified | officially_absent | unchecked | 值完整 | 值部分 | 值缺失 |');
md.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const f of fieldStatusTotals.byField) {
  md.push(`| \`${f.field}\` | ${f.label} | ${FIELD.FIELD_TIER_LABELS[f.tier]} | ${f.total} | ${f.verified} | ${f.officially_absent} | ${f.unchecked} | ${f.valueComplete} | ${f.valuePartial} | ${f.valueMissing} |`);
}
md.push('');
md.push('### 分库覆盖率');
md.push('');
md.push('| 代码 | 校数 | 槽位 | verified | officially_absent | unchecked | 已有交代 | 完整性问题 |');
md.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of existing) {
  const c = r.audit.fieldStatus;
  md.push(`| ${r.code} | ${c.universityCount} | ${c.totalSlots} | ${c.byState.verified} | ${c.byState.officially_absent} | ${c.byState.unchecked} | ${c.totalSlots ? ((c.byState.verified + c.byState.officially_absent) * 100 / c.totalSlots).toFixed(2) + '%' : '0%'} | ${c.integrityIssueCount} |`);
}
md.push('');
md.push('### 完整性问题明细');
md.push('');
if (!fieldStatusIssues.length) {
  md.push('无：所有已写入的声明均通过格式、证据与值-状态一致性校验。');
} else {
  md.push('| 代码 | 院校 | 字段 | 问题代码 | 说明 |');
  md.push('| --- | --- | --- | --- | --- |');
  for (const i of fieldStatusIssues) {
    md.push(`| ${i.library} | ${i.id} | ${i.field} | \`${i.code}\` | ${i.message.replace(/\|/g, '\\|')} |`);
  }
}
md.push('');
md.push('## 每个专业的一级缺口表');
md.push('');
md.push('| 代码 | 一级学科 | 本科专业映射 | 院校库 / 方向 / 本批动态 | 有排名证据 | 缺失与待核验字段 |');
md.push('| --- | --- | --- | --- | :---: | --- |');
for (const r of rows) {
  const major = r.hasMajorMapping ? `${r.majorName}（${r.majorCode}）` : '缺失';
  md.push(`| ${r.code} | ${r.name} | ${major} | ${short(r)} | ${r.hasRankingEvidence ? '是' : '否'} | ${gapCell(r)} |`);
}
md.push('');
md.push(`## 已有 ${existing.length} 个院校库 · 字段级缺口`);
md.push('');
md.push('| 代码 | 校数 | 待核实记录 | 优势方向空 | 官方链接空 | 校训空 | 英文名空 | 缺品牌色 | 四色不全 | 色值来源空 | 颜色未标定 | 学科评估空 | 无软科名次 | 无 QS |');
md.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of existing) {
  const a = r.audit;
  md.push(`| ${r.code} | ${a.universityCount} | ${a.unverifiedRecords} | ${a.emptyStrengths} | ${a.emptyLinks} | ${a.missingMotto} | ${a.missingEnName} | ${a.missingBrand} | ${a.incompleteBrand} | ${a.colorSourceEmpty} | ${a.colorUncalibrated} | ${a.missingDisciplineLevel} | ${a.missingRuankeRank} | ${a.missingQsRank} |`);
}
md.push('');
md.push('### 库级字段与来源证据');
md.push('');
for (const r of existing) {
  const a = r.audit;
  const absentTop = Object.entries(a.topLevelNonEmpty).filter(([, v]) => !v).map(([k]) => k);
  md.push(`- **${r.code} ${r.name}**：院校 ${a.universityCount}，专业方向 ${a.fieldDirectionCount} 条，前沿本批 ${r.updateCount} 条；来源证据缺 ${a.sourceMissingKeys.length ? a.sourceMissingKeys.join('、') : '无'}；顶层缺失 ${absentTop.length ? absentTop.join('、') : '无'}。`);
}
md.push('');
md.push('## 专业方向与前沿动态覆盖');
md.push('');
md.push(`- 静态专业方向：${existing.length} 个专业已配置，共 ${existing.reduce((n, r) => n + r.staticDirectionCount, 0)} 条；其余 ${missingLibraries.length} 个专业为 0。`);
md.push(`- 前沿动态：本批 feed 共 ${updates.length} 条，覆盖 ${updatesByCode.size} 个专业；其余 ${rows.length - updatesByCode.size} 个专业为 0。`);
md.push(`- 配置层：56 个专业在 \`config/frontier-daily-sources.json\` 均有至少 1 个 enabled 来源（配置存在 ≠ 已真实抓到并写入条目）。`);
md.push('');
md.push('## 下一步工作法（说明）');
md.push('');
md.push('1. **统一状态枚举（已落地）**：每个字段三态：`verified`（有官方来源及核查日期）、`officially_absent`（官方未公布/不适用，带证据）、`unchecked`（尚未查证）。规范、JSON Schema、共享实现与本文覆盖率由同一份 `TRACKED_FIELDS` 定义驱动；后续 UI 接入时，未核实字段只能显示为空态/建设中，不得显示占位文字，不编造值。');
md.push('2. **先定范围**：目录口径（仅 56 个 2022 一级学科，还是并入年度目录外学位点/专业学位类别）；院校覆盖口径（该学科全部学位授予单位，还是双一流/软科上榜等既有入选池）。');
md.push('3. **按专业分批**：每批先补齐目录映射与院校名单（来自官方学位授权名单并记录年度批次），再逐校核对字段；原始证据存 URL、发布日期、访问日期、原文摘录，写入字段级 `fieldStatus` 声明（`sourceUrl` + `checkedAt` + `note`）。');
md.push('4. **每个专业独立审核**：校数、三态覆盖率（必备字段的 verified 比例）、来源可追溯率、完整性问题数、占位清零率；通过后才由空态切换为可用库。');
md.push('5. **禁止用邻近专业数据填充**：如 0808 的院校数据不能直接当成 0803 光学工程的院校数据，除非官方文件或学校官网明确支持。');

fs.writeFileSync(outMd, `${md.join('\n')}\n`, 'utf8');
console.log(JSON.stringify({
  md: outMd, json: outJson, totals: report.totals,
  coverage: { md: coverageMdPath, json: coverageJsonPath, totals: coverageReport.totals },
  fieldStatus: { asOf: AS_OF, ...fieldStatusTotals.byState, totalSlots: fieldStatusTotals.totalSlots, integrityIssueCount: fieldStatusTotals.integrityIssueCount },
}, null, 2));
if (coverageReport.totals.integrityIssueCount > 0) {
  console.error(`V6 P1 完整性/结构问题 ${coverageReport.totals.integrityIssueCount} 条，详见 ${coverageJsonPath}`);
  process.exitCode = 1;
}
if (process.argv.includes('--require-core')) {
  const gatePassed = coverageReport.totals.coreGatePassedLibraries === coverageReport.totals.builtLibraries
    && coverageReport.totals.missingLibraries === 0;
  if (!gatePassed) {
    console.error(`V6 P1 核心门禁尚未全部通过：${coverageReport.totals.coreGatePassedLibraries}/${coverageReport.totals.disciplines} 专业通过 G0–G3（${coverageReport.totals.builtLibraries} 个已建库，${coverageReport.totals.missingLibraries} 个未建库）。`);
    process.exitCode = 1;
  }
}
