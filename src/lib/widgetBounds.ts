/**
 * 桌面挂件窗口几何纯函数（V4.1 阶段 2~4 · 视觉稿 :325 / :535-537）
 *
 * 铁律：纯模块 —— 不 import electron、不读 `screen`、不写盘。
 * 屏幕相关判定全部由调用方把 `workArea` 传进来（主进程从 `screen.getPrimaryDisplay()` 取），
 * 这样本模块可单测，也保证「持久化坐标」与 `workArea` 用同一坐标系。
 *
 * 视觉稿来源（逐项照抄，不自造）：
 *   - 综合态 320 × 420          稿子 :535
 *   - 折叠态 320 × 56           稿子 :536（★ V4.20 起实际为 74，V4.23 起 82，V4.25 起 94，见 WIDGET_COLLAPSED_H）
 *   - 最小尺寸 260 × 180        稿子 :537（改自原 main.ts 的 200×140，见冲突①）
 *   - 距屏幕边缘 24px           稿子 :325
 *
 * ★★ 高度的真实来源是「渲染层实测内容高度」，不是这里的常量 ━━━━━━━━━━━━━━━━━━
 *   420 只是**首屏兜底值**：稿子给的是「应该多大」，不是「实际需要多大」。
 *   四模块全开时内容自然高度 > 420，若把 420 当权威值硬塞给setBounds，
 *   多出来的内容会被裁掉并与底栏重叠（N1）。因此：
 *     - 内容高度由 widget.tsx 用 ResizeObserver 实测 → widget:autoFit 上报
 *     - 主进程按 fittedWidgetHeight() 换算成窗口高度
 *     - 这里的常量只用于「还没量到内容」的首帧，以及位置记忆的尺寸下限
 *   ⚠️ 严禁再用「按模块数线性插值」估算高度：那正是 N1 的根因。
 *
 * ★★ V4.2 用户决策：窗口尺寸锁死（宽 320 恒定 / 高自适应，上限 WIDGET_MAX_H）━━━━━
 *   此前 resizable:true + 高度「优先采信落盘值」两条规则合在一起，产生了两个实测到的bug：
 *     - 用户拖动折叠态窗口下边缘 → 窗口变成巨大白框（内容仍只有 56px）
 *     - 展开态高度被旧落盘值传染 → 内容底部被裁掉
 *   现在：宽度是常量、展开高度**只**来自渲染层实测并夹在 [BARE_H, widgetMaxHeight(area)]，
 *   折叠高度是常量，落盘的 w/h 一律不采信（normalizeWidgetBounds 只保留 x/y）。
 *   这样「用户能造成的唯一尺寸变化」这个前提被彻底消灭，尺寸问题从根上不存在。
 */

/** 综合态默认宽（稿子 :535） */
export const WIDGET_DEFAULT_W = 320
/**
 * 综合态默认高（稿子 :535）—— **仅首屏兜底**，不是内容高度。
 * 真实高度走 fittedWidgetHeight(实测内容高 × zoom)。
 */
export const WIDGET_DEFAULT_H = 420
/**
 * 折叠态高（稿子 :536 的 56 是**单行骨架**时代的数值；宽度与综合态同为 320，
 * 用 WIDGET_DEFAULT_W）。
 *
 * ★★ V4.20：56 → 74 —— 折叠态加了一行激励语「为了没有泪水的明天」━━━━━━━━━━
 *   .wg-collapsed 从「单行 56px 定高」改为「纵向两行」：
 *     第一行 .wg-collapsed-top = 原信息骨架（.wg-cd-stack + .wg-exp），
 *               几何原样搬过来，仍为 56px；
 *     第二行 .wg-motto         = 激励语艺术字，18px。
 *   内容实测总高 74px（scripts/probe-widget-motto.cjs，headless Edge/Blink，
 *   320px 窗口 DPR=1：两行分别量到 56 / 18，无裁切无重叠）。
 *
 *   ★★ V4.23：74 → 82 —— 激励语字号 11px → 22px，行盒随之 18px → 26px ━━━━━
 *     22px 楷体的内容盒高 ≈ 1.055em ≈ 23.2px，**装不进 18px 行盒**
 *     （硬塞会被 .wg-motto 的 overflow:hidden 竖向裁掉上下沿），
 *     故行盒必须涨到 26px，总高 56 + 26 = 82。
 *
 *   ★★ V4.25：82 → 94 —— 折叠态改「三带结构」，展开按钮迁入语境带 ━━━━━━━━━
 *     .wg-collapsed 从「56px 信息行 + 26px 激励语」两行改为三条定高带：
 *       语境带 .wg-ctx-band  28px（= --hit-min，展开按钮命中区）：
 *         左 .up 语境标签（12px/500 muted）、右 button.wg-exp；
 *       信息带 .wg-info-band 36px：.nm 名称 16px/700 + .n 数字 28px/700 brand
 *         + .u 单位 12px/500 brand 同一 baseline 行（28px 数字上下各 4px 呼吸）；
 *       激励语带 .wg-motto   30px（两态统一盒高，原折叠态 26px）。
 *     内容实测总高 28 + 36 + 30 = 94px（scripts/probe-widget-motto.cjs，
 *     320px 窗口 DPR=1：三带分别量到 28 / 36 / 30，无裁切无重叠）。
 *     .wg-collapsed-top 与 .wg-cd-stack 整组删除（几何由两条新带承担），
 *     .wg-exp 的样式规则原样保留、只是父级从 56px 行换为 28px 语境带。
 *
 *   ★ 为什么必须同步涨这个常量（而不是只改 CSS）：
 *     折叠态窗口高的**常态**由本常量经 setCollapsed → setContentSize 决定；
 *     主进程 autoFit 对折叠态另有一道自愈兜底（V4.21：窗口比内容矮就撑高，
 *     只增不减），但兜底**不能当依赖** —— 它只在「窗口已经矮了、且渲染层
 *     完成上报」之后才生效，不保证窗口初始就开对。
 *     只改 CSS 不改这里 → 窗口比内容矮 → 激励语带被 .wg-root 的
 *     overflow:hidden 静默裁掉（V4.23 时差 26px、V4.25 时差 12px，同类事故）。
 *     这与 V4.4 轮盘加高是同一类「常量即窗口高」。
 *     ★ 第二道防线：scripts/check-build-geometry.mjs 要求源码常量与 esbuild
 *     产物内联字面量**逐字一致**，不一致就让构建失败（防「源码改了、产物没重打」）。
 *
 *   ★ 本常量是「折叠档」的唯一判据源，下列判据**全部以它为源**，改它即自动跟随
 *     （V4.25 同样只改了本常量本身：折叠档上界 82+8=90 → 94+8=102）：
 *       - normalizeWidgetHeight：h ≤ 常量+8 → 常量（折叠档，容差 8）
 *       - 非法中间地带：常量+9 ~ 112 → 101（WIDGET_BARE_H，最矮展开态）
 *         ★ V4.25 起该档**已被折叠容差带整个覆盖**（94+8=102 ≥ 101）：
 *           常量+9(103) 以上都是合法展开高，代码里 `h < WIDGET_BARE_H` 实际
 *           不可达，保留作常量回退时的兜底，不再是「必须人工同步的字面量」。
 *       - reconcileWidgetCollapsed：h ≤ 常量+8 → 判折叠
 *       - resolveWidgetBounds：折叠态 → 高 = 本常量
 *       - main.ts 的 applyWidgetRect / setCollapsed / autoFit 折叠档判定
 *     真正需要人工同步「写死字面量」的只有两处：探针期望值与单测断言。
 *
 *   ★ 向后兼容（老用户落盘坐标）：旧折叠高 56 / 74 / 82 都 ≤ 新折叠档上界 102，
 *     仍被判为折叠态并归一为 94；旧展开态高 101~102 会落入折叠档（94+8 已盖过
 *     WIDGET_BARE_H=101）—— 属可接受收敛：用户点「展开」后 autoFit 即按实测
 *     内容高恢复正确高度，其余旧展开高不受影响。
 */
export const WIDGET_COLLAPSED_H = 94
/**
 * 展开态高度上限（用户决策：锁死 320 × 490中的 490）。
 *
 * ★ 为什么需要它：窗口高度随内容自适应，但内容**没有上限**——
 *   课程名换行、倒计时文案变长、快捷添加面板展开都会让自然高度增长。
 *   若一路放高，窗口会长到顶穿屏幕（用户此后无法拖回）。
 *   故以 490 为业务上限；屏幕更矮时由 widgetMaxHeight() 进一步压低。
 */
export const WIDGET_MAX_H = 490
/**
 * 最小宽（稿子 :537，冲突①：原 200×140 装不下四模块）。
 *
 * ★ V4.2 起它**不再参与宽度计算**（宽度恒 WIDGET_DEFAULT_W），
 *   只作为 BrowserWindow 的 minWidth 下限存在 —— 保留导出是因为
 *   main.ts 的建窗选项与 QA 静态断言都引用它。
 */
export const WIDGET_MIN_W = 260
/** 最小高（稿子 :537） */
export const WIDGET_MIN_H = 180
/** 距屏幕边缘（稿子 :325） */
export const WIDGET_EDGE_MARGIN = 24

/**
 * 三模块全关时「只剩头部 + 底栏」高度的下界。
 *
 * 仅作为 fittedWidgetHeight 的**安全下界**存在：即使实测高度异常小（如 0/NaN），
 * 也不会把窗口压成一条缝。真实值由渲染层实测决定，此处不做任何插值。
 *
 * ★ 它同时是「展开态合法高度的最低档」：normalizeWidgetHeight 把折叠档以上的
 *   旧脏值向上归到它，reconcileWidgetCollapsed 用它区分折叠/展开两档。
 *   ★ V4.25 起折叠档上界（94+8=102）已盖过本值，「中间地带」实际不可达
 *     （代码保留 `h < WIDGET_BARE_H` 一档作兜底，见 normalizeWidgetHeight）。
 */
export const WIDGET_BARE_H = 101

/**
 * 展开态高度上限的**唯一权威**。
 *
 * ★ 为什么不直接在调用方写 `Math.min(WIDGET_MAX_H, area.height - 48)`：
 *   这个上限被三处消费（resolveWidgetBounds / setCollapsed / autoFit），
 *   三处各写一遍就一定会漂移。收敛成纯函数后，矮屏（如 1366×768 的可用区 728）
 *   才会自动降到 490 之下，而不是三处各算各的。
 *
 * @param area 当前显示器工作区
 * @returns 展开态允许的最大高度（DIP）
 */
export function widgetMaxHeight(area: WorkArea): number {
  const byScreen = area.height - WIDGET_EDGE_MARGIN * 2
  // 屏幕极矮时以「不超屏」优先，但不许低于 BARE_H（否则连折叠态都装不下）
  return Math.max(WIDGET_BARE_H, Math.min(WIDGET_MAX_H, byScreen))
}

/**
 * 判定「这是不是折叠态尺寸」的容差（px）。
 *
 * 落盘的高度是 setContentSize 的整数回读值，与常量（现为 94，V4.25 起）之间
 * 可能差 1~2px。
 * ★ V4.25 起折叠档上界 = 94 + 8 = 102，已盖过 WIDGET_BARE_H(101)：
 *   V4.23 时的「非法中间地带 91~100」整体消失 —— 91~102 一律归一为 94，
 *   103 以上都是合法展开高（最矮展开态仍是 101）。旧版「用户拖动过窗口」
 *   留下的 91~100 脏值现在会被收进折叠档（都 ≤ 102），随后由 autoFit 按
 *   实测内容高纠正，不会再把窗口卡在中间态。
 */
const COLLAPSED_TOLERANCE = 8

/** 屏幕工作区矩形（与 Electron 的 workArea 同形，避免本模块 import electron） */
export interface WorkArea {
  x: number
  y: number
  width: number
  height: number
}

/** 挂件窗口位置 + 尺寸 */
export interface WidgetBounds {
  x: number
  y: number
  w: number
  h: number
}

/** 有限数校验（NaN / Infinity 一律判非法） */
function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/**
 * 归一化持久化的窗口位置/尺寸。
 *
 * 非法值一律回落 `null`（= 用默认位置），绝不抛错、绝不返回半合法对象：
 *  - 非对象 / null / 数组 → null
 *  - x/y/w/h 任一非有限数（NaN、Infinity、字符串、undefined）→ null
 *  - x/y 为负 → null（屏幕坐标不可能为负；出现即说明数据被手工改坏）
 *
 * ★★ V4.2 用户决策：尺寸**一律不采信旧值**，只保留 x/y ━━━━━━━━━━━━━━━━━━━━━
 *   宽度恒WIDGET_DEFAULT_W(320)，高度按下列规则归一：
 *     - h ≤ 102  → 94   （折叠态 = WIDGET_COLLAPSED_H，容差 8；V4.25 起上界
 *                94+8=102 已盖过 WIDGET_BARE_H，V4.23 时的「91~100 中间地带」
 *                不再存在）
 *     - h < 101  → 101（WIDGET_BARE_H：旧版「拖过窗口」的产物；V4.25 起本档
 *                已被上一档覆盖，实际不可达，留作常量回退时的兜底）
 *     - 其余     → min(h, 490)
 *   旧值里可能藏着 600、1200 这类被用户拖出来的荒谬高度；它们会让展开态
 *   一启动就顶穿屏幕，所以宁可丢弃尺寸、只认位置。
 *
 *   ⚠️ 这条改动让「用户拖动改变尺寸」这件事**在数据层就不可表达**，
 *      也因此 main.ts 不再需要 resized 监听（缩放已由 resizable:false 锁死）。
 */
export function normalizeWidgetBounds(raw: unknown): WidgetBounds | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const b = raw as Partial<Record<keyof WidgetBounds, unknown>>
  if (!isFiniteNumber(b.x) || !isFiniteNumber(b.y) || !isFiniteNumber(b.w) || !isFiniteNumber(b.h)) return null
  if (b.x < 0 || b.y < 0) return null
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    // 宽度锁死：无论旧值是 260 / 500 / 手改的 9999，一律回到 320
    w: WIDGET_DEFAULT_W,
    h: normalizeWidgetHeight(b.h)
  }
}

/**
 * 落盘高度 → 合法高度（宽度锁死后高度成为唯一需要归一的维度）。
 *
 * 分档理由见 normalizeWidgetBounds 的注释；拆成独立函数是为了让
 * reconcileWidgetCollapsed 能复用同一套「是不是折叠尺寸」的判据。
 */
export function normalizeWidgetHeight(raw: unknown): number {
  const h = isFiniteNumber(raw) ? Math.round(raw) : WIDGET_DEFAULT_H
  if (h <= WIDGET_COLLAPSED_H + COLLAPSED_TOLERANCE) return WIDGET_COLLAPSED_H
  if (h < WIDGET_BARE_H) return WIDGET_BARE_H
  return Math.min(h, WIDGET_MAX_H)
}

/**
 * 用「归一化后的尺寸」纠正落盘的折叠态标志。
 *
 * ★ 为什么要纠正（实测到的脏数据形态）━━━
 *   旧版 persistWidgetBounds 用 `h <= 64` 反推 widgetCollapsed。用户在折叠态
 *   拖了一下窗口下边缘 → 窗口被拉高 → 反推出 collapsed=false 落盘。
 *   于是下次启动：flag 说「展开」，渲染层就按展开渲染，但内容其实很少，
 *   窗口又高→ 用户看到的就是「要么巨大白框、要么内容被裁」这两种怪相。
 *
 * 判定优先级：**尺寸是权威，flag 只是线索**。
 *  - 尺寸落在折叠档（≤ WIDGET_COLLAPSED_H + 8，现为 102）→ 无论 flag 写了什么，都按折叠处理
 *  - 尺寸落在展开档（≥101）→ 无论 flag 写了什么，都按展开处理
 *  - 没有落盘位置 → flag 是唯一线索，原样回落默认值
 *
 * @param collapsed 磁盘上的 widgetCollapsed（可能是任意脏值）
 * @param pos已由 normalizeWidgetBounds 归一化（或为 null）
 */
export function reconcileWidgetCollapsed(collapsed: unknown, pos: WidgetBounds | null): boolean {
  const claimed = typeof collapsed === 'boolean' ? collapsed : false
  if (!pos) return claimed
  if (pos.h <= WIDGET_COLLAPSED_H + COLLAPSED_TOLERANCE) return true
  if (pos.h >= WIDGET_BARE_H) return false
  // 理论上不可达（normalizeWidgetHeight 已把中间地带清空），留作兜底不猜错
  return claimed
}


/**
 * 展开档的最小**可落盘**高度。
 *
 * ★ 为什么是 103 而不是 101（WIDGET_BARE_H）——
 *   归一化链 normalizeWidgetHeight 把 `h ≤ WIDGET_COLLAPSED_H + 8`（即 ≤102）
 *   一律压成 94（折叠档）。所以展开态若落盘 101/102，落盘后经
 *   reconcileWidgetCollapsed 会被判成**折叠态**（flag 被反转）。
 *   103 是「归一化后仍判为展开」的最小值。
 */
export const WIDGET_EXPANDED_MIN_H = WIDGET_BARE_H + 2

/**
 * 折叠/展开意图 → 应当落盘的窗口高度。
 *
 * ★ 这条规则解决的是「flag 与尺寸不同步」的历史坑 ━━━━━━━━━━━━━━━━━━━━━━━
 *   折叠态 flag 只由 setCollapsed 写（唯一写者），而落盘的 widgetPos.h 又被
 *   reconcileWidgetCollapsed 当作**权威**去反推 flag。于是：
 *     - 折叠意图若与旧高度（展开档）一起落盘 → flag 被反推成 false
 *     - 展开意图若与旧高度（折叠档）一起落盘 → flag 被反推成 true
 *   修法是让 flag 与**新高度**同一次落盘；本函数给出那个「与意图自洽的高度」。
 *
 * @param collapsed 用户意图（折叠 = true）
 * @param targetH 计算得到的目标高度（展开时为实测内容高换算值）
 * @param maxH 屏幕允许的最大高度（缺省 WIDGET_MAX_H）；极小屏时按「不超屏」优先
 */
export function collapsedWriteHeight(collapsed: boolean, targetH: number, maxH: number = WIDGET_MAX_H): number {
  if (collapsed) return WIDGET_COLLAPSED_H
  const t = isFiniteNumber(targetH) ? Math.round(targetH) : WIDGET_DEFAULT_H
  const ceiling = isFiniteNumber(maxH) && maxH > 0 ? Math.round(maxH) : WIDGET_MAX_H
  // 下界 103 优先于屏幕上限：屏幕矮到放不下 103px 的极端场景下，
  // 宁可略微超屏也要保住「flag 与尺寸自洽」（否则落盘即被反转）。
  return Math.min(WIDGET_MAX_H, Math.max(WIDGET_EXPANDED_MIN_H, Math.min(ceiling, t)))
}

/**
 * 构造「折叠/展开」这一次写盘的**自洽快照**。
 *
 * ★ 这是 setCollapsed 写盘时序反转 bug 的根治点 ━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   折叠 flag 只由 setCollapsed 写；而 normalizeUiPrefs 的归一化链会用
 *   **归一化后的 widgetPos.h** 去反推 flag（reconcileWidgetCollapsed：
 *   「尺寸是权威，flag 只是线索」）。于是 flag 与高度若不同步落盘，
 *   意图就会被尺寸反转：
 *     折叠意图 + 旧高度(展开档) → 落盘 flag=false
 *     展开意图 + 旧高度(折叠档) → 落盘 flag=true
 *   本函数把 flag 与新高度**打包成一个对象**，让单次写盘自身自洽：
 *   无论后续谁来读，得到的都是用户真正的意图。
 *
 * @param collapsed 用户意图
 * @param x/y 目标位置（落盘的是「我们要求写入的值」而非旧值）
 * @param h 与意图自洽的高度（走 collapsedWriteHeight 规范化）
 */
export function collapsedWriteSnapshot(
  collapsed: boolean,
  x: number,
  y: number,
  h: number
): { widgetCollapsed: boolean; widgetPos: WidgetBounds } {
  return {
    widgetCollapsed: collapsed,
    widgetPos: { x: Math.round(x), y: Math.round(y), w: WIDGET_DEFAULT_W, h: Math.round(h) }
  }
}

/**
 * 窗口是否**完整落在**某块屏幕工作区内。
 *
 * ★ 这是位置记忆的关键守卫：换过显示器 / 拔掉外设后，磁盘上的旧坐标会落到
 *   当前 workArea 之外（甚至负坐标），直接 setBounds 会让挂件彻底看不见。
 *
 * 判定：四条边都在 workArea 内（含贴边，闭区间）。
 * @param b 待判定窗口
 * @param area 屏幕工作区（主显示器或任一显示器）
 */
export function isBoundsInsideWorkArea(b: WidgetBounds, area: WorkArea): boolean {
  return (
    b.x >= area.x &&
    b.y >= area.y &&
    b.x + b.w <= area.x + area.width &&
    b.y + b.h <= area.y + area.height
  )
}

/**
 * 把窗口矩形**夹回工作区内**（「拖出屏幕」的自愈）。
 *
 * ★★ 为什么需要它（用户实拍「挂件右边显示不全」）━━━━━━━━━━━━━━━━━━━━━━
 *   Windows 允许把可拖动窗口拖出屏幕边缘；此前拖动结束(moved)只落盘不夹紧，
 *   autoFit / setCollapsed 又只夹 Y 不夹 X —— 挂件一旦停在屏幕右缘外，
 *   整个会话期都不会自愈。落盘坐标同样可能是脏的：
 *   本机实测 ui-prefs.json 存过 x=1412（右缘 1412+320=1732 > 屏幕 DIP 宽 1707）。
 *
 * 规则：
 *  - x 夹到 [area.x, area.x + area.width - w]，y 同理 —— 四边全部回到工作区内。
 *  - 窗口比工作区还大（理论不可达：宽度锁死 320）→ 贴住工作区左上角，保证可见。
 *  - 返回值取整：setPosition 消费 DIP，避免小数坐标在 Windows 上取整方向不一致。
 *
 * @param rect 待夹紧的窗口矩形
 * @param area 目标显示器工作区（调用方决定用哪块屏 —— 窗口大部分所在的那块）
 */
export function clampWidgetRect(rect: WidgetBounds, area: WorkArea): WidgetBounds {
  const w = Math.min(rect.w, area.width)
  const h = Math.min(rect.h, area.height)
  const x = Math.min(Math.max(rect.x, area.x), area.x + area.width - w)
  const y = Math.min(Math.max(rect.y, area.y), area.y + area.height - h)
  return { x: Math.round(x), y: Math.round(y), w, h }
}

/**
 * 默认位置：右下角，距边缘 WIDGET_EDGE_MARGIN（稿子 :325 的 `.widget-slot`）。
 *
 * 越界时（窗口比工作区还大）退化为贴住工作区左上角，保证窗口一定可见。
 */
export function defaultWidgetPosition(area: WorkArea, w: number, h: number): { x: number; y: number } {
  const x = area.x + area.width - w - WIDGET_EDGE_MARGIN
  const y = area.y + area.height - h - WIDGET_EDGE_MARGIN
  return {
    x: Math.max(area.x, x),
    y: Math.max(area.y, y)
  }
}

/**
 * 尺寸贴合的容差（px）。
 *
 * ★ 为什么必须要容差：内容实测高度是小数、zoom 换算会引入 ±1px 抖动、
 *   Windows 上 setContentSize 与回读之间也有亚像素取整差异。若用 `cur === target`
 *   严格相等判断，永远不相等 → 每次 autoFit 都重写 bounds → 窗口反复重排、
 *   并把「回读值」当成新期望值存回磁盘（N2 的同类反馈环）。
 */
export const WIDGET_FIT_TOLERANCE = 2

/**
 * 实测内容高度 → 窗口目标高度。
 *
 * 这是 N1 的根治点：**高度不再由「模块数插值」猜出来，而由渲染层实测后换算**。
 *
 * @param contentH 渲染层实测的内容自然高度（CSS px，未经zoom 缩放）
 * @param zoomFactor 当前渲染层缩放（1.0 / 1.5…；CSS px → 窗口 DIP 需乘）
 * @param maxH 屏幕工作区允许的最大高度（防止比屏幕还高）
 * @returns 目标窗口高度（DIP，整数，落在 [WIDGET_BARE_H, maxH]）
 */
export function fittedWidgetHeight(contentH: number, zoomFactor: number, maxH: number): number {
  // 非法实测值（NaN / Infinity / ≤0）→ 回落首屏兜底高度，绝不返回 0 或 NaN
  if (!isFiniteNumber(contentH) || contentH <= 0) return WIDGET_DEFAULT_H
  const zoom = isFiniteNumber(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1
  const scaled = Math.round(contentH * zoom)
  const ceiling = isFiniteNumber(maxH) && maxH > 0 ? Math.round(maxH) : WIDGET_DEFAULT_H
  // 先夹上界再夹下界：上界可能比下界小（如小屏），此时以「不超屏」优先
  if (scaled > ceiling) return ceiling
  return Math.max(WIDGET_BARE_H, scaled)
}

/**
 * 当前高度是否已经贴合目标（带容差）。
 *
 * 用于 autoFit 的「要不要重写 bounds」判断，见 WIDGET_FIT_TOLERANCE 的说明。
 */
export function heightFits(curH: number, targetH: number): boolean {
  if (!isFiniteNumber(curH) || !isFiniteNumber(targetH)) return false
  return Math.abs(curH - targetH) <= WIDGET_FIT_TOLERANCE
}

/**
 * 解析本次该用的位置与尺寸 —— 位置记忆的唯一决策点。
 *
 * 规则（顺序即优先级）：
 *  1. 尺寸：**恒定宽度 320**；折叠 → 高 WIDGET_COLLAPSED_H（现为 94，V4.25 起三带：
 *     语境带 28 + 信息带 36 + 激励语带 30）；
 *     展开 → 高= fittedWidgetHeight(实测内容高, 夹在 [WIDGET_BARE_H, widgetMaxHeight(area)])
 *  2. 位置：有持久化值 **且** 该矩形完整落在当前 workArea 内 → 恢复用户位置
 *  3. 否则 → 稿子默认位置（右下角距边 24px）
 *
 * ★★ V4.2：位置只认 x/y，尺寸一律重算 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   旧实现在这里「优先采信落盘高度」（`saved.h > 0 ? saved.h : fitted`），
 *   那是「展开后显示不全」的直接成因：用户某次拖窗口把落盘高度写成 600，
 *   此后每次重启都按 600 开窗，而内容只有 480 → 底部 100px 空白；
 *   反过来若落盘的是 200，内容就被裁。既然高度完全由实测决定，
 *   落盘高度就**没有任何保留价值**，直接删掉这一支。
 *
 * @param saved 磁盘上的持久化值（可为 null / 已被 normalizeWidgetBounds 判为非法）
 * @param area  当前显示器工作区
 * @param collapsed 是否折叠
 * @param contentH 渲染层实测的内容自然高度（CSS px）；缺省时由 fittedWidgetHeight
 *   回落 WIDGET_DEFAULT_H(420) 首屏兜底。**注意不要用 saved.h 顶替它** ——
 *   那正是本函数在V4.2 修掉的 bug。
 * @param zoomFactor 渲染层缩放（CSS px → 窗口 DIP 需乘）；缺省 1
 */
export function resolveWidgetBounds(
  saved: WidgetBounds | null,
  area: WorkArea,
  collapsed: boolean,
  contentH?: number,
  zoomFactor = 1
): WidgetBounds {
  // 宽度锁死：用户无法拖出别的宽度，落盘的 w 只作历史记录不参与计算
  const w = WIDGET_DEFAULT_W
  const h = collapsed
    ? WIDGET_COLLAPSED_H
    : fittedWidgetHeight(
        isFiniteNumber(contentH) && contentH > 0 ? contentH : WIDGET_DEFAULT_H,
        zoomFactor,
        widgetMaxHeight(area)
      )

  // 位置恢复仍看完整矩形：宽度变了、高度重算了，得拿最终矩形判越界
  if (saved && isBoundsInsideWorkArea({ ...saved, w, h }, area)) {
    return { x: saved.x, y: saved.y, w, h }
  }
  const pos = defaultWidgetPosition(area, w, h)
  return { x: pos.x, y: pos.y, w, h }
}

/**
 * 解析挂件首帧该用的折叠态（来自窗口加载时的 query `?collapsed=1`）。
 *
 * ★★ 为什么需要它（V4.26 启动竞态的根修）━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   src/widget.tsx 原本把 `collapsed` 硬编码初始为 false，真实偏好要等异步
 *   IPC（ui-prefs / 课表 / 倒计日…）回来才 setCollapsed(prefs.widgetCollapsed)。
 *   而高度 effect 是**挂载即同步上报**的 —— 于是「磁盘说折叠、首帧却是展开态」
 *   的窗口期会先上报一次展开态高度（约 440），主进程折叠分支把它当成折叠内容高
 *   把窗口撑高；等数据到位、React 切回折叠态再上报 94 时，又因「只增不减」缩不回来
 *   → 实机表现为「窗口卡在高高度、内容只有顶部折叠态、下方大片空白」。
 *   把磁盘折叠态在**建窗时**就用 query 传给渲染层，首帧 DOM 即与磁盘一致，
 *   竞态从源头消失。
 *
 * ★ 不新增 IPC 通道（C2 白名单冻结）—— query 只是 loadFile 的加载参数。
 *
 * @param search location.search（可能为空 / undefined：测试环境无 location）
 * @returns true = 首帧折叠
 */
export function parseInitialCollapsed(search: string | null | undefined): boolean {
  if (typeof search !== 'string' || search === '') return false
  const raw = search.startsWith('?') ? search.slice(1) : search
  const v = new URLSearchParams(raw).get('collapsed')
  if (v === null) return false
  const s = v.trim().toLowerCase()
  return s === '1' || s === 'true'
}

/**
 * 折叠态 autoFit 的决策（纯函数，便于单测；副作用留在 main.ts）。
 *
 * ★★ 修正 V4.21 的「只增不减」（V4.26）━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   V4.21 的自愈只写了 `target > curH` 一条路，防的是「窗口(56) 比内容(94) 矮 →
 *   内容被 .wg-root 的 overflow:hidden 静默裁掉」。但它同时带来两个后果：
 *     ① 窗口被撑高后**永远缩不回**（本次实机故障的直接成因）；
 *     ② 折叠态的窗口高本应由 WIDGET_COLLAPSED_H 独裁，任何一次「展开态误报」
 *        都会被当成折叠内容高照单全收。
 *   现在改为「先按档位分类、再决定」：
 *
 *   - contentH ≤ WIDGET_COLLAPSED_H + 8（≤102，折叠档）→ 双向贴合：
 *     矮了就撑高（保住 V4.21 的自愈），高了就缩回（补上缺失的收缩路径，
 *     已经卡死的用户下次启动即自愈）；
 *   - contentH > 102 → **直接拒绝**：磁盘说折叠时，渲染层的折叠 DOM 不可能
 *     超过 102（28+36+30=94 恒等式），这种上报只可能来自未与磁盘同步的
 *     首帧展开骨架 —— 撑它就是制造白框。
 *
 * ★ 分类必须用 **zoom 之前**的 CSS px：原代码拿 `round(contentH*zoom)` 与
 *   `+8` 阈值比，zoom≠1 时阈值会整体偏移导致判反方向。
 *
 * @param contentH 渲染层上报的内容高（CSS px）
 * @param curH 窗口当前内容高（DIP）
 * @param zoom 渲染层缩放因子
 */
export function resolveCollapsedAutoFit(
  contentH: number,
  curH: number,
  zoom: number
): { apply: boolean; target: number } {
  if (!isFiniteNumber(contentH) || contentH <= 0) return { apply: false, target: 0 }
  // 折叠档：94（+8 容差，与 reconcileWidgetCollapsed / normalizeWidgetHeight 同口径）
  if (contentH > WIDGET_COLLAPSED_H + 8) return { apply: false, target: 0 }
  const z = isFiniteNumber(zoom) && zoom > 0 ? zoom : 1
  const target = Math.round(contentH * z)
  // 已贴合就不重写 bounds —— 否则「贴合 → 落盘 → 再贴合」的回环（N2 同类）
  return { apply: !heightFits(curH, target), target }
}
