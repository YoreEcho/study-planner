/**
 * 「近期动态」内置数据集（路线 A：随应用版本发布，见 docs/frontier-updates-and-discipline-expansion-plan.md §3.4）
 *
 * ⚠️ 内容硬规则（不可绕过）：
 *   1. 每条必须有可打开的 `sourceUrl`（https）与**真实** `publishedAt`，禁止编造；
 *   2. 摘要只写「编辑概述 / 原文摘要」，不存全文（schema 用 additionalProperties:false 封死）；
 *   3. 录入后必跑 `npm run verify:frontier`（规则与客户端同源于 src/lib/frontierUpdates.ts）。
 *
 * 当前批次 2026-11-26：3 条，全部可回源核对（新华社 / 中国新闻网 / 3GPP）。
 * 新增批次：在 `frontier-updates/` 下加一个 `YYYY-MM-DD.json`，再把最新一批 import 进来
 * —— 这里刻意只 import 一份，避免多批次条目混杂后「哪条属于哪期」不可追溯。
 *
 * ★ edition 是**批次发布日**，不是数据覆盖的日期范围；界面用它算「内容已 N 天未更新」。
 *   若长期不录新批次，界面会如实显示陈旧，这是设计要求（不许把旧内容渲染成最新）。
 */
import type { FrontierUpdate, FrontierUpdateDataset } from '../types'
import { asFrontierDataset } from '../lib/frontierUpdates'
import raw from './frontier-updates/2026-11-26.json'

export const FRONTIER_DATASET: FrontierUpdateDataset = asFrontierDataset(raw)

/** 最新批次里的全部条目（跨专业；取某专业的用 pickUpdatesForDiscipline） */
export const frontierUpdates: FrontierUpdate[] = FRONTIER_DATASET.items

/** 最新批次发布日 'YYYY-MM-DD'（陈旧判定基线） */
export const frontierEdition: string = FRONTIER_DATASET.edition
