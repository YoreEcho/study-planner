/**
 * 右栏「前沿」卡：前沿方向 + 近期动态（2026-12-14 用户拍板合并）
 * ============================================================================
 * 为什么是「一张卡两个视图」而不是「新增第四张卡 / 独立窗口」━━━━━━━━━━━━━━━
 *   · 右栏 760 窗下活跃卡实测 278px，三卡已贴住各自 min-height 地板、溢出 0.00px；
 *     第 4 卡（下限 52px + gap 12）必然溢出 —— 加卡这条路物理上走不通。
 *   · 方向 6 条 × 60px + 动态 5 条 × 52px = 560px，同卡上下堆叠后两边各剩 1–2 行，
 *     两个内容都看不全；分段切换能保证每屏 3–4 条完整条目。
 *   · 两个视图是**不同内容**（长期方向 / 时效动态），不是同一批数据的两种视角，
 *     所以分段语义成立，不是重蹈 T06「取消分段切换」那次。
 *
 * 交互口径（与 T06 一致，勿改）：
 *   点条目标题 = 直接 uniOpenLink(外链)，**不做详情弹层**。护栏
 *   tests/qa-v414-detail-dialogs.test.ts 已把「点击 = uniOpenLink」钉死。
 *
 * V5.2 信息层级（Apple 式克制留白，不堆信息）：
 *   标题（最多两行）→ 来源标签 + 跨学科徽标 + 日期一行 → 摘要（最多两行）。
 *   来源用低饱和胶囊标签 + 实心点标识，长名称不挤压日期。
 */
import React from 'react'
import Box from '@mui/material/Box'
import { useElasticHighlight } from '../../lib/useElasticHighlight'
import type { FieldDirection, FrontierUpdate } from '../../types'
import { uniOpenLink } from '../../ipc'
import FieldDirectionCard from './FieldDirectionCard'

/** 前沿卡的两个视图：动态（时效内容，默认）/ 方向（长期内容） */
export type FrontierView = 'updates' | 'directions'

interface FrontierCardProps {
  directions: FieldDirection[]
  /** 方向列表底部说明（沿用 FieldDirectionCard 的 note） */
  directionNote?: string
  /** 本专业可见的动态（已在调用侧用 pickUpdatesForDiscipline 过滤并排序） */
  updates: FrontierUpdate[]
  view: FrontierView
  onViewChange: (view: FrontierView) => void
  /** 陈旧判定（computeFreshness 结果）；未传或 stale=false 时不显示提示 */
  freshness?: { days: number | null; stale: boolean; latest?: string | null }
  updateSource?: string
}

/** 'YYYY-MM-DD' → 'MM-DD'（列表里年份是噪声：动态只谈最近几周） */
function shortDate(publishedAt: string): string {
  return publishedAt.length === 10 ? publishedAt.slice(5) : publishedAt
}

function sourceClass(sourceName: string): string {
  const name = sourceName.toLowerCase()
  if (name.includes('pubmed')) return 'fr-src-pubmed'
  if (name.includes('semantic')) return 'fr-src-semantic'
  if (name.includes('ieee')) return 'fr-src-ieee'
  if (name.includes('arxiv')) return 'fr-src-arxiv'
  if (name.includes('openalex')) return 'fr-src-openalex'
  if (name.includes('crossref')) return 'fr-src-crossref'
  return ''
}
const FrontierCard: React.FC<FrontierCardProps> = ({
  directions,
  directionNote,
  updates,
  view,
  onViewChange,
  updateSource,
  freshness
}) => {
  const stale = Boolean(freshness?.stale)
  const dateLabel = freshness?.latest ? [updateSource, '最新发表 ' + freshness.latest].filter(Boolean).join(' · ') : undefined
  const viewIndex = view === 'updates' ? 0 : 1
  const { rootRef, pillRef, itemRefs } = useElasticHighlight<HTMLDivElement>(viewIndex, 2)

  return (
    <Box className="fr-wrap">
      {/* 分段控件 + 陈旧提示同一行：提示**不许**放在列表底部 —— 方向视图 6 条会
          溢出滚动（实测 scrollHeight-clientHeight=260），把提示推到可视区之外，
          等于「必须显式提示」没有兑现。同一行则两个视图都常驻可见。
          计数直接写在标签里，省掉一行冗余计数（右栏宽度没有余量）。 */}
      <Box className="fr-head">
      {/* Codex 复审 R4：这里原本用标签页语义，却没有对应的面板、关联属性与
          Roving Tabindex —— 读屏用户会以为进入了标签页，但语义是断的。
          两个视图只是同一张卡里的内容切换，不是页面级标签页，改用带名称的 group +
          原生 button + aria-pressed：Enter/Space 由原生按钮提供，读屏能读出「已按下」。 */}
      <Box ref={rootRef} className="seg fr-seg" role="group" aria-label="前沿内容视图">
        <div ref={pillRef} className="seg-pill" aria-hidden="true" />
        <button
          type="button"
          ref={(el) => { itemRefs.current[0] = el }}
          aria-pressed={view === 'updates'}
          className={view === 'updates' ? 'on' : ''}
          onClick={() => onViewChange('updates')}
        >
          动态 {updates.length}
        </button>
        <button
          type="button"
          ref={(el) => { itemRefs.current[1] = el }}
          aria-pressed={view === 'directions'}
          className={view === 'directions' ? 'on' : ''}
          onClick={() => onViewChange('directions')}
        >
          方向 {directions.length}
        </button>
      </Box>

        {/* 陈旧提示只降级不隐藏（文档 §六）：内容照常可读，但必须知道自己看的是旧数据。
            颜色全局独占 warn（橙），「橙色出现 = 内容过期」一对一，不需要额外解释。 */}
        {view === 'updates' && (stale ? (
          <Box className="fr-stale" title={dateLabel}>
            {freshness?.days === null ? '暂无更新记录' : `${freshness?.days} 天未更新`}
          </Box>
        ) : freshness?.latest ? (
          <time className="fr-latest" dateTime={freshness.latest} title={dateLabel} aria-label={dateLabel}>
            最新 {shortDate(freshness.latest)}
          </time>
        ) : null)}
      </Box>

      {view === 'updates' ? (
        updates.length === 0 ? (
          <Box className="fr-empty">本期暂无更新</Box>
        ) : (
          <Box className="fr-list">
            {updates.map((u) => (
              <Box className="fr-item" key={u.id}>
                <button
                  type="button"
                  className="fr-title"
                  title={`在浏览器打开「${u.sourceName}」`}
                  onClick={() => void uniOpenLink(u.sourceUrl)}
                >
                  {u.title}
                </button>
                <Box className="fr-meta">
                  <span
                    className={`fr-src ${sourceClass(u.sourceName)}`.trim()}
                    title={`来源：${u.sourceName}`}
                  >
                    {u.sourceName}
                  </span>
                  {/* 跨学科只做 1 个字的徽标：完整代码在 title 里，不占行宽。
                      条目不复制 —— 同一条在 0810 与 0839 下命中是同一个 id。 */}
                  {/* Codex 复审非阻塞建议 R3：title 不能作为唯一可访问名称
                      （部分读屏不读 title，触屏也看不到），补 aria-label 明确语义。 */}
                  {u.crossDiscipline || u.disciplineCodes.length > 1 ? (
                    <span
                      className="fr-cross"
                      role="img"
                      aria-label={`跨学科：${u.disciplineCodes.join('、')}`}
                      title={`跨学科：${u.disciplineCodes.join('、')}`}
                    >
                      跨
                    </span>
                  ) : null}
                  <span className="fr-date" title={`发布日期：${u.publishedAt}`}>{shortDate(u.publishedAt)}</span>
                </Box>
                <Box className="fr-sum" title={u.summary}>
                  {u.summary}
                </Box>
              </Box>
            ))}
          </Box>
        )
      ) : directions.length > 0 ? (
        <FieldDirectionCard fields={directions} note={directionNote} />
      ) : (
        <Box className="fr-empty">本专业前沿方向待录入</Box>
      )}
    </Box>
  )
}

export default FrontierCard
