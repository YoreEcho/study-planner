/**
 * 优势学科词条 → 搜索引擎检索 URL（V4.15 · 2026-10-07 用户拍板「方案 B」）
 *
 * ## 为什么是「跳检索」而不是「跳某个权威页」
 * `strengths` 里的 343 个词条（四专业 202 所院校）是**各校自述的研究特色**
 * （如「轨道交通专用通信与列控」），不是教育部《学位授予和人才培养学科目录》里的学科名。
 * 第四轮学科评估 / 软科中国最好学科排名 / GRAS 都**只评一级学科**，不存在方向级官方页面；
 * 数据里也没存过词条的出处 URL。⇒ **客观上配不到可核查的官方链接**
 * （完整核查见 `docs/优势学科可点击跳转-核查清单.html`）。
 *
 * 检索是唯一「零编造」的全覆盖方案：它不声称任何权威性，只是把用户带到入口，
 * 由用户自己判断。代价是**落到哪些页面由搜索引擎决定** —— 所以调用方必须在 UI 上
 * 写明「打开搜索引擎结果，非官方页」，不能让用户误以为打开了官网。
 *
 * ## 搜索引擎选型（为什么默认 cn.bing.com）
 * - `www.google.com` 在中国大陆无法正常直连 —— **不能作为默认**，点了可能打不开。
 * - `www.baidu.com` 可直连，但专业长尾词的结果质量差、广告与百家号占比高。
 * - `cn.bing.com` 可直连且结果质量相对好 —— 取它作默认值。
 * ⚠️ 这是基于「中国大陆普通网络环境」的判断，不是实测结论；换引擎只需改
 *   `DEFAULT_STRENGTH_SEARCH_ENGINE` 这一个常量（或调用方显式传入）。
 */

/** 可选引擎（键 → 检索落地页前缀） */
export type StrengthSearchEngine = 'bing-cn' | 'baidu'

export const STRENGTH_SEARCH_BASES: Record<StrengthSearchEngine, string> = {
  'bing-cn': 'https://cn.bing.com/search?q=',
  baidu: 'https://www.baidu.com/s?wd='
}

/** 缺省引擎 —— 见文件头「搜索引擎选型」；更换只改这一行 */
export const DEFAULT_STRENGTH_SEARCH_ENGINE: StrengthSearchEngine = 'bing-cn'

/**
 * 拼「院校名 + 优势学科词条」的检索 URL。
 *
 * @param school 院校中文名（如「北京交通大学」）
 * @param term   优势学科词条（如「轨道交通专用通信与列控」）
 * @param engine 搜索引擎；缺省走 `DEFAULT_STRENGTH_SEARCH_ENGINE`
 * @returns 可直接喂给 `uniOpenLink` 的完整 URL
 *
 * ★ **词条为空一律返回空串** —— 绝不能退化成「只搜校名」：
 *   同一所院校的 3~5 个词条若共享一个「只搜校名」的链接，点哪个都一样，
 *   等于用校级搜索冒充方向级入口。脏数据（空词条）宁可不渲染按钮，也不能误导。
 * ★ 必须 `encodeURIComponent`：词条里有中文是正常的，还有带括号/斜杠的
 *   （如「移动通信（4G/5G/6G）」「3S 集成与气象应用」），不编码会拼出畸形 URL。
 */
export function buildStrengthSearchUrl(
  school: string,
  term: string,
  engine: StrengthSearchEngine = DEFAULT_STRENGTH_SEARCH_ENGINE
): string {
  const keyword = term.trim()
  if (keyword === '') return ''
  const owner = school.trim()
  const q = owner === '' ? keyword : `${owner} ${keyword}`
  const base = STRENGTH_SEARCH_BASES[engine] ?? STRENGTH_SEARCH_BASES[DEFAULT_STRENGTH_SEARCH_ENGINE]
  return `${base}${encodeURIComponent(q)}`
}
