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
 * 信息优先级（决定哪一项可截断）：
 *   标题（1 行，可省略）> 日期（右对齐，不截断）> 来源（不截断，色=品牌）
 *   > 摘要（1 行，可省略）。来源决定「要不要点开」，摘要只决定「现在点还是待会点」。
 */
import React from 'react'
import Box from '@mui/material/Box'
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
  freshness?: { days: number | null; stale: boolean }
}

/** 'YYYY-MM-DD' → 'MM-DD'（列表里年份是噪声：动态只谈最近几周） */
function shortDate(publishedAt: string): string {
  return publishedAt.length === 10 ? publishedAt.slice(5) : publishedAt
}

const FrontierCard: React.FC<FrontierCardProps> = ({
  directions,
  directionNote,
  updates,
  view,
  onViewChange,
  freshness
}) => {
  const stale = Boolean(freshness?.stale)

  return (
    <Box className="fr-wrap">
      {/* 分段控件 + 陈旧提示同一行：提示**不许**放在列表底部 —— 方向视图 6 条会
          溢出滚动（实测 scrollHeight-clientHeight=260），把提示推到可视区之外，
          等于「必须显式提示」没有兑现。同一行则两个视图都常驻可见。
          计数直接写在标签里，省掉一行冗余计数（右栏宽度没有余量）。 */}
      <Box className="fr-head">
        <Box className="seg fr-seg" role="tablist" aria-label="前沿内容视图">
          <Box
            component="span"
            role="tab"
            aria-selected={view === 'updates'}
            tabIndex={view === 'updates' ? 0 : -1}
            className={view === 'updates' ? 'on' : ''}
            onClick={() => onViewChange('updates')}
            onKeyDown={(e: React.KeyboardEvent) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onViewChange('updates')
              }
            }}
          >
            动态 {updates.length}
          </Box>
          <Box
            component="span"
            role="tab"
            aria-selected={view === 'directions'}
            tabIndex={view === 'directions' ? 0 : -1}
            className={view === 'directions' ? 'on' : ''}
            onClick={() => onViewChange('directions')}
            onKeyDown={(e: React.KeyboardEvent) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onViewChange('directions')
              }
            }}
          >
            方向 {directions.length}
          </Box>
        </Box>

        {/* 陈旧提示只降级不隐藏（文档 §六）：内容照常可读，但必须知道自己看的是旧数据。
            颜色全局独占 warn（橙），「橙色出现 = 内容过期」一对一，不需要额外解释。 */}
        {stale ? (
          <Box className="fr-stale">
            {freshness?.days === null ? '暂无更新记录' : `${freshness?.days} 天未更新`}
          </Box>
        ) : null}
      </Box>

      {view === 'updates' ? (
        updates.length === 0 ? (
          <Box className="fr-empty">本期暂无更新</Box>
        ) : (
          <Box className="fr-list">
            {updates.map((u) => (
              <Box className="fr-item" key={u.id}>
                <Box className="fr-l1">
                  <button
                    type="button"
                    className="fr-title"
                    title={`在浏览器打开「${u.sourceName}」`}
                    onClick={() => void uniOpenLink(u.sourceUrl)}
                  >
                    {u.title}
                  </button>
                  {/* 跨学科只做 1 个字的徽标：完整代码在 title 里，不占行宽。
                      条目不复制 —— 同一条在 0810 与 0839 下命中是同一个 id。 */}
                  {u.crossDiscipline || u.disciplineCodes.length > 1 ? (
                    <span className="fr-cross" title={`跨学科：${u.disciplineCodes.join('、')}`}>
                      跨
                    </span>
                  ) : null}
                  <span className="fr-date">{shortDate(u.publishedAt)}</span>
                </Box>
                <Box className="fr-l2">
                  <span className="fr-src">{u.sourceName}</span>
                  <span className="fr-sum">{u.summary}</span>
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
