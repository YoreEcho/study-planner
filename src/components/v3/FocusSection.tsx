/**
 * 主界面「专注时长」卡（V4.16）
 * ============================================================
 * 结构：顶部分段（最近一周 / 按月查看）→ 中部组合图（柱 + 平均虚线，同一个
 * SVG 共享坐标）→ 下方两个统计位（当日/当月学习 + 总时长）。
 *
 * ★ 几何全部来自 src/lib/focusStats.ts 的纯函数（单测覆盖），本文件只做映射：
 *   buildWeekSeries / buildMonthSeries → focusChartGeometry → SVG 元素。
 *   组件内禁止出现 viewBox 字面量（300/100）与任何自算几何。
 *
 * 数据：props.log 是 App.tsx 经 focusList() 拉到的全表（挂件计时 session 落盘），
 * props.today 是主界面已有的 'YYYY-MM-DD'（todayStr 同源）。
 */
import React, { useEffect, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import SegmentedControl from './SegmentedControl'
import type { FocusDayLog } from '../../types'
import {
  FOCUS_CHART_H,
  FOCUS_CHART_W,
  RAIL_CHART_MAX_H,
  RAIL_CHART_MIN_H,
  buildMonthSeries,
  buildWeekSeries,
  focusChartGeometry,
  focusMinutesText,
  totalFocusSeconds
} from '../../lib/focusStats'

interface FocusSectionProps {
  log: FocusDayLog
  today: string // 'YYYY-MM-DD'
  /**
   * V4.17 E1 策略 B：右栏单卡视图（活跃卡全高）时为 true。
   * 图表盒子 .fc-chart-box 由 CSS 拉到 fc-wrap 剩余高度，组件用
   * ResizeObserver 实测盒子 {w,h}，按宽高比反推 viewBox 高并夹在
   * [RAIL_CHART_MIN_H, RAIL_CHART_MAX_H]，使 SVG 内容恰好铺满盒子
   * （无 letterbox、统计位永不被切出可视区）。非 fill 恒用 FOCUS_CHART_H，
   * 窄窗三卡态行为逐字不变。
   */
  fill?: boolean
}

const FocusSection: React.FC<FocusSectionProps> = ({ log, today, fill = false }) => {
  const [view, setView] = useState<'week' | 'month'>('week')
  /** 图表 viewBox 高：非 fill 恒 FOCUS_CHART_H；fill 时由 ResizeObserver 动态推算 */
  const [chartH, setChartH] = useState(FOCUS_CHART_H)
  /** fill 态图表盒子：RO 实测它拿到的剩余高度，几何仍全部出自 focusStats 纯函数 */
  const boxRef = useRef<HTMLDivElement | null>(null)

  const totalSec = totalFocusSeconds(log)

  useEffect(() => {
    if (!fill) {
      // 降级回三卡同屏（窗口缩窄/变矮）：立即归还默认高，不留单卡态的拉伸几何
      setChartH(FOCUS_CHART_H)
      return
    }
    const box = boxRef.current
    if (!box) return
    // clamp 上下限必须来自 focusStats 常量（组件内禁字面量几何的既有纪律）
    const clampChartH = (n: number): number =>
      Math.min(RAIL_CHART_MAX_H, Math.max(RAIL_CHART_MIN_H, n))
    const measure = (): void => {
      const w = box.clientWidth
      const h = box.clientHeight
      // 隐藏态（卡片 display:none，滚轮切到别的卡）或首帧前：盒子 0 尺寸，
      // 保持默认高不跳变；切回本卡时 RO 会再fire 一次真实尺寸。
      if (w === 0 || h === 0) return
      setChartH(clampChartH(Math.round((h * FOCUS_CHART_W) / w)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    return () => ro.disconnect()
    // totalSec 进 deps：空日志（无 SVG 无盒子）→ 挂件记了一笔后盒子才挂载，
    // 此时重跑一次 effect 才能观测到盒子；日志非空期间盒子不卸载，无额外开销。
  }, [fill, totalSec])

  const points =
    view === 'week' ? buildWeekSeries(log, today) : buildMonthSeries(log, today)
  const geo = focusChartGeometry(points, chartH)
  // 左统计位：周视图取当天秒数；月视图取当月累加（本月是月序列的末点）
  const leftSec =
    view === 'week' ? (log[today] ?? 0) : (points[points.length - 1]?.seconds ?? 0)

  return (
    <div className={'fc-wrap' + (fill ? ' fill' : '')}>
      <div className="fc-seg">
        <SegmentedControl
          value={view}
          options={[
            { value: 'week', label: '最近一周' },
            { value: 'month', label: '按月查看' }
          ]}
          onChange={setView}
        />
      </div>

      {totalSec === 0 ? (
        /* 空态：日志为空 → 虚线占位框 + 引导文案（不渲染 SVG） */
        <Box className="fc-empty">
          <div>还没有专注记录</div>
          <span className="fc-empty-sub">在桌面挂件里开始一次专注，这里就会出现统计</span>
        </Box>
      ) : (
        <div className="fc-chart-box" ref={boxRef}>
          <svg
            className="fc-chart"
            viewBox={`0 0 ${FOCUS_CHART_W} ${chartH}`}
            role="img"
            aria-label="专注时长统计图"
          >
          {/* 每个 slot 一条竖直网格线（与柱同坐标，取 slot 中心） */}
          {points.map((p, i) => {
            const b = geo.bars[i]
            if (!b) return null
            const cx = b.x + b.w / 2
            return (
              <line
                key={`grid-${p.key}`}
                className="fc-grid"
                x1={cx}
                x2={cx}
                y1={geo.plotTop}
                y2={geo.plotBottom}
              />
            )
          })}
          {/* 非零柱 + 柱顶数值（零值不画柱也不标数值，仅保留 x 轴标签） */}
          {points.map((p, i) => {
            const b = geo.bars[i]
            if (!b || b.h <= 0) return null
            return (
              <g key={`bar-${p.key}`}>
                <rect
                  className={`fc-bar${p.highlight ? ' on' : ''}`}
                  x={b.x}
                  y={b.y}
                  width={b.w}
                  height={b.h}
                  rx={2}
                />
                <text className="fc-val" x={b.x + b.w / 2} y={b.y - 3} textAnchor="middle">
                  {focusMinutesText(p.seconds)}
                </text>
              </g>
            )
          })}
          {/* 平均折线（虚线）+ 右端小标签「均 N」 */}
          <line
            className="fc-avg"
            x1={geo.plotLeft}
            x2={geo.plotRight}
            y1={geo.avgLineY}
            y2={geo.avgLineY}
          />
          <text className="fc-avg-label" x={geo.plotRight} y={geo.avgLineY - 3} textAnchor="end">
            均 {focusMinutesText(geo.avgSeconds)}
          </text>
          {/* x 轴标签（零值日期也保留）。
              ★ 基线取 chartH - 4 而非 - 2：11px 字降部约 2.5px，- 2 时底边
                超出 viewBox 高 100 约 0.4~0.9px 被裁（2026-10-18 探针四档实测）。
                fill 态 chartH 动态变化，基线必须跟着走（focusStats 同款结论）。 */}
          {points.map((p, i) => {
            const b = geo.bars[i]
            if (!b) return null
            return (
              <text
                key={`x-${p.key}`}
                className={`fc-x${p.highlight ? ' on' : ''}`}
                x={b.x + b.w / 2}
                y={chartH - 4}
                textAnchor="middle"
              >
                {p.label}
              </text>
            )
          })}
        </svg>
        </div>
      )}

      <div className="fc-stats">
        <div className="fc-stat">
          <div className="fc-stat-label">{view === 'week' ? '当日学习' : '当月学习'}</div>
          <div className="fc-stat-num">
            <b>{focusMinutesText(leftSec)}</b>
            <span className="fc-stat-unit"> 分钟</span>
          </div>
        </div>
        <div className="fc-stat">
          <div className="fc-stat-label">总时长</div>
          <div className="fc-stat-num">
            <b>{focusMinutesText(totalSec)}</b>
            <span className="fc-stat-unit"> 分钟</span>
          </div>
        </div>
      </div>
    </div>
  )
}

export default FocusSection
