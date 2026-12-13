/**
 * 今日院校 hero 卡片（V3 T04 / T06 · V3.2 F1 修正 · 2026-12-13 Apple HIG 紧凑身份区）
 *
 * 结构目标（Apple HIG：layout.md › Visual hierarchy / branding.md）：
 *   首屏的主角是「今日安排」，院校信息是**身份条**，不是海报。
 *   因此 hero 从 180–268px 的通栏海报压缩为 104–132px 的身份区：
 *     · 主行：校徽 + 校名 + 英文名 + 校训 + 「院校详情」+ 刷新背景
 *     · 次级行：排名 / 评估等徽章以**纯文本**单行呈现（不再是一排彩色胶囊）
 *     · 低频信息（简介、全部徽章、优势学科、官网入口）收进「院校详情」浮层，
 *       不删除、不截断，需要时一层可达（progressive disclosure）。
 *   格言从 hero 右列移除：它与标题栏胶囊重复，且挤压身份区高度；
 *   收藏入口随之移到标题栏（App.tsx），功能不丢。
 *
 * 保留（护栏与功能契约）：
 *   - `<Box className="cn">{uni.name}</Box>` 必须是纯文本（qa-v414）
 *   - 优势学科 `<button className="chip strength-chip">` + `uniOpenLink(searchUrl)`（qa-v415）
 *   - .emblem-plate / .hero-emblem / .emblem-fit-* 校徽自适应裁切（qa-v32）
 *   - 图片三级回退、themeimg://、署名、刷新背景（不联网）
 *
 * 铁律：组件层不硬编码院校品牌色，一律消费 CSS 变量（--brand*）。
 */
import React, { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Popover from '@mui/material/Popover'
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
    width="16"
    height="16"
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
  customBgPath = null
}) => {
  const [imgFailed, setImgFailed] = useState(false)
  const [emblemFailed, setEmblemFailed] = useState(false)
  /**
   * 校徽「src → 真实宽高比」配对（纯渲染层派生，绝不落盘）。
   * 详见原实现注释：配对存 src 可避免缓存命中时 onLoad 早于 reset effect 导致永久 contain。
   */
  const [emblemMetrics, setEmblemMetrics] = useState<EmblemMetrics | null>(null)
  /** 当前校徽地址；与 emblemMetrics.src 不一致时视为「尚未测得」 */
  const emblemSrc = today?.emblem?.url ?? ''
  /** 派生宽高比：未测得 / 已换图 → null → 按 contain 安全渲染 */
  const emblemRatio = resolveMeasuredRatio(emblemMetrics, emblemSrc)

  /** 「院校详情」浮层锚点；null = 关闭 */
  const [detailsAnchor, setDetailsAnchor] = useState<HTMLElement | null>(null)

  // 院校切换 / 图片地址变化时重置失败态（避免旧裂图态带入新院校）
  useEffect(() => {
    setImgFailed(false)
    setEmblemFailed(false)
    setDetailsAnchor(null)
  }, [today?.university.id, today?.image?.url, today?.emblem?.url, customBgPath, bgEnabled])

  // 数据未就绪：渲染纯色身份条占位（无 img、无裂图）
  if (!today) {
    return (
      <Box className="hero hero-identity">
        <Box className="hero-inner">
          <Box className="hero-left">
            <Box className="hero-head">
              <Box className="uni-name">
                <Box className="cn">今日院校</Box>
              </Box>
            </Box>
            {/* V4：该专业院校库待录入 —— 纯占位，不弹错、不提示刷新 */}
            <Box className="hero-empty-note">本专业院校数据待录入</Box>
          </Box>
        </Box>
      </Box>
    )
  }

  const uni = today.university
  // 背景优先级：自定义背景图（不受 bgEnabled 影响） > 今日院校校园图（需开关开启） > 纯色
  const customSrc = customBgPath ? themeImageUrl(customBgPath) : null
  const showUniImage = bgEnabled && today.image != null
  const finalBgSrc = customSrc ?? (showUniImage ? today.image!.url : null)
  const showImage = finalBgSrc != null && !imgFailed
  const showEmblemImg = today.emblem != null && !emblemFailed
  const initials = initialOf(uni.name)
  // 横版组合校徽 → .emblem-fit-left（cover + 左对齐，裁出左侧圆形徽章区块）；
  // 竖版 → .emblem-fit-top；近正方形 / 未知 → 空串，保持 contain 全图可见。
  const emblemFitCls = emblemFitClass(emblemRatio)

  const hasDetails =
    Boolean(uni.intro) || today.badges.length > 0 || uni.strengths.length > 0 || uni.links.length > 0
  const detailsOpen = detailsAnchor !== null

  return (
    <Box className={`hero hero-identity${showImage ? ' has-image' : ''}`}>
      {showImage && (
        <img className="hero-img" src={finalBgSrc!} alt={uni.name} onError={() => setImgFailed(true)} />
      )}
      {showImage && <Box className="hero-mask" />}

      <Box className="hero-inner">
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
                      // 存入的必须是渲染绑定值本身（= 派生比对用的 emblemSrc），
                      // 不能换成 e.currentTarget.currentSrc / .src（themeimg:// 无字节一致保证）
                      src: today.emblem!.url,
                      ratio: resolveEmblemRatio(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
                    })
                  }
                />
              </Box>
            ) : (
              <svg className="emblem-badge" width="52" height="52" viewBox="0 0 82 82" aria-hidden="true">
                <circle className="emblem-disc" cx="41" cy="41" r="38" />
                <circle className="emblem-ring-outer" cx="41" cy="41" r="38" />
                <circle className="emblem-ring-inner" cx="41" cy="41" r="31.5" />
                <text x="41" y="41" textAnchor="middle" dominantBaseline="central" className="emblem-text">
                  {initials}
                </text>
              </svg>
            )}

            <Box className="uni-name">
              {/*
                ⚠️ 交互口径（2026-10-06 用户拍板）：院校名**不弹详情** ——
                护栏 qa-v414-detail-dialogs.test.ts 断言此处必须是纯文本 Box。
              */}
              <Box className="cn">{uni.name}</Box>
              {uni.enName && <Box className="en">{uni.enName}</Box>}
              {uni.motto && (
                <Box className="motto">
                  <Box className="bar" />
                  <Box className="txt">{uni.motto}</Box>
                </Box>
              )}
            </Box>

            <Box className="hero-actions">
              {hasDetails && (
                <button
                  type="button"
                  className="hero-more"
                  aria-expanded={detailsOpen}
                  aria-controls="hero-details"
                  onClick={(e) => setDetailsAnchor(detailsOpen ? null : e.currentTarget)}
                >
                  院校详情
                  <span className="chev" aria-hidden="true">
                    ▾
                  </span>
                </button>
              )}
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

          {/* 次级行：排名 / 评估等以纯文本呈现，最多 3 项；其余在「院校详情」中完整可查 */}
          {today.badges.length > 0 && (
            <Box className="hero-meta">
              {today.badges.slice(0, 3).map((b, i) => (
                <span key={`${b.kind}-${i}`} className="hero-meta-item" data-tone={b.tone} title={b.title}>
                  {b.text}
                </span>
              ))}
              {today.badges.length > 3 && (
                <span className="hero-meta-more">等 {today.badges.length} 项</span>
              )}
            </Box>
          )}
        </Box>
      </Box>

      {/* 院校详情浮层：低频信息分层展示，不截断、不删除 */}
      <Popover
        id="hero-details"
        open={detailsOpen}
        anchorEl={detailsAnchor}
        onClose={() => setDetailsAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { className: 'hero-details-paper' } }}
      >
        <Box className="hero-details">
          {uni.intro && (
            <section className="hd-section">
              <h4 className="hd-title">学校简介</h4>
              <p className="hd-intro">{uni.intro}</p>
            </section>
          )}

          {today.badges.length > 0 && (
            <section className="hd-section">
              <h4 className="hd-title">排名与评估</h4>
              <ul className="hd-badges">
                {today.badges.map((b, i) => (
                  <li key={`d-${b.kind}-${i}`} className="hd-badge" data-tone={b.tone} title={b.title}>
                    {b.text}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {uni.strengths.length > 0 && (
            <section className="hd-section">
              <h4 className="hd-title">优势学科</h4>
              <Box className="hero-strengths hd-strengths">
                {uni.strengths.map((s, i) => {
                  /**
                   * V4.15（用户拍板「方案 B」）：优势学科词条可点 → 跳搜索引擎检索。
                   * title 必须写明「非官方」；护栏 qa-v415 会查 className 与 onClick 形态。
                   */
                  const searchUrl = buildStrengthSearchUrl(uni.name, s)
                  return (
                    <button
                      key={i}
                      type="button"
                      className="chip strength-chip"
                      title={`在浏览器搜索「${s} · ${uni.name}」（打开搜索引擎结果，非官方页面）`}
                      onClick={() => void uniOpenLink(searchUrl)}
                    >
                      {s}
                    </button>
                  )
                })}
              </Box>
            </section>
          )}

          {uni.links.length > 0 && (
            <section className="hd-section">
              <h4 className="hd-title">官方入口</h4>
              <Box className="hero-links hd-links">
                {uni.links.map((l, i) => (
                  <button key={i} type="button" className="hero-link" onClick={() => void uniOpenLink(l.url)}>
                    {l.label}
                  </button>
                ))}
              </Box>
            </section>
          )}
          {/* 图片署名：低频信息，从首屏身份区移入详情浮层（仅「院校校园图」态显示；自定义背景图不署名） */}
          {showImage && today.image && customSrc == null && (
            <p className="hd-credit">图源：{today.image.attribution}</p>
          )}
        </Box>
      </Popover>
    </Box>
  )
}

export default UniversityHeroCard
