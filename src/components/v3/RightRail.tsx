/**
 * 右栏「单卡视图」迷你头条（V4.17 E1）
 * ============================================================
 * 宽 >860px 且高 >600px（App.tsx railMode）时，右栏只显示一张全高活跃卡，
 * 另两卡折叠成 44px 迷你头条（.rail-strip）待命：左=语义色圆点+标题，
 * 右=关键数字+›；点头条即切回该卡（键盘 Tab 可达、Enter 触发）。
 *
 * ★ 为什么是真实 <button> 而不是 div+onClick ━━━━━━━━━━━━━━━━━━━━━━━━━
 *   倒计日卡早年用 role="button"+tabIndex 手搓过一套，本项目已有教训：
 *   手搓角色丢浏览器原生语义（读屏器不报"按钮"、Enter/Space 不触发）。
 *   头条是纯点击交互，没有任何理由不用原生按钮。
 *
 * ★ 样式全部在 v3.css 的 .rail-strip 段（位于 .fc-wrap 之前，避开
 *   v4-16 护栏对 .fc-* 段的裸 hex/px 扫描），本文件只产类名与结构。
 *
 * items 顺序由 App.tsx 的 railItems 决定：固定「专注→倒计日→前沿」去掉活跃者。
 */
import React from 'react'

/** 右栏三卡的键（与 App.tsx activeCard / 三张卡的 DOM 顺序一致） */
export type RailCardKey = 'focus' | 'countdown' | 'field'

/** 头条的语义色档（圆点底色 + 数字颜色；映射见 v3.css .rs-dot / .rs-value） */
export type RailTone = 'brand' | 'danger' | 'warn' | 'muted'

export interface RailItem {
  key: RailCardKey
  title: string
  value: string
  tone: RailTone
}

interface RightRailProps {
  items: ReadonlyArray<RailItem>
  onPick: (key: RailCardKey) => void
}

const RightRail: React.FC<RightRailProps> = ({ items, onPick }) => (
  <>
    {/* 按位置保留按钮和键盘焦点，内容随卡片切换。 */}
    {items.map((item, slot) => (
      <button
        key={slot}
        type="button"
        className="rail-strip"
        aria-label={'切换到' + item.title + '卡'}
        onClick={() => onPick(item.key)}
      >
        <React.Fragment key={item.key}>
          <span className={'rs-dot ' + item.tone} />
          <span className="rs-title">{item.title}</span>
          <span className={'rs-value ' + item.tone}>{item.value}</span>
        </React.Fragment>
        <span className="rs-chev">›</span>
      </button>
    ))}
  </>
)

export default RightRail
