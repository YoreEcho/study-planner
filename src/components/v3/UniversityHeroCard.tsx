/**
 * 今日院校 hero 卡片（V3 T04 / T06 · V3.2 F1 修正）
 * - 图片三级回退：image 非空 → <img> + .hero-mask + .credit；为 null（或 onError）→ 纯色渐变 + 校训
 * - 校徽：emblem 非空用图（外包白色圆形底盘，外径 82px，避免压在渐变/校园图上对比度不足）；
 *   否则内联 SVG 品牌色实心徽章盘 + 白色外环 + 校名前两字（正经徽章，非一眼占位）
 * - V3.2 校徽自适应裁切：18 张入库校徽里 13 张是「左圆徽 + 右校名」的横版组合标识
 *   （QA 逐字节实测口径；近正方形 5 张走 contain），
 *   contain 塞进 74px 圆形底盘会被压成小横条 —— 故在 <img onLoad> 里读 naturalWidth/naturalHeight
 *   算出真实宽高比，渲染层派生成 .emblem-fit-left / .emblem-fit-top / contain 三档
 *   （纯派生，绝不写回数据文件；阈值逻辑见 src/lib/emblemFit.ts）
 * - 徽章：today.badges 直出，渲染层零判断（阈值/排序全在主进程算好）
 * - 简介 / 优势学科 chips / 官网·研招入口（uniOpenLink）；右上角「刷新背景」按钮 → onNextBackground
 *   （切到该校**用户自己上传的**下一张背景，按命名 `<id>-photo-1.jpg / -2.jpg …` 轮转；**绝不联网**）
 * - V3.2 F1：hero-inner 改两列 grid —— 左列院校信息，右列**.hero-quote-col 格言独立列**
 *   （垂直居中 + 左侧渐变竖分隔线）。旧实现把格言 absolute 压在 hero 底部，
 *   与 .credit（右下 absolute）和 .hero-foot 三者撞车；现彻底分离，
 *   .credit 仍保持右下角 absolute 不动。
 *   格言列自带「☆ 收藏」「↻ 换一条」两个半透明胶囊按钮（F5 删除左栏格言卡后，
 *   格言的操作入口只剩标题栏胶囊与此处）。
 * - V6.1 左侧布局（方案 A「对齐版」，用户 2026-12-23 拍板并收紧）：
 *   校徽留在左，校名块 / 徽章 / 简介·优势·外链 一起收进 .hero-head-main（校徽右侧的文字列），
 *   共用校名的左边缘；徽章与外链紧邻成组，不再靠 margin-top:auto 吸底
 *   （原先徽章在 x=0 校徽正下方、外链沉在栏底，中间被拉出一大段空白）。
 *   「刷新背景」按钮仍是行尾（margin-left:auto）固定在右上角。
 *
 * 铁律：组件层不硬编码院校品牌色，一律消费 CSS 变量（--brand*）。
 */
import React, { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import type { TodayUniversity } from '../../types'
import type { EmblemMetrics } from '../../lib/emblemFit'
import { themeImageUrl, uniOpenLink } from '../../ipc'
import { emblemFitClass, resolveEmblemRatio, resolveMeasuredRatio } from '../../lib/emblemFit'
import { buildStrengthSearchUrl } from '../../lib/strengthSearch'

interface UniversityHeroCardProps {
  today: TodayUniversity | null
  /**
   * 刷新背景：切到该校用户上传背景的下一张（同校多背景轮转，不联网）。
   * 该校只上传 1 张或 0 张时，画面不会变化（属预期）。
   */
  onNextBackground: () => void
  /** 是否允许用今日院校校园图作背景（uiPrefs.bgImageEnabled；首帧/缺省为 true） */
  bgEnabled?: boolean
  /** 自定义背景图绝对路径（uiPrefs.customBgPath；非空时优先级最高，且不受 bgEnabled 影响） */
  customBgPath?: string | null
  /** 格言正文（复用 App 的 displayQuote） */
  quoteText?: string
  /** 格言出处 */
  quoteAuthor?: string
  /** 格言是否已收藏（驱动「☆/★ 收藏」按钮态） */
  isFavorite?: boolean
  /** 收藏 / 取消收藏回调（App 内走 favAdd / favRemove） */
  onToggleFavorite?: () => void
  /** 换一条格言回调（App 内走 pickRandomExcept） */
  onNextQuote?: () => void
}

/** 取校名前两字作为校徽 / 缩略图初始（中文取前两字；拉丁名取前两字符） */
function initialOf(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '院'
  return trimmed.slice(0, 2)
}

/** 内联 SVG：纯白线性环 + 单箭头（刷新图片） */
const RefreshImageIcon: React.FC = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v5h-5" />
  </svg>
)

const UniversityHeroCard: React.FC<UniversityHeroCardProps> = ({
  today,
  onNextBackground,
  bgEnabled = true,
  customBgPath = null,
  quoteText,
  quoteAuthor,
  isFavorite = false,
  onToggleFavorite,
  onNextQuote
}) => {
  const [imgFailed, setImgFailed] = useState(false)
  const [emblemFailed, setEmblemFailed] = useState(false)
  /**
   * 校徽「src → 真实宽高比」配对（纯渲染层派生，绝不落盘）。
   *
   * 为什么配对存 src，而不是「单存 ratio + 在 effect 里 reset」：React 的 passive effect
   * 在 commit + paint 之后才 flush（Scheduler 宏任务），而**内存缓存命中**的图片
   * onLoad 常常在微任务阶段就先派发 —— 一旦 load 早于 reset effect，真实 ratio 会被
   * 紧随其后的 reset 清空，此后 src 不变则 load 不再来，裁切档**永久退化成 contain**。
   * 偏偏缓存命中路径（校徽第二次出现）才是最高频的，冷启动（网络慢 → load 晚于 effect）
   * 反而正常 —— 即「越常用越坏」。此缺陷由 QA 复测指出（时序分析，非浏览器复现）。
   * 配对存储后 src 一变派生值即失效（等价 reset），且不存在被后手清空的可能。
   */
  const [emblemMetrics, setEmblemMetrics] = useState<EmblemMetrics | null>(null)
  /** 当前校徽地址；与 emblemMetrics.src 不一致时视为「尚未测得」 */
  const emblemSrc = today?.emblem?.url ?? ''
  /** 派生宽高比：未测得 / 已换图 → null → 按 contain 安全渲染 */
  const emblemRatio = resolveMeasuredRatio(emblemMetrics, emblemSrc)

  // 院校切换 / 图片地址变化时重置失败态（避免旧裂图态带入新院校）
  // 注意：这里**不再**复位宽高比 —— 它由上面的 src 配对派生，换图时天然失效，
  // 若在此再加一次 reset，就会和 onLoad 抢先后手（缓存命中时 load 可能更早）。
  useEffect(() => {
    setImgFailed(false)
    setEmblemFailed(false)
  }, [today?.university.id, today?.image?.url, today?.emblem?.url, customBgPath, bgEnabled])

  // V3.2 F1：格言独立右列（数据缺失或空串时不渲染，避免空引号）
  const hasQuote = typeof quoteText === 'string' && quoteText.trim() !== ''
  const quoteCol = hasQuote ? (
    <Box className="hero-quote-col">
      <Box className="hq-mark">❝</Box>
      <Box key={quoteText} className="hq-text">{quoteText}</Box>
      {quoteAuthor && quoteAuthor.trim() ? <Box className="hq-author">—— {quoteAuthor}</Box> : null}
      <Box className="hq-ops">
        <button
          type="button"
          className={`hq-btn${isFavorite ? ' on' : ''}`}
          aria-pressed={!!isFavorite}
          title={isFavorite ? '取消收藏这条格言' : '收藏这条格言'}
          onClick={() => onToggleFavorite?.()}
        >
          <span aria-hidden="true">{isFavorite ? '★' : '☆'}</span>
          {isFavorite ? '已收藏' : '收藏'}
        </button>
        <button type="button" className="hq-btn" title="换一条格言" onClick={() => onNextQuote?.()}>
          <span aria-hidden="true">↻</span>换一条
        </button>
      </Box>
    </Box>
  ) : null

  // 数据未就绪：渲染纯色渐变占位（无 img、无裂图）
  if (!today) {
    return (
      <Box className="hero">
        <Box className="hero-inner">
          <Box className="hero-left">
            <Box className="hero-head">
              <Box className="uni-name">
                <Box className="cn">今日院校</Box>
              </Box>
            </Box>
            {/* V4：该专业院校库待录入 —— 纯占位，不弹错、不提示刷新 */}
            <Box sx={{ mt: 1.5, textAlign: 'center', color: 'var(--muted)', fontSize: 12.5 }}>
              本专业院校数据待录入
            </Box>
          </Box>
          {quoteCol}
        </Box>
      </Box>
    )
  }

  const uni = today.university
  const mottoOrCulture = uni.motto || uni.schoolCulture
  // 背景优先级：自定义背景图（不受 bgEnabled 影响） > 今日院校校园图（需开关开启） > 纯色渐变
  const customSrc = customBgPath ? themeImageUrl(customBgPath) : null
  const showUniImage = bgEnabled && today.image != null
  const finalBgSrc = customSrc ?? (showUniImage ? today.image!.url : null)
  const showImage = finalBgSrc != null && !imgFailed
  const showEmblemImg = today.emblem != null && !emblemFailed
  const initials = initialOf(uni.name)
  // 横版组合校徽 → .emblem-fit-left（cover + 左对齐，裁出左侧圆形徽章区块）；
  // 竖版 → .emblem-fit-top；近正方形 / 未知 → 空串，保持 contain 全图可见。
  const emblemFitCls = emblemFitClass(emblemRatio)

  return (
    <Box
      className="hero"
      style={showImage ? undefined : { background: 'linear-gradient(135deg, var(--brand-deep), var(--brand))' }}
    >
      {showImage && (
        <img
          className="hero-img"
          src={finalBgSrc!}
          alt={uni.name}
          onError={() => setImgFailed(true)}
        />
      )}
      {showImage && <Box className="hero-mask" />}

      <Box className="hero-inner">
        {/* ---------- 左列：院校信息 ---------- */}
        <Box className="hero-left">
          <Box className="hero-head">
            {/* 校徽：白底盘 + 真实图；无图（或裂图）→ 品牌色实心 SVG 徽章 */}
            {showEmblemImg ? (
              <Box className="emblem-plate" title={`${uni.name} 校徽`}>
                <img
                  className={emblemFitCls ? `hero-emblem ${emblemFitCls}` : 'hero-emblem'}
                  src={today.emblem!.url}
                  alt={`${uni.name} 校徽`}
                  onError={() => setEmblemFailed(true)}
                  onLoad={(e) =>
                    setEmblemMetrics({
                      // 存入的必须是**渲染绑定值本身**（= 派生比对用的 emblemSrc），
                      // 不能换成 e.currentTarget.currentSrc / .src —— 那是 URL 序列化结果，
                      // 对 Electron 自定义的 themeimg:// scheme 无引擎级字节一致保证；
                      // 一旦两侧不等，配对恒失配 → 恒 null → 永久 contain（QA DEFECT-4）。
                      // 若将来真要用 srcset，须两侧同时做 URL 归一化，不能只归一存储侧。
                      src: today.emblem!.url,
                      ratio: resolveEmblemRatio(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
                    })
                  }
                />
              </Box>
            ) : (
              <svg
                className="emblem-badge"
                width="82"
                height="82"
                viewBox="0 0 82 82"
                aria-hidden="true"
              >
                {/* 品牌色实心盘 + 白色外环（两级描边环，与真实校徽的白底盘成对） */}
                <circle className="emblem-disc" cx="41" cy="41" r="38" />
                <circle className="emblem-ring-outer" cx="41" cy="41" r="38" />
                <circle className="emblem-ring-inner" cx="41" cy="41" r="31.5" />
                <text x="41" y="41" textAnchor="middle" dominantBaseline="central" className="emblem-text">
                  {initials}
                </text>
              </svg>
            )}

            {/* V6.1 文字列：校名 / 徽章 / 简介·优势·外链共用这一条左边缘 */}
            <Box className="hero-head-main">
              <Box className="uni-name">
                {/*
                  ⚠️ 交互口径（2026-10-06 用户拍板）：院校名**不弹详情** ——
                  hero 已展示简介/优势学科/官方链接，再弹一层全是重复信息。
                  曾短暂做过 .uni-name-btn 点击入口，当晚被否决后撤回；
                  护栏 qa-v414-detail-dialogs.test.ts 断言此处必须是纯文本 Box，勿再加按钮。
                */}
                <Box className="cn">{uni.name}</Box>
                {uni.enName && <Box className="en">{uni.enName}</Box>}
                {mottoOrCulture && (
                  <Box className="motto">
                    <Box className="bar" />
                    <Box className="txt">{mottoOrCulture}</Box>
                  </Box>
                )}
              </Box>

              {/* 徽章区：直出，零判断。V6.1 收进文字列，与校名同一左边缘 */}
              {today.badges.length > 0 && (
                <Box key={today.university.id} className="hero-badges">
                  {today.badges.map((b, i) => (
                    <span
                      key={`${b.kind}-${i}`}
                      className="badge"
                      data-tone={b.tone}
                      title={b.title}
                      style={{ '--i': i } as React.CSSProperties}
                    >
                      {b.text}
                    </span>
                  ))}
                </Box>
              )}

              {/* V6.1 紧跟徽章成组（不再 margin-top:auto 吸底）：简介 / 优势学科 / 官网·研招 */}
              <Box className="hero-foot">
                {uni.intro && <Box className="hero-intro">{uni.intro}</Box>}
                {uni.strengths.length > 0 && (
                  <Box key={today?.university.id} className="hero-strengths">
                    {uni.strengths.map((s, i) => {
                      /**
                       * V4.15（2026-10-07 用户拍板「方案 B」）：优势学科词条**可点 → 跳搜索引擎检索**。
                       *
                       * 为什么不是跳官网：343 个词条里只有 59 所院校有对口学院链接（29%），
                       * 而那些链接 hero 下方「官方入口」**本来就已经是按钮**了 —— 这里再跳是纯重复。
                       * 统一走检索才能保证「所有胶囊行为一致」，且零编造（不声称任何权威性）。
                       *
                       * ⚠️ title 必须写明「非官方」—— 落到哪些页面由搜索引擎决定，
                       *    绝不能让用户以为点开的是院校官网。护栏 qa-v415-strength-search.test.ts 会查。
                       */
                      const searchUrl = buildStrengthSearchUrl(uni.name, s)
                      return (
                        <button
                          key={i}
                          type="button"
                          className="chip strength-chip"
                          title={`在浏览器搜索「${s} · ${uni.name}」（打开搜索引擎结果，非官方页面）`}
                          onClick={() => void uniOpenLink(searchUrl)}
                          style={{ '--i': i } as React.CSSProperties}
                        >
                          {s}
                        </button>
                      )
                    })}
                  </Box>
                )}
                {uni.links.length > 0 && (
                  <Box className="hero-links">
                    {uni.links.map((l, i) => (
                      <button key={i} type="button" className="hero-link" onClick={() => void uniOpenLink(l.url)}>
                        {l.label}
                      </button>
                    ))}
                  </Box>
                )}
              </Box>
            </Box>

            <button
              type="button"
              className="hero-refresh"
              title="刷新背景 · 切换到你上传的下一张背景（不联网；同一院校需上传多张才可看出切换）"
              aria-label="刷新背景"
              onClick={onNextBackground}
            >
              <RefreshImageIcon />
            </button>
          </Box>
        </Box>

        {/* ---------- 右列：格言独立列（F1 核心） ---------- */}
        {quoteCol}
      </Box>

      {/* 图片署名（仅「院校校园图」态显示；自定义背景图不署名，保持右下 absolute 不动） */}
      {showImage && today.image && customSrc == null && (
        <Box className="credit">图源：{today.image.attribution}</Box>
      )}
    </Box>
  )
}

export default UniversityHeroCard
