/**
 * 「所在学校」选项来源（V4 测绘专业校级假日失效修复）
 *
 * ★ 语义纠正：「所在学校」是一个**校级假日匹配**控件 —— 它回答的是
 *   「你的放假安排按哪所学校的校历来算」，而**不是**「当前专业的院校库里有哪些校」。
 *   这两者本无因果关系：种子 holidays-cn.json 的 `schoolLayer` 只为个别院校提供了
 *   校庆停课 / 秋假 / 国庆不补课等差异，与该院校是否出现在某个专业的院校库里无关。
 *
 * ★ 上一轮的 bug 正是把这两个语义混为一谈：选项只从「当前专业院校库」取，
 *   而 0816（测绘）库里没有北京交通大学 → 测绘用户**在 UI 上根本选不到自己学校**
 *   → `schoolLayer` 永远匹配不上 → 10 条校级假日差异全部失效，
 *   用户在 9 月 9 日这种日子会看到「正常上课」的错误结果。
 *
 * ★ 所以这里的正确做法是：选项 = 四专业院校库并集 ∪ 校级假日已知院校 ∪ 用户当前已存值。
 *   注意**不改动院校库本身**的语义 —— 院校库仍然是「当前专业有哪些院校」；
 *   这里只是让这一个设置项的选项来源与专业解耦。
 *
 * ★ V4.3 新增两条需求：
 *   ① 「新用户选学校时包含现在四专业所有学校」→ 选项来源从「当前专业库」升级为
 *     **四专业并集**（85 所）。数据由主进程新通道 `uni:listAllNames` 下发
 *     （uni:list 硬编码当前专业，拿不到其它三个专业）。
 *   ② 「按照拼音顺序排序」→ 结果统一走 `Intl.Collator('zh-CN')` 拼音序，
 *     不再保持传入顺序。
 *
 * 纯函数（无 React / 无 IO），主进程与渲染层共用，便于直接单测。
 */

/** 校级假日已知院校名（来自 holiday:get 快照的 schoolLayerSchool）；空串 / 缺省 → 视为无 */
function normalizeSchoolName(raw: string | null | undefined): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

/**
 * 中文校名排序用的比较器。
 *
 * ★ 用 `Intl.Collator('zh-CN')` 而不是默认 `Array#sort()`：默认排序按 UTF-16 码位，
 *   会把「重庆大学」排在「北京大学」前面（码位序≠ 拼音序），完全不符合用户预期。
 * ★ 依赖运行时 ICU 数据。已在 Node 22.22.2 与 Electron 33 内置的 Node 20.18.3 上实测：
 *   `Intl.Collator.supportedLocalesOf(['zh-CN'])` 非空，两者输出一致（见单测）。
 */
const PINYIN_COLLATOR = new Intl.Collator('zh-CN')

/**
 * 构造「所在学校」下拉的选项列表。
 *
 * @param universityNames 院校库校名（**四专业并集**，可含空 / 重复 / 非字符串项，内部剔除）
 * @param currentSchool   用户 ui-prefs 里已存的值（即使不在院校库中也要保留可见，
 *                        否则已选值会在下拉里「消失」）
 * @param schoolLayerSchool 校级假日已知院校名（不在院校库中时，并入选项）
 * @returns 去重后的校名数组，**按中文拼音序**（`Intl.Collator('zh-CN')`）
 *
 * ★ 去重在排序**之前**做（按 trim 后的名字）：同一所学校跨多个专业出现时只保留一项，
 *   否则「北京邮电大学」会在下拉里出现两次。
 * ★ 排序在去重**之后**做，保证结果整体有序（含已选值与校级假日院校）。
 */
export function buildSchoolOptions(
  universityNames: readonly (string | null | undefined)[],
  currentSchool: string | null | undefined,
  schoolLayerSchool: string | null | undefined
): string[] {
  const seen = new Set<string>()
  const push = (raw: string | null | undefined): void => {
    const name = normalizeSchoolName(raw)
    if (name === '' || seen.has(name)) return
    seen.add(name)
  }
  // ① 用户已选值 —— ★ 必须**无条件**并入：即使用户手填了一个不在任何专业库里的
  //    学校名，它也必须出现在选项里，否则 MUI Select 的当前值会「消失」（显示空白）。
  push(currentSchool)
  // ② 四专业院校库并集
  for (const n of universityNames) push(n)
  // ③ 校级假日已知院校 —— ★ 解耦点：它不属于任何专业库也必须可选，
  //    否则该校校历差异对该专业用户永久失效
  push(schoolLayerSchool)
  // ④ 按拼音排序（三处来源一视同仁地在最后统一排序）
  return Array.from(seen).sort(PINYIN_COLLATOR.compare)
}
