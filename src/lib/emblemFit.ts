/**
 * 校徽图片自适应裁切（V3.2 · 渲染层派生）
 *
 * 背景（实测数据）：17 张已入库校徽里 **14 张是横版组合标识**（左圆徽 + 右校名文字），
 * 典型真实像素：ustc 470×90 ≈ 5.22、hit 2914×678 ≈ 4.30、njupt 362×93 ≈ 3.89、
 * sysu 500×144 ≈ 3.47、seu 273×88 ≈ 3.10。这类图用 object-fit: contain 塞进圆形底盘后，
 * 圆形徽章被压成十几像素高的小横条、右侧校名细到不可辨；
 * 而近正方形图（bit 288×288、pku 360×360、ucas 256×270 ≈ 0.95）contain 恰好完整可见。
 *
 * 因此按**真实宽高比**分流三档：
 *   | ratio        | 模式      | CSS 类             | 效果                       |
 *   |--------------|-----------|--------------------|----------------------------|
 *   | > 1.6        | wide      | .emblem-fit-left   | cover + left center        |
 *   | < 0.7        | tall      | .emblem-fit-top    | cover + center top         |
 *   | 其余 / 未知  | contain   | （无附加类）       | contain 全图完整可见       |
 *
 * 裁切为什么落在「左侧 / 顶部」——cover 的几何推导（底盘 .emblem-plate 为 82px 外径、
 * box-sizing: border-box、padding 8px、border 2px ⇒ **内容盒 = 62×62px**）：
 *   - 横版图（w > h）：cover 取较大缩放比 ⇒ 按**高度**撑满，缩放后尺寸为 (62×ratio) × 62，
 *     总宽远大于容器宽 62px，于是水平方向溢出并被裁切；`object-position: left center`
 *     保留左起 62×62 区块 = **原图左侧 h×h 的正方形**，正是「左圆徽 + 右校名」里
 *     圆形徽章所在的那一块。校名文字被裁掉是刻意的：hero 左列已有 .uni-name 大号校名，
 *     圆形徽章只承担视觉识别职责。
 *   - 竖版图（h > w）：cover 按**宽度**撑满 ⇒ 缩放后 62 × (62/ratio) 高于容器，
 *     `object-position: center top` 保留顶部 62×62 区块 = 「上徽下名」排版里徽章所在的顶部方块。
 *   - 底盘自身已 `border-radius: 50%` + `overflow: hidden`，方形截图自动呈现圆形构图，
 *     无需在 <img> 上重复圆角。
 *
 * 硬约束 C3：ratio 属**派生值**，只在渲染层现算（`<img onLoad>` → useState），
 * **绝不写回任何数据文件**（不新增 Settings 字段、不新增 IPC 通道）。
 */
/** 横版阈值：宽高比严格大于此值判定为横版组合标识 */
export const EMBLEM_WIDE_RATIO = 1.6
/** 竖版阈值：宽高比严格小于此值判定为竖版组合标识 */
export const EMBLEM_TALL_RATIO = 0.7

/** 校徽适配模式 */
export type EmblemFitMode = 'wide' | 'tall' | 'contain'

/**
 * 模式 → 附加 CSS 类名（contain 不需要附加类，落空串以便直接拼 className）
 * 两个消费点共用：hero 82px 底盘（.hero-emblem）与设置页 34px 预览（.emblem-plate-img）。
 */
export const EMBLEM_FIT_CLASS: Record<EmblemFitMode, string> = {
  wide: 'emblem-fit-left',
  tall: 'emblem-fit-top',
  contain: ''
}

/**
 * 计算真实宽高比。
 * 尺寸未就绪（0 / NaN / Infinity / undefined）时**一律返回 1**：既不产生除零，
 * 也天然落到 contain 档（全图可见），不会出现「首帧糊一脸再跳变」以外的错误状态。
 *
 * @param naturalWidth  <img> 的 naturalWidth（IntrinsicSize 原始像素宽）
 * @param naturalHeight <img> 的 naturalHeight（原始像素高）
 * @returns 宽高比；无法判定恒返回 1
 */
export function resolveEmblemRatio(naturalWidth?: number, naturalHeight?: number): number {
  const w = typeof naturalWidth === 'number' && Number.isFinite(naturalWidth) ? naturalWidth : 0
  const h = typeof naturalHeight === 'number' && Number.isFinite(naturalHeight) ? naturalHeight : 0
  if (w <= 0 || h <= 0) return 1
  return w / h
}

/**
 * 宽高比 → 适配模式（null 表示 ratio 尚未测得，按 contain 安全渲染）。
 * 阈值取**严格**比较：恰好 1.6 / 0.7 视为近方形，保持 contain。
 */
export function resolveEmblemFitMode(ratio: number | null): EmblemFitMode {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return 'contain'
  if (ratio > EMBLEM_WIDE_RATIO) return 'wide'
  if (ratio < EMBLEM_TALL_RATIO) return 'tall'
  return 'contain'
}

/**
 * 一步得到附加类名（供 className 拼接）。
 * @example className={cls ? `hero-emblem ${cls}` : 'hero-emblem'}
 */
export function emblemFitClass(ratio: number | null): string {
  return EMBLEM_FIT_CLASS[resolveEmblemFitMode(ratio)]
}

/**
 * `<img onLoad>` 直接消费：由原始像素一步得到附加类名。
 * @param el onLoad 事件的 currentTarget（即 <img> 元素）
 */
export function emblemFitClassOf(el: { naturalWidth?: number; naturalHeight?: number } | null): string {
  if (!el) return ''
  return emblemFitClass(resolveEmblemRatio(el.naturalWidth, el.naturalHeight))
}
