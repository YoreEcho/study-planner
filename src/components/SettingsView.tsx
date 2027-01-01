/**
 * 设置页（V3 T03 · §(a) A-4 全量重写）
 *
 * 结构严格对齐设计稿 docs/v3-preview/settings-preview.html：
 *   左侧导航（208px，`.set-nav`）+ 右侧三页签（激活态用 `.page.active`）+ 底部 `.statusbar`。
 *   三个页签：外观（skin）/ 院校库（lib）/ 常规（gen）。
 *
 * 数据契约（硬约束 C1）：新增 UI 偏好一律经 `ui:getPrefs` / `ui:setPrefs` 落
 *   `userData/ui-prefs.json`，**绝不写入 settings.json**；`Settings` 仍为恰好 6 字段。
 *
 * 职责边界（T03/T04 分工）：
 *   - 本组件负责：设置项 UI + 读写 ui-prefs.json + `.skin-demo` 的**局部**预览（demo 块内联 --brand*）。
 *   - 不负责：全局 CSS 变量注入（`--glass-bg` / `--glass-blur` / `--hero-mask-strength` /
 *     `--widget-alpha` / `applyBrandTheme` 的 fixed 模式）—— 归 T04。
 *
 * 保留功能（不得丢失）：手填配色覆盖层、开机自启、院校库、学期设置、格言收藏、数据备份/打开目录。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import Switch from '@mui/material/Switch'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import Divider from '@mui/material/Divider'
import Chip from '@mui/material/Chip'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import DonateDialog from './DonateDialog'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import AddIcon from '@mui/icons-material/Add'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined'
import TuneIcon from '@mui/icons-material/Tune'
import PaletteIcon from '@mui/icons-material/Palette'
import SchoolIcon from '@mui/icons-material/School'
import WidgetsIcon from '@mui/icons-material/Widgets'
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth'
import StorageIcon from '@mui/icons-material/Storage'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import type {
  ColorMode,
  CropperPathInfo,
  Discipline,
  DisciplineCatalog,
  HolidayDay,
  HolidayKind,
  HolidaySnapshot,
  NewUniversityInput,
  PeriodMapping,
  PinDuration,
  Quote,
  QuoteTopic,
  RankingSyncResult,
  Settings,
  SoundId,
  TermSettings,
  UiColorCard,
  UiPrefs,
  University,
  UniversityBrandOverrides,
  Weekday
} from '../types'
import { isValidHM, weekdayName, weekdayOf } from '../lib/dateUtils'
import { DEFAULT_TERM_START, DEFAULT_TERM_WEEKS, termWeekBounds } from '../lib/termWeek'
import {
  disciplineLabel,
  grasNotice,
  isDisciplineDataReady,
  policyStatement,
  selectionText
} from '../lib/discipline'
import { quotes } from '../data/quotes'
import { universityAbbr } from '../data/universityAbbr'
import { resolveBrand } from '../lib/brand'
import { deriveDarkPalette } from '../theme/darkPalette'
import type { ResolvedTheme } from '../lib/themeMode'
import { buildSchoolOptions } from '../lib/schoolOptions'
import {
  appGetAutoLaunch,
  appImportImage,
  appOpenUserDataFolder,
  appSetAutoLaunch,
  discGet,
  discList,
  discSwitch,
  cropperGetPath,
  cropperLaunch,
  cropperPickPath,
  favList,
  favRemove,
  holidayClearOverride,
  holidayGet,
  holidaySetOverride,
  ipcErrorMessage,
  rankingSync,
  settingsSet,
  termGet,
  uiGetPrefs,
  uiSetPrefs,
  widgetNotifyRefresh,
  widgetResetPos,
  uniAddUniversity,
  uniClearBrandOverride,
  uniGetBrandOverrides,
  uniImportFile,
  uniList,
  uniListAllNames,
  uniOpenLink,
  uniPin,
  uniRemoveUniversity,
  uniSetBrandOverride,
  uniSetRotation,
  uniUnpin
} from '../ipc'
import UniversityLibrarySettings from './v3/UniversityLibrarySettings'
import TermSettingsPanel from './v3/TermSettingsPanel'
import OnlineUpdateSettings from './v3/OnlineUpdateSettings'
import DisciplinePicker from './DisciplinePicker'
import { WheelPickerField, WheelSelectField } from './WheelPicker'

interface SettingsViewProps {
  settings: Settings | null
  onRefresh: () => Promise<void>
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
  /**
   * 当前实际生效的明暗（浅色 / 深色）。配色 demo 在深色下应继承全局深色派生令牌，
   * 不能把浅色色卡的 hex/tint 用内联变量写进深色页面。
   */
  resolvedTheme?: ResolvedTheme
  /** 区分连续两次来自同一入口的请求，复用当前表单。 */
  requestId: number
  initialTab?: SettingsTab
  /**
   * ★ V4.11：需要滚动定位的分区锚点（目前只有 'widget' → #sec-widget）。
   * 空/未给 → 只切页不滚动。分区 id 见各 .sec 上的 id 属性。
   */
  focusSection?: 'widget' | null
  /**
   * ★ 2026-12-14：每次外观偏好落盘成功后把最新值回传给 App。
   *
   * 为什么必须有这条：App 原本只在「设置页关闭」时 `refreshUiPrefs()`，
   * 也就是说拖动「卡片不透明度 / 毛玻璃模糊强度」时，主界面的 CSS 变量**整个过程中不动**，
   * 用户只能关窗才可能看到变化（而且那一次刷新是异步的，慢一拍）。
   * 这与设置页自己承诺的「改动即时生效」相矛盾，也是「拖了没反应」的第三个成因。
   * 现在改为：保存成功 → 立刻回传 → App 的 uiPrefs 状态更新 → applyUiPrefs 注入变量。
   */
  onUiPrefsSaved?: (prefs: UiPrefs) => void
}

/**
 * 设置页分区（pane）标识。
 *
 * ★ 苹果风格重分类（2026-12-12）：原为 skin/lib/gen 三页签，「常规」堆了 11 个分区。
 *   按 Apple `settings.md › Desktop (macOS)` 的做法改为多 pane（每组一类不常改的设置），
 *   左侧边栏导航始终可见并高亮当前 pane（`sidebars.md › Best practices`）。
 *   实现上不移动任何业务 JSX：给每个 `.sec` / 附属块加 `data-pane`，由 CSS 过滤显示，
 *   因此所有分区 id、handler、数据契约（含挂件 ⚙ 用的 #sec-widget 锚点）全部保留。
 */
type SettingsTab = 'general' | 'appearance' | 'university' | 'widget' | 'calendar' | 'data' | 'about'

/** 每个 pane 只保留标题；不再为每页写一段常驻或塞进 ⓘ 的简介。 */
const PANE_META: Record<SettingsTab, string> = {
  general: '通用',
  appearance: '外观',
  university: '院校库',
  calendar: '学期与校历',
  widget: '桌面挂件',
  data: '数据',
  about: '关于'
}

/** 由「常规」页拆出的 pane；这些 pane 共用 #page-gen 容器，内部各 .sec 由 data-pane 过滤 */
const GEN_PANES: SettingsTab[] = ['general', 'widget', 'calendar', 'data', 'about']

/** focusSection → 分区 DOM id 的唯一映射（新增分区只改这里，别散落成硬编码字符串） */
const SECTION_ANCHOR: Record<'widget', string> = { widget: 'sec-widget' }

/**
 * ★ V4.13（修 U1）：应用版本改为**编译期从 package.json 注入**，不再硬编码。
 *
 * 为什么必须改：此前写死 `'循光序 v3.0-preview'`，而打包版本一路走到 4.3.4，
 * 用户装的是 4.3.4、界面却显示 v3.0-preview —— 这类「自己骗自己」的文案会持续误导
 * （包括我自己在写文档时都不敢直接引用界面上的版本号）。
 *
 * 注入方式见 `vite.config.ts` 的 `define` 与 `src/globals.d.ts` 的类型声明。
 * 为什么不用 IPC：版本是构建期常量，且 `V3_INVOKE_CHANNELS` 的项数是被断言的冻结契约，
 * 不该为一处展示文本新增通道。
 */
const APP_VERSION = __APP_VERSION__
const APP_VERSION_LABEL = `循光序 v${APP_VERSION}`

/**
 * 院校数据版本。
 *
 * ⚠️ 此前同样写死 `'2026.09'`，而四库种子早已是 `2026.10-08xx rN`（0816 更是 r3）。
 * 现在改为**从当前专业实际加载到的库读**（`libraryVersion` state，随 `discGet` 一起更新），
 * 读不到时显示 `UNI_DATA_VERSION_FALLBACK`（「未知（库未加载）」）
 * —— 宁可承认不知道，也不显示一个与实际加载数据无关的串。
 */
const UNI_DATA_VERSION_FALLBACK = '未知（库未加载）'

const SOUND_OPTIONS: { value: SoundId; label: string }[] = [
  { value: 'ding', label: '叮咚（清脆）' },
  { value: 'bell', label: '铃声（柔和）' },
  { value: 'chime', label: '钟声（低沉）' },
  { value: 'sunrise', label: '日出琶音' },
  { value: 'harp', label: '竖琴' },
  { value: 'marimba', label: '木琴' },
  { value: 'glass', label: '玻璃铃' },
  { value: 'warm', label: '暖和弦' }
]

const ADVANCE_OPTIONS: number[] = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]

/** 同校多背景自动轮播间隔（秒）：与 electron/uiPrefs.ts 的 carouselSeconds 合法区间 [10,600] 一致 */
const CAROUSEL_INTERVAL_OPTIONS: { value: number; label: string }[] = [
  { value: 30, label: '30 秒' },
  { value: 60, label: '1 分钟' },
  { value: 300, label: '5 分钟' }
]

const TOPIC_LABEL: Record<QuoteTopic, string> = {
  study: '学习',
  time: '时间',
  persist: '坚持',
  method: '方法',
  life: '人生'
}

/** 节假日来源 → 中文展示名（V4） */
const ORIGIN_LABEL: Record<HolidayDay['origin'], string> = {
  national: '国务院',
  school: '校历',
  user: '手动',
  rule: '兜底规则',
  import: '导入'
}

/** 「按课表」下拉选项（0 = 按当日自然星期，1..7 = 指定星期） */
const WORKDAY_WEEKDAY_OPTIONS: { value: string; label: string }[] = [
  { value: '0', label: '按当日星期（默认）' },
  { value: '1', label: '按周一' },
  { value: '2', label: '按周二' },
  { value: '3', label: '按周三' },
  { value: '4', label: '按周四' },
  { value: '5', label: '按周五' },
  { value: '6', label: '按周六' },
  { value: '7', label: '按周日' }
]

/** 「固定色（可读性保底）」内置色卡：默认蓝 / 清华紫 / 东南绿（来自设计稿 settings-preview.html:409-426） */
const BUILTIN_COLOR_CARDS: UiColorCard[] = [
  { hex: '#2e5aac', deep: '#19315F', c2: '#5B86D6', tint: '#E8EEF9', name: '默认蓝', src: '内置中性兜底色' },
  { hex: '#660874', deep: '#3A0644', c2: '#D93379', tint: '#F3E6F7', name: '清华紫', src: '章程附件三 · 已校准' },
  { hex: '#4D7C2C', deep: '#26401A', c2: '#8DBF5A', tint: '#EDF4E6', name: '东南绿', src: '校标标准色 · 已校准' }
]

/** 四个滑块的 UI 元数据（min/max/默认/step/单位，逐条来自 §(b) B-2，未自造） */
interface SliderMeta {
  key: 'cardAlpha' | 'blurPx' | 'maskDepth' | 'widgetAlpha'
  label: string
  min: number
  max: number
  step: number
  /** 值格式化：unit 为 '%' 时输出 `92%`；'px' 时输出 `10 px` */
  unit: '%' | 'px'
  /**
   * 是否属于「透明类」调节（卡片不透明度 / 毛玻璃模糊强度）。
   * 这类滑块调的是被「减少透明效果」整体关掉的那组效果，
   * 于是 reduceTransparency=true 时必须禁用 —— 否则就是审查 P1-1 那种
   * 「拖了没反应、界面也不提示」的空转控件。
   * 遮罩深度（只作用于顶部通栏）与挂件透明度不受影响，不标此字段。
   */
  transparency?: boolean
}

const SLIDER_META: SliderMeta[] = [
  { key: 'cardAlpha', label: '卡片不透明度', min: 60, max: 100, step: 1, unit: '%', transparency: true },
  { key: 'blurPx', label: '毛玻璃模糊强度', min: 0, max: 24, step: 1, unit: 'px', transparency: true },
  { key: 'maskDepth', label: '背景图遮罩深度', min: 40, max: 95, step: 1, unit: '%' },
  { key: 'widgetAlpha', label: '挂件透明度', min: 50, max: 100, step: 1, unit: '%' }
]

/** 滑块值 → 显示文本（'92%' / '10 px'，与设计稿 .vl 输出逐字一致） */
function formatSliderValue(value: number, unit: '%' | 'px'): string {
  return unit === '%' ? `${value}%` : `${value} px`
}

/** 学科评估展示文本 */
function levelText(level: string | null, state?: string): string {
  if (state === 'officially_absent') return '未公布或不适用'
  return state === 'unchecked' ? '待核实' : level ?? '待核实'
}

/** 当前院校锁定条 / 表格「轮换」列的档位 chips */
const PIN_DURATION_CHIPS: { value: PinDuration; label: string }[] = [
  { value: '1d', label: '1 日' },
  { value: '3d', label: '3 日' },
  { value: '1w', label: '一周' },
  { value: '1m', label: '一月' },
  { value: 'forever', label: '永久' }
]

/** 「.search」内的原生输入控件（避免 MUI TextField 自带边框与设计稿冲突） */
const NativeTextInput: React.FC<{
  value: string
  placeholder: string
  onChange: (value: string) => void
  ariaLabel: string
}> = ({ value, placeholder, onChange, ariaLabel }) => (
  <input
    type="text"
    value={value}
    placeholder={placeholder}
    aria-label={ariaLabel}
    onChange={(e) => onChange(e.target.value)}
  />
)

/** 设置页统一下拉：全部改用与日期 / 时间相同的滚轮弹窗，不再保留原生 select */
const SettingWheelSelect: React.FC<{
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  ariaLabel: string
  disabled?: boolean
}> = ({ value, onChange, options, ariaLabel, disabled = false }) => (
  <WheelSelectField
    className="wheel-field--settings"
    value={value}
    options={options}
    disabled={disabled}
    ariaLabel={ariaLabel}
    title={`选择${ariaLabel}`}
    style={ariaLabel.includes('生效星期') ? { maxWidth: 192 } : undefined}
    onChange={onChange}
  />
)

const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onRefresh,
  onSnackbar,
  requestId,
  initialTab = 'general',
  focusSection = null,
  resolvedTheme = 'light',
  onUiPrefsSaved
}) => {
  // ===== 当前页签 =====
  const handledRequest = useRef(requestId)
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  // 首次进入才挂载分区，返回时保留尚未保存的表单和子组件状态。
  const [visited, setVisited] = useState(() => new Set<SettingsTab>([initialTab]))
  // 通用区从导航开始。后续每次绘制只追加一组，保留已挂载控件和焦点。
  const [groups, setGroups] = useState({ general: initialTab === 'general' ? -1 : 0, appearance: 1 })
  const navReady = groups.general >= 0
  const finishNavigation = (): void => {
    if (!navReady) setGroups(prev => ({ ...prev, general: Math.max(0, prev.general) }))
  }
  useEffect(() => {
    if (tab !== 'general' && tab !== 'appearance') return
    const limit = tab === 'general' ? 2 : 8
    if (groups[tab] >= limit) return
    let timer: number | undefined
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        React.startTransition(() => setGroups(prev => ({ ...prev, [tab]: Math.min(limit, prev[tab] + 1) })))
      }, 0)
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [tab, groups])
  const selectTab = (next: SettingsTab): void => {
    finishNavigation()
    // 在面板 DOM 变更前复位，避免提交时同步计算新面板布局。
    if (next !== tab && paneRef.current) paneRef.current.scrollTop = 0
    React.startTransition(() => {
      if (!visited.has(next)) setVisited(previous => new Set(previous).add(next))
      setTab(next)
    })
  }

  /**
   * 系统层面的「减少透明 / 高对比」实时状态。
   *
   * 为什么必须单独读：`prefers-reduced-transparency: reduce` 在 Windows 上跟随
   * 「设置 › 个性化 › 颜色 › 透明效果」开关（实测 EnableTransparency=0 → 该媒体查询为真）。
   * apple.css 的两条降级规则会把卡片改成实底并清掉 backdrop-filter，于是
   * 「卡片不透明度 / 毛玻璃模糊强度」两个滑块**必然**空转 —— 这是正确的无障碍行为，
   * 但界面上原先只有应用内开关那一行说明，用户看到的是「拖了半天没变化」。
   * 这里把系统状态读出来并显式告知，同时在档位后标注「受限」。
   *
   * 用 matchMedia 而非一次性取值：用户可能在应用运行时去改系统设置。
   */
  const [osReduce, setOsReduce] = useState<boolean>(false)
  const [osForcedColors, setOsForcedColors] = useState<boolean>(false)
  useEffect(() => {
    const mqReduce = window.matchMedia('(prefers-reduced-transparency: reduce)')
    const mqForced = window.matchMedia('(forced-colors: active)')
    const sync = (): void => {
      setOsReduce(mqReduce.matches)
      setOsForcedColors(mqForced.matches)
    }
    sync()
    mqReduce.addEventListener('change', sync)
    mqForced.addEventListener('change', sync)
    return () => {
      mqReduce.removeEventListener('change', sync)
      mqForced.removeEventListener('change', sync)
    }
  }, [])

  const paneRef = useRef<HTMLDivElement>(null)
  // 仅在外部再次要求打开设置时切页，保留已访问页面的输入与焦点顺序。
  useEffect(() => {
    if (handledRequest.current === requestId) return
    handledRequest.current = requestId
    selectTab(initialTab)
  }, [requestId, initialTab])

  // ===== 打赏对话框（V4.27）=====
  // gen 页签「支持作者」卡片的入口态；安装首启弹窗走 App.tsx，两边共用同一个组件
  const [donateOpen, setDonateOpen] = useState(false)

  /**
   * ★ V4.11：滚动定位到指定分区（挂件 ⚙ → 常规页「桌面挂件」分区）。
   *
   * ★ 为什么必须依赖 [tab, focusSection] 而不是只在挂载时跑一次：
   *   分区是**条件渲染**的（tab !== 'gen' 时整个常规页都不在 DOM 里）。
   *   若在挂载同一 tick 内 scrollIntoView，getElementById 返回 null → 静默失败，
   *   症状是「跳到常规页了但没滚过去」，且不报错、极难定位。
   *   所以要等 tab 变成目标页之后再滚。
   * ★ 滚动容器是 .content（v3.css 的 overflow:auto），scrollIntoView 会滚它。
   */
  useEffect(() => {
    if (!focusSection || focusSection !== tab) return
    const anchor = SECTION_ANCHOR[focusSection]
    if (!anchor) return
    const el = document.getElementById(anchor)
    if (!el) return
    el.scrollIntoView({ block: 'start' })
  }, [tab, focusSection])

  // ===== 提醒 / 节次（settings.json，6 字段内）=====
  const [advance, setAdvance] = useState<number>(10)
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true)
  const [soundId, setSoundId] = useState<SoundId>('ding')
  const [trayEnabled, setTrayEnabled] = useState<boolean>(true)
  const [periodTimes, setPeriodTimes] = useState<PeriodMapping[]>([])
  const [periodError, setPeriodError] = useState<string>('')

  // ===== V2 外观 / 收藏 =====
  const [favorites, setFavorites] = useState<Quote[]>([])

  // ===== V3 院校库 + 学期 =====
  const [universities, setUniversities] = useState<University[]>([])
  /**
   * 「所在学校」下拉的选项来源：四专业院校库并集的校名（uni:listAllNames）。
   * ★ 与 `universities`（仅当前专业，喂院校库表格）是**两份不同的数据**，互不替代：
   *   表格要显示 id / 配色 / 轮换开关，必须拿完整 University；下拉只需要校名。
   */
  const [allSchoolNames, setAllSchoolNames] = useState<string[]>([])
  const [pinnedId, setPinnedId] = useState<string | null>(null)
  const [pinExpiresOn, setPinExpiresOn] = useState<string | null>(null)
  const [qsRefreshDue, setQsRefreshDue] = useState<boolean>(false)
  /**
   * V4.18 第 2 期：院校数据上次更新日期（TodayUniversity.lastLibraryUpdatedAt）。
   * 提示条此前硬编码「2026-09-30」，与任何字段都无关联；现改真实字段，
   * null（从未更新过）时提示条**删掉日期文字**，不留假数据。
   */
  const [lastLibraryUpdatedAt, setLastLibraryUpdatedAt] = useState<string | null>(null)
  /**
   * 榜单证据库版本取证（2026-12）：版本号 / 内容定稿日 / 本机上次同步时间。
   * 只在「院校库」面板做只读展示，用于回答「我看到的名次是哪一版、什么时候采的」。
   */
  const [libraryDataVersion, setLibraryDataVersion] = useState<string | null>(null)
  const [libraryDataUpdatedAt, setLibraryDataUpdatedAt] = useState<string | null>(null)
  const [libraryLastSyncedAt, setLibraryLastSyncedAt] = useState<string | null>(null)
  const [termSettings, setTermSettings] = useState<TermSettings | null>(null)
  const [todayUniversity, setTodayUniversity] = useState<University | null>(null)
  /**
   * ★ V4.13：当前专业实际加载到的院校库版本（`discGet().libraryVersion`）。
   * null = 尚未加载 / 库无版本字段 → 界面显示 `UNI_DATA_VERSION_FALLBACK`，
   * **绝不回落到某个写死的常量**（那正是本次要修的 U1 病根）。
   */
  const [libraryVersion, setLibraryVersion] = useState<string | null>(null)

  /**
   * ★ V4.32：当前专业的软科名次口径（`discGet().ruankeSource`）。
   * 'bcsr' = 名次取自 BCSR2025 一级学科榜（year 2025，徽章含「· 前 X%」）；
   * 'bcmr' = 该专业无 BCSR 学科榜，名次取自 BCMR2026 专业榜（year 2026，无百分位段）。
   * null = 尚未加载 → 界面按 'bcsr' 显示（保守：与既有 0810/0812/0839/0816 一致）。
   */
  const [ruankeSource, setRuankeSource] = useState<'bcsr' | 'bcmr' | null>(null)

  // ===== V3 第二批：开机自启（系统级）=====
  const [autoLaunch, setAutoLaunch] = useState<boolean>(false)

  // ===== V3 增量：手填院校配色覆盖层 =====
  const [brandOverrides, setBrandOverrides] = useState<UniversityBrandOverrides>({})

  // ===== V3 新增：ui-prefs.json（C1：独立文件）=====
  const [uiPrefs, setUiPrefs] = useState<UiPrefs | null>(null)

  /**
   * 透明效果此刻是否被降级（应用内开关 / 系统偏好 / 高对比，三路合一）。
   * 供「卡片与背景」分区统一判定：滑块是否禁用、预览是否是实底、档位后缀怎么标。
   * 注意三路是**并列**关系，不是互相覆盖 —— CSS 侧同样是三条独立规则。
   */
  const reduceActive = uiPrefs?.reduceTransparency === true || osReduce || osForcedColors

  // 用户手选的固定色卡（本地维护候选集；当前生效值在 uiPrefs.fixedColor）
  const [colorCards, setColorCards] = useState<UiColorCard[]>(BUILTIN_COLOR_CARDS)

  // ===== V4：当前专业（disc:* =====
  const [catalog, setCatalog] = useState<DisciplineCatalog | null>(null)
  const [currentDiscipline, setCurrentDiscipline] = useState<Discipline | null>(null)
  /** 院校 id → 本专业档位（discGet().tierByUniversity；null = 未入选）。院校表「档位」列数据源 */

  // ===== V4：节假日与校历 =====
  const [holiday, setHoliday] = useState<HolidaySnapshot | null>(null)
  const [holidayDate, setHolidayDate] = useState<string>('')
  const [holidayKind, setHolidayKind] = useState<HolidayKind>('holiday')
  const [holidayName, setHolidayName] = useState<string>('')
  const [holidayErr, setHolidayErr] = useState<string>('')

  // ===== V3.4：院校图片裁切工具（外部 Electron 应用）=====
  /** 当前解析到的裁切工具目录；null = 还没查 / 没找到 */
  const [cropperPath, setCropperPath] = useState<CropperPathInfo | null>(null)
  /** 启动/指定目录的过程态：置位时禁用按钮，防连点 */
  const [cropperBusy, setCropperBusy] = useState<boolean>(false)

  // ===== 院校库页签的本地筛选态 =====
  const [libQuery, setLibQuery] = useState<string>('')
  const [libFilter, setLibFilter] = useState<string>('all')
  /** 锁定条上待应用的档位（点「设为当前」后生效，或直接点档位即锁定当前院校） */
  const [pinDuration, setPinDuration] = useState<PinDuration>('1d')

  /** 用于避免重复写入 ui-prefs（同一值不重复落盘） */
  const lastPrefsRef = useRef<UiPrefs | null>(null)

  // ---------------------------------------------------------------- 数据加载

  useEffect(() => {
    if (settings) {
      setAdvance(settings.remindAdvanceMinutes)
      setSoundEnabled(settings.soundEnabled)
      setSoundId(settings.soundId)
      setTrayEnabled(settings.trayEnabled)
      setPeriodTimes(settings.periodTimes.map((p) => ({ ...p })))
    }
  }, [settings])

  // ===== V3 ui-prefs 读取 =====
  const loadUiPrefs = useCallback(async (): Promise<void> => {
    try {
      const prefs = await uiGetPrefs()
      const savedCard = prefs.fixedColor
      if (savedCard) {
        setColorCards(cards => cards.some(c => c.hex === savedCard.hex) ? cards : [...cards, savedCard])
      }
      setUiPrefs(prefs)
      lastPrefsRef.current = prefs
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadUiPrefs()
  }, [loadUiPrefs])

  // ===== V4 节假日快照读取 / 单日覆盖 =====
  const loadHoliday = useCallback(async (): Promise<void> => {
    try {
      setHoliday(await holidayGet())
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadHoliday()
  }, [loadHoliday])

  /** 设置单日覆盖（放假 / 调休上课） */
  const handleSetHolidayOverride = async (
    date: string,
    kind: HolidayKind,
    name?: string,
    asWeekday?: Weekday
  ): Promise<void> => {
    try {
      setHoliday(await holidaySetOverride({ date, kind, name, asWeekday }))
      onSnackbar(`${date} 已设为${kind === 'holiday' ? '放假' : '调休上课'}`, 'success')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  /** 恢复该日为官方数据 */
  const handleClearHolidayOverride = async (date: string): Promise<void> => {
    try {
      setHoliday(await holidayClearOverride(date))
      onSnackbar(`${date} 已恢复为官方数据`, 'success')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ===== V2 格言收藏 =====
  const loadFavorites = useCallback(async (): Promise<void> => {
    try {
      const ids = await favList()
      setFavorites(ids.map((id) => quotes.find((q) => q.id === id)).filter((q): q is Quote => Boolean(q)))
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadFavorites()
  }, [loadFavorites])

  // ===== V3 院校库 + 学期 + 今日院校（V4：改走 discGet，空库时 today 为 null，不报错）=====
  const refreshUniLibrary = useCallback(async (): Promise<void> => {
    try {
      const [list, snap, term] = await Promise.all([uniList(), discGet(), termGet()])
      setUniversities(list)
      setCurrentDiscipline(snap.current)
      setLibraryVersion(snap.libraryVersion ?? null)
      setRuankeSource(snap.ruankeSource ?? null)
      const today = snap.today
      // today === null = 该专业院校库尚无数据（空库降级），属预期状态，不提示错误
      setTodayUniversity(today ? today.university : null)
      if (today) {
        // V3.2 DEFECT-1 裁决后：当日手动切换（dayPick）会盖过 pin 的展示，
        // 但 pin 本身仍在 —— 这里用 pinnedUniversityId 如实回显锁定，避免误以为锁定丢了。
        const pid = today.pinnedUniversityId ?? (today.isPinned ? today.university.id : null)
        setPinnedId(pid)
        // 到期日取「真实 pin」的 pinnedExpiresOn（与 isPinned 解耦），
        // 避免 dayPick 盖住 pin 的当天到期日被置空 → 页面误显示「永久锁定」。
        setPinExpiresOn(pid ? today.pinnedExpiresOn ?? today.pinExpiresOn : null)
        setQsRefreshDue(today.qsRefreshDue)
        setLastLibraryUpdatedAt(today.lastLibraryUpdatedAt ?? null)
        setLibraryDataVersion(today.libraryDataVersion ?? null)
        setLibraryDataUpdatedAt(today.libraryDataUpdatedAt ?? null)
        setLibraryLastSyncedAt(today.libraryLastSyncedAt ?? null)
      } else {
        setPinnedId(null)
        setPinExpiresOn(null)
        setQsRefreshDue(false)
        setLastLibraryUpdatedAt(null)
        setLibraryDataVersion(null)
        setLibraryDataUpdatedAt(null)
        setLibraryLastSyncedAt(null)
      }
      setTermSettings(term)
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void refreshUniLibrary()
  }, [refreshUniLibrary])

  // ===== V4.3：「所在学校」下拉需要四专业并集（uni:list 只给当前专业）=====
  // 独立于 refreshUniLibrary 单独拉：拉取失败只影响下拉里的其它专业院校，
  // 不该把整个院校库表格 / 今日院校一起拖挂。
  useEffect(() => {
    let alive = true
    void uniListAllNames()
      .then((names) => {
        if (alive) setAllSchoolNames(names)
      })
      .catch(() => {
        /* 读不到并集时退化为「当前专业库 ∪ 已选值」，下拉仍可用，不弹错误打断设置页 */
      })
    return () => {
      alive = false
    }
  }, [])

  // ===== V3 第二批：开机自启 =====
  const loadAutoLaunch = useCallback(async (): Promise<void> => {
    try {
      setAutoLaunch(await appGetAutoLaunch())
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadAutoLaunch()
  }, [loadAutoLaunch])

  // ===== V3 增量：手填院校配色 =====
  const loadBrandOverrides = useCallback(async (): Promise<void> => {
    try {
      setBrandOverrides(await uniGetBrandOverrides())
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadBrandOverrides()
  }, [loadBrandOverrides])

  // ===== V4：专业目录 + 当前专业 =====
  const loadDisciplines = useCallback(async (): Promise<void> => {
    try {
      const [c, snap] = await Promise.all([discList(), discGet()])
      setCatalog(c)
      setCurrentDiscipline(snap.current)
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadDisciplines()
  }, [loadDisciplines])

  /**
   * 切换专业：院校库 / 前沿方向 / 配色随专业走；课表与学习计划绝不参与。
   * 主进程写盘成功后会广播 uni:updated{reason:'discipline'}，主界面自动刷新。
   */
  const handleSwitchDiscipline = useCallback(
    async (code: string): Promise<void> => {
      if (!code || code === currentDiscipline?.code) return
      try {
        const r = await discSwitch(code)
        setCurrentDiscipline(r.current)
        // 手填配色按专业存放，切专业后必须重读，否则会把甲专业的手填色显示到乙专业
        setBrandOverrides(await uniGetBrandOverrides())
        await refreshUniLibrary()
        onSnackbar(`已切换到「${disciplineLabel(r.current)}」`, 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
        throw err
      }
    },
    [currentDiscipline, onSnackbar, refreshUniLibrary]
  )

  // ---------------------------------------------------------------- ui-prefs 写入

  /**
   * 局部更新 ui-prefs.json：先乐观更新本地态，再落盘，失败时回滚并提示。
   *
   * ★ N3：写入成功后必须 `widgetNotifyRefresh()` 通知挂件立即重拉。
   *   旧实现只写盘 + setState，挂件要等 src/widget.tsx 里 30 秒的兜底定时器
   *   才发现「模块勾选变了」—— 用户取消勾选「专注计时」后最长 30 秒才生效。
   *   规格 V4.1 阶段 3 要求的就是「数据变更时通知挂件立即重拉」。
   *
   *   ⚠️ 不会形成无限循环：挂件收到 widget:refresh 后只重拉数据（load()），
   *   而 load() 不写 ui-prefs、不调 saveUiPrefs —— 单向通知，闭环不存在。
   *
   * @param patch 待写入字段（Partial<UiPrefs>）
   */
  const saveUiPrefs = useCallback(
    async (patch: Partial<UiPrefs>): Promise<void> => {
      const previous = lastPrefsRef.current ?? uiPrefs
      if (previous) {
        const optimistic: UiPrefs = { ...previous, ...patch }
        setUiPrefs(optimistic)
        lastPrefsRef.current = optimistic
      }
      try {
        const saved = await uiSetPrefs(patch)
        setUiPrefs(saved)
        lastPrefsRef.current = saved
        // 立即把最新偏好回传主界面：外观质感（卡片不透明度 / 模糊）不必等关窗
        onUiPrefsSaved?.(saved)
        // 通知挂件立即重拉（挂件未创建时内部会走懒建/静默，不影响主流程）
        void widgetNotifyRefresh().catch(() => {
          // 挂件窗口不存在属于正常情况（懒建），不必打扰用户
        })
      } catch (err) {
        if (previous) {
          setUiPrefs(previous)
          lastPrefsRef.current = previous
        }
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, uiPrefs, onUiPrefsSaved]
  )

  // ===== P0-① 所在学校下拉项 =====
  // 选项来源 = 用户已选值 ∪ **四专业院校并集** ∪ 校级假日已知院校（见 lib/schoolOptions）。
  // ★ 校级假日按「学校名」匹配，与专业库成员资格无关：某校不在当前专业库里，
  //   只要种子为它提供了校级假日差异，就必须能选到它，否则该校校历差异对该专业用户永久失效。
  // ★ 用 allSchoolNames（uni:listAllNames，四专业并集）而非 universities（uni:list，仅当前专业）：
  //   需求要求选学校时能看到四专业所有学校；settings 里的院校库表格仍用 universities，互不影响。
  // ★ 兜底：并集还没拉到（首帧 / IPC 失败）时退回当前专业库，绝不让下拉空掉。
  //   用 useMemo 稳定引用：兜底分支每次渲染都新建数组会让下游 useMemo 依赖永不稳定。
  const currentDisciplineNames = useMemo(() => universities.map((u) => u?.name), [universities])
  const schoolNameSource = allSchoolNames.length > 0 ? allSchoolNames : currentDisciplineNames
  const schoolOptions = useMemo(
    () =>
      buildSchoolOptions(schoolNameSource, uiPrefs?.school, holiday?.schoolLayerSchool).map((n) => ({
        value: n,
        label: n
      })),
    [schoolNameSource, uiPrefs?.school, holiday?.schoolLayerSchool]
  )

  /** 切换所在学校：写 ui-prefs → 重读本地节假日预览（主界面在关闭设置页时会自动重读） */
  const handleSchoolChange = useCallback(
    async (value: string): Promise<void> => {
      await saveUiPrefs({ school: value })
      void loadHoliday()
    },
    [saveUiPrefs, loadHoliday]
  )

  // ---------------------------------------------------------------- 保留功能：手填配色

  /** 手填配色保存：IPC 返回最新全量 → 覆盖本地 state → 刷新院校列表并触发换肤 */
  const handleSetBrandOverride = useCallback(
    async (universityId: string, primary: string | null, secondary: string | null): Promise<void> => {
      try {
        const next = await uniSetBrandOverride(universityId, primary, secondary)
        setBrandOverrides(next)
        await refreshUniLibrary()
        onSnackbar('院校配色已保存', 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  /** 清除手填配色：回落官方色，并重新拉取院校列表触发换肤 */
  const handleClearBrandOverride = useCallback(
    async (universityId: string): Promise<void> => {
      try {
        const next = await uniClearBrandOverride(universityId)
        setBrandOverrides(next)
        await refreshUniLibrary()
        onSnackbar('已清除手填配色，回落到官方色', 'info')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  const handleToggleAutoLaunch = useCallback(
    async (next: boolean): Promise<void> => {
      try {
        const actual = await appSetAutoLaunch(next)
        setAutoLaunch(actual)
        onSnackbar(actual ? '已开启开机自启' : '已关闭开机自启', 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar]
  )

  // ---------------------------------------------------------------- 院校库操作

  const handlePin = useCallback(
    async (universityId: string, duration: PinDuration): Promise<void> => {
      try {
        await uniPin(universityId, duration)
        await refreshUniLibrary()
        onSnackbar('已设为当前院校', 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  const handleUnpin = useCallback(async (): Promise<void> => {
    try {
      await uniUnpin()
      await refreshUniLibrary()
      onSnackbar('已取消锁定，恢复每日轮换', 'info')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar, refreshUniLibrary])

  const handleUniImport = useCallback(async (): Promise<void> => {
    try {
      const r = await uniImportFile()
      if (r.canceled) return
      await refreshUniLibrary()
      onSnackbar(`已导入院校库（共 ${r.count} 所）`, 'success')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar, refreshUniLibrary])

  /**
   * V4.18 第 2 期：同步院校数据（联网核对软科三榜）。
   *
   * ★ 传 write=true：这是用户的**显式动作**，才允许在名单零变化时落盘；
   *   名单有变动时主进程按第 1 期守卫拒绝写入（blockedByDiff），原文件不动。
   * ★ V4.19 两步确认：`confirmed=false`（首次点击）= 只拿到 diff 清单，
   *   由子组件展示给用户核对；用户点「确认写入」后以 `confirmed=true` 再调一次，
   *   守卫才放行。守卫只认 confirmed —— 所以**必须先让用户看到 diff**。
   * ★ 同步可能耗时数秒：主进程侧有 120s 总超时兜底，invoke 不会无超时挂着；
   *   按钮自身也有「同步中…」置灰态防连点。
   * ★ 同步成功后主进程会 clearRefreshDue + 广播 uni:updated，这里再 refresh 一次
   *   让提示条与「上次更新」日期立即跟上（refreshUniLibrary 幂等，失败只弹错误）。
   *
   * @param confirmed 用户是否已在 UI 上核对过 diff 清单并显式确认。
   * @returns 本次同步结果（含 `details` 逐专业 diff 清单），
   *   供子组件决定是否展示「确认写入」面板。抛错时已弹 snackbar。
   */
  const handleRankingSync = useCallback(
    async (confirmed = false): Promise<RankingSyncResult> => {
      try {
        const r = await rankingSync(true, confirmed)
        await refreshUniLibrary()
        onSnackbar(r.message, r.ok ? 'success' : 'error')
        return r
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
        throw err
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  /**
   * V3.4：新增一所院校（写当前专业的用户库）。
   *
   * ★ 错误必须**继续抛给子组件**：表单里已就地展示主进程的中文报错（如 id 非法 / 形态不对），
   *   若这里吞掉改弹 snackbar，用户会同时看到红字和 toast，且红字一闪而过没读完。
   */
  const handleAddUniversity = useCallback(
    async (input: NewUniversityInput): Promise<University> => {
      const created = await uniAddUniversity(input)
      await refreshUniLibrary()
      onSnackbar(
        created.id === input.id || input.id === undefined
          ? `已添加 ${created.name}（id: ${created.id}）`
          : `已添加 ${created.name}，因 id 冲突自动改为 ${created.id}`,
        'success'
      )
      return created
    },
    [onSnackbar, refreshUniLibrary]
  )

  /**
   * V4.1：切换某所院校是否参与每日轮换池。
   *
   * ★ 错误只弹 snackbar、不往子组件抛 —— 与 handleAddUniversity 相反：
   *   这里是表格里的开关，没有就地展示错误的表单，红字无处可放。
   */
  const handleSetRotation = useCallback(
    async (universityId: string, inRotation: boolean): Promise<void> => {
      try {
        await uniSetRotation(universityId, inRotation)
        await refreshUniLibrary()
        onSnackbar(inRotation ? '已加入每日轮换池' : '已移出每日轮换池，仍可手动设为当前', 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  /**
   * V4.1：删除院校（仅用户自建 / 导入的可删）。
   *
   * ★ 只删院校条目，磁盘上的校徽与背景图文件保留 —— snackbar 必须说清，
   *   否则用户会以为图片也被清了而手动去删（而裁切工具此时已不再列出该院校）。
   */
  const handleRemoveUniversity = useCallback(
    async (universityId: string): Promise<void> => {
      try {
        await uniRemoveUniversity(universityId)
        await refreshUniLibrary()
        onSnackbar('院校已删除（已上传的校徽与背景图文件仍保留在磁盘）', 'info')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  const handleRemoveFavorite = async (quoteId: number): Promise<void> => {
    try {
      await favRemove(quoteId)
      await loadFavorites()
      onSnackbar('已取消收藏', 'info')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ---------------------------------------------------------------- 提醒设置（settings.json）

  /** 保存提醒类设置（即时生效：调度器每 tick 读 settings） */
  const saveReminderSettings = useCallback(
    async (patch: Partial<Settings>): Promise<void> => {
      try {
        await settingsSet(patch)
        onSnackbar('设置已保存（即时生效，无需重启）', 'success')
        await onRefresh()
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onRefresh, onSnackbar]
  )

  const handleAdvanceChange = async (value: number): Promise<void> => {
    setAdvance(value)
    await saveReminderSettings({ remindAdvanceMinutes: value })
  }

  const handleSoundEnabled = async (value: boolean): Promise<void> => {
    setSoundEnabled(value)
    await saveReminderSettings({ soundEnabled: value })
  }

  const handleSoundId = async (value: SoundId): Promise<void> => {
    setSoundId(value)
    await saveReminderSettings({ soundId: value })
  }

  const handleTrayEnabled = async (value: boolean): Promise<void> => {
    setTrayEnabled(value)
    await saveReminderSettings({ trayEnabled: value })
    if (value) {
      onSnackbar('托盘已开启（关闭窗口将最小化到托盘；重启应用后完全生效）', 'info')
    } else {
      onSnackbar('托盘已关闭（关闭窗口将直接退出应用；重启应用后完全生效）', 'info')
    }
  }

  /** 试听（渲染层直接播 wav） */
  const previewSound = (id: SoundId): void => {
    const a = new Audio(`./sounds/${id}.wav`)
    a.volume = 0.8
    void a.play().catch(() => onSnackbar('试听失败（音频文件缺失或被浏览器策略拦截）', 'error'))
  }

  // ---------------------------------------------------------------- 节次映射编辑（保留）

  const updatePeriod = (idx: number, field: 'start' | 'end' | 'p1' | 'p2', value: string): void => {
    setPeriodTimes((ps) =>
      ps.map((p, i) => {
        if (i !== idx) return p
        if (field === 'start') return { ...p, start: value }
        if (field === 'end') return { ...p, end: value }
        const num = Math.max(1, Math.min(30, Number(value) || 1))
        if (field === 'p1') return { ...p, periods: [num, Math.max(num, p.periods[1])] }
        return { ...p, periods: [p.periods[0], Math.max(p.periods[0], num)] }
      })
    )
  }

  const addPeriodRow = (): void => {
    const maxPeriod = periodTimes.reduce((m, p) => Math.max(m, p.periods[1]), 0)
    const next = maxPeriod + 1
    setPeriodTimes((ps) => [...ps, { periods: [next, next + 1], start: '21:00', end: '22:50' }])
  }

  const removePeriodRow = (idx: number): void => {
    setPeriodTimes((ps) => ps.filter((_, i) => i !== idx))
  }

  const validatePeriods = (): boolean => {
    if (periodTimes.length === 0) {
      setPeriodError('至少保留一行节次映射')
      return false
    }
    for (const p of periodTimes) {
      if (!isValidHM(p.start) || !isValidHM(p.end)) {
        setPeriodError('存在非法时间（须为 HH:mm）')
        return false
      }
      if (p.periods[1] < p.periods[0]) {
        setPeriodError('节次区间结束不能小于起始')
        return false
      }
    }
    // 区间重叠检查
    const sorted = [...periodTimes].sort((a, b) => a.periods[0] - b.periods[0])
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].periods[0] <= sorted[i - 1].periods[1]) {
        setPeriodError('节次区间存在重叠，请检查')
        return false
      }
    }
    setPeriodError('')
    return true
  }

  const savePeriodTimes = async (): Promise<void> => {
    if (!validatePeriods()) return
    try {
      await settingsSet({ periodTimes })
      onSnackbar('节次映射已保存（课表导入与节次型解析将使用新映射）', 'success')
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  const handleOpenFolder = async (): Promise<void> => {
    try {
      await appOpenUserDataFolder()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ---------------------------------------------------------------- V2 外观（自定义背景图）

  /**
   * 上传本地图片（仅背景图）：复制进 userData/theme/ → 把绝对路径写入 ui-prefs.customBgPath。
   * 存储桶统一到 ui-prefs.json（与界面回显 / 「恢复默认」同源），不再写 settings.json 的 theme。
   */
  const handleImportImage = async (): Promise<void> => {
    try {
      const r = await appImportImage('bg')
      if (r.canceled) return
      if (r.error || !r.savedPath) {
        onSnackbar(r.error ?? '图片导入失败', 'error')
        return
      }
      await saveUiPrefs({ customBgPath: r.savedPath })
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ---------------------------------------------------------------- 外观页：配色方案

  // 预览的是「跟随今日院校」，不能被当前选中的固定色覆盖。
  const schoolPreview = useMemo(() => {
    const brand = resolveBrand(todayUniversity?.brand ?? null)
    const dark = resolvedTheme === 'dark' ? deriveDarkPalette(brand) : null
    return {
      '--brand': dark?.accent ?? brand.primary,
      '--brand-2': dark?.accent2 ?? brand.secondary,
      '--brand-deep': dark?.deep ?? brand.deep,
      '--brand-tint': dark?.tint ?? brand.tint,
      '--brand-on-tint': dark?.onTint ?? brand.deep,
      '--dm-deep': dark?.deep,
      '--dm-titlebar': dark?.titlebar,
      '--dm-surface': dark?.surface
    } as React.CSSProperties
  }, [resolvedTheme, todayUniversity])

  const todayName = todayUniversity?.name ?? '—'
  const todayMotto = todayUniversity?.motto || todayUniversity?.schoolCulture || ''
  const todayEnName = todayUniversity?.enName ?? ''

  /** 切换配色模式 */
  const handlePickColorMode = async (mode: ColorMode): Promise<void> => {
    // 切到 fixed 且尚无选中色卡时，默认选中第一张内置卡（默认蓝），保证注入值非空
    const patch: Partial<UiPrefs> = { colorMode: mode }
    if (mode === 'fixed' && !uiPrefs?.fixedColor && colorCards.length > 0) {
      patch.fixedColor = colorCards[0]
    }
    await saveUiPrefs(patch)
  }

  /** 选中某张固定色卡 */
  const handlePickColorCard = async (card: UiColorCard): Promise<void> => {
    await saveUiPrefs({ colorMode: 'fixed', fixedColor: card })
  }

  /** 「＋ 添加当前院校标准色」：把今日院校派生色落成一张新色卡并选中 */
  const handleAddCurrentColor = async (): Promise<void> => {
    if (!todayUniversity) {
      onSnackbar('今日院校尚未就绪', 'info')
      return
    }
    const rb = resolveBrand(todayUniversity.brand)
    const card: UiColorCard = {
      hex: rb.primary,
      deep: rb.deep,
      c2: rb.secondary,
      tint: rb.tint,
      name: `${todayUniversity.name}（当前）`,
      src: '已加入固定色'
    }
    setColorCards((prev) => (prev.some((c) => c.hex === card.hex) ? prev : [...prev, card]))
    await saveUiPrefs({ colorMode: 'fixed', fixedColor: card })
  }

  /** 清空自定义背景图（恢复默认：沿用今日院校校园图） */
  const handleResetBgImage = async (): Promise<void> => {
    await saveUiPrefs({ customBgPath: null })
  }

  // ---------------------------------------------------------------- 外观页：院校图片裁切工具

  /** 查询裁切工具当前解析到的目录（只读，用于回显「当前指向」） */
  const loadCropperPath = useCallback(async (): Promise<void> => {
    try {
      setCropperPath(await cropperGetPath())
    } catch (err) {
      // 只读查询失败不该打扰用户：静默降级为"未找到"，用户点按钮时才会看到明确报错
      setCropperPath({ path: null, source: 'none', exists: false, reason: 'ipc-error' })
    }
  }, [])

  useEffect(() => {
    void loadCropperPath()
  }, [loadCropperPath])

  /** 启动裁切工具。重复点击不会开第二个窗口 —— 由 cropper 侧单实例锁把已有窗口带到前台。 */
  const handleLaunchCropper = async (): Promise<void> => {
    if (cropperBusy) return
    setCropperBusy(true)
    try {
      const r = await cropperLaunch()
      if (!r.ok) {
        onSnackbar(r.error ?? '启动失败', 'error')
        return
      }
      setCropperPath({ path: r.path, source: r.source, exists: true })
      onSnackbar(r.notice ?? '已启动院校图片裁切工具；若没有弹出来，请查看任务栏是否已有窗口被激活', 'success')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    } finally {
      setCropperBusy(false)
    }
  }

  /** 手动指定裁切工具目录：选中的路径由主进程写入 ui-prefs.cropperPath 长期记住 */
  const handlePickCropperPath = async (): Promise<void> => {
    if (cropperBusy) return
    setCropperBusy(true)
    try {
      const info = await cropperPickPath()
      setCropperPath(info)
      if (info.path && info.exists) {
        await loadUiPrefs()
        onSnackbar('已记住该目录，以后直接点「启动」即可', 'success')
      }
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    } finally {
      setCropperBusy(false)
    }
  }

  // ---------------------------------------------------------------- 院校库页：筛选

  /** 按学科评估分档计数（仅 A+ / A / A- / B+，与 chips 口径一致） */
  const levelCounts = useMemo(() => {
    const acc: Record<string, number> = { 'A+': 0, 'A': 0, 'A-': 0, 'B+': 0 }
    for (const u of universities) {
      if (u.fieldStatus?.disciplineLevel?.state === 'unchecked') continue
      const key = u.disciplineLevel ?? ''
      if (key in acc) acc[key] += 1
    }
    return acc
  }, [universities])

  /** 筛选 chips 定义（5 条，顺序固定：全部 + 学科评估档位 A+ / A / A- / B+） */
  const filterChips = useMemo(
    () => [
      { key: 'all', label: '全部', count: universities.length },
      { key: 'level:A+', label: 'A+', count: levelCounts['A+'] ?? 0 },
      { key: 'level:A', label: 'A', count: levelCounts['A'] ?? 0 },
      { key: 'level:A-', label: 'A-', count: levelCounts['A-'] ?? 0 },
      { key: 'level:B+', label: 'B+', count: levelCounts['B+'] ?? 0 }
    ],
    [levelCounts, universities.length]
  )

  /** 当前筛选条件下的院校列表（表二数据源） */
  const visibleUniversities = useMemo(() => {
    const kw = libQuery.trim().toLowerCase()
    const matched = universities.filter((u) => {
      let okFilter = true
      if (libFilter !== 'all') {
        const [field, value] = libFilter.split(':')
        if (field === 'level') okFilter = levelText(u.disciplineLevel, u.fieldStatus?.disciplineLevel?.state) === value
      }
      const okKw =
        kw === '' ||
        u.name.toLowerCase().includes(kw) ||
        u.enName.toLowerCase().includes(kw) ||
        u.id.toLowerCase().includes(kw) ||
        universityAbbr(u.id).toLowerCase().includes(kw)
      return okFilter && okKw
    })
    /**
     * 「每日轮换池」置顶（用户需求：进入轮换的放在前面）。
     *
     * ★ 纯显示层排序，**不重排任何数据文件** —— 因此轮换池成员集合、数组顺序、
     *   `pickForDate` 的每日取校、pin、dayPick 全部不受影响。
     *
     * 两条实现约束（改这里之前先读，改错会让整张表乱序）：
     *   1. 比较式只能是 `Number(b) - Number(a)`。写反成 `Number(a) - Number(b)` 时，
     *      布尔相减得 `NaN`，`Array.prototype.sort` 对 NaN 返回 NaN，
     *      结果是**顺序完全不变**（看起来像"没生效"，但也不会打乱）。
     *   2. **不能**用 `||` 兜底（`false || x` 会吃掉合法的 0，而这里正是要比较 0/1）。
     *
     * 组内保持原相对顺序：V8 的 `Array.prototype.sort` 稳定，ES2019 起为规范要求。
     * ⚠️ 刻意**不**引入 `localeCompare` —— 全库原本没有中文拼音排序，
     * 一旦引入会让整个列表的既有顺序全变，超出本次需求范围。
     */
    return matched
      .slice()
      .sort((a, b) => Number(b.inRotation === true) - Number(a.inRotation === true))
  }, [libFilter, libQuery, universities])

  // ---------------------------------------------------------------- V4 专业派生

  const disciplineReady = isDisciplineDataReady(currentDiscipline)

  /** GRAS 缺项提示（仅 0839 / 0816 命中）；无需提示时为 null → 不渲染「排名口径」行 */
  const disciplineGrasNotice = useMemo(
    () => grasNotice(currentDiscipline, catalog),
    [currentDiscipline, catalog]
  )

  // ---------------------------------------------------------------- V4 节假日派生

  /** 学期起止（与课表同一锚点） */
  const termBounds = useMemo(
    () => termWeekBounds(termSettings?.startDate ?? DEFAULT_TERM_START, termSettings?.weeks ?? DEFAULT_TERM_WEEKS),
    [termSettings]
  )

  /** 学期跨度内的全部非普通日（放假 / 调休上课），按日期升序 */
  const holidayRows = useMemo(() => {
    if (!holiday) return [] as HolidayDay[]
    return Object.values(holiday.days)
      .filter((d) => d.date >= termBounds.start && d.date <= termBounds.end)
      .sort((a, b) => a.date.localeCompare(b.date))
  }, [holiday, termBounds])

  // ---------------------------------------------------------------- 渲染

  if (!settings) {
    return (
      <Box sx={{ p: 4 }}>
        <Typography color="text.secondary">设置加载中…</Typography>
      </Box>
    )
  }

  /**
   * 左侧导航项定义（7 个 pane，Apple 风格分组）。
   * ★ 图标用 MUI SVG 图标而非 emoji：emoji 是多色位图，在各主题下与文字不等重、
   *   且无法跟随强调色（icons.md / sf-symbols.md：图标应与相邻文字同色同重）。
   */
  const navItems: {
    key: SettingsTab
    icon: React.ReactNode
    label: string
    count?: number
    group: 'customize' | 'content' | 'system'
  }[] = [
    { key: 'general', icon: <TuneIcon fontSize="small" />, label: '通用', group: 'customize' },
    { key: 'appearance', icon: <PaletteIcon fontSize="small" />, label: '外观', group: 'customize' },
    { key: 'university', icon: <SchoolIcon fontSize="small" />, label: '院校库', count: universities.length, group: 'content' },
    { key: 'calendar', icon: <CalendarMonthIcon fontSize="small" />, label: '学期与校历', group: 'content' },
    { key: 'widget', icon: <WidgetsIcon fontSize="small" />, label: '桌面挂件', group: 'system' },
    { key: 'data', icon: <StorageIcon fontSize="small" />, label: '数据', group: 'system' },
    { key: 'about', icon: <InfoOutlinedIcon fontSize="small" />, label: '关于', group: 'system' }
  ]

  const navigate = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    const targets: Record<string, number> = {
      Home: 0, End: buttons.length - 1,
      ArrowUp: index - 1, ArrowLeft: index - 1,
      ArrowDown: index + 1, ArrowRight: index + 1
    }
    if (!Object.hasOwn(targets, event.key)) return
    event.preventDefault()
    const target = buttons[(targets[event.key] + buttons.length) % buttons.length]
    target.focus()
    if (target.getAttribute('role') === 'radio') target.click()
  }

  /** 按 group 渲染导航，分组标题简短（sidebars.md：两级以内、标题简洁） */
  const navGroups: { key: 'customize' | 'content' | 'system'; label: string }[] = [
    { key: 'customize', label: '个性化' },
    { key: 'content', label: '内容' },
    { key: 'system', label: '系统' }
  ]

  return (
    <div className="v3-settings">
      <div className="set-body">
        {/* ===================== 左侧导航 ===================== */}
        <nav className="set-nav" data-pane-nav aria-label="设置分区" onFocus={finishNavigation} onKeyDown={navigate}>
          {(navReady ? navGroups : navGroups.slice(0, 1)).map((g) => (
            <React.Fragment key={g.key}>
              <div className="grp">{g.label}</div>
              {navItems
                .filter((item) => item.group === g.key)
                .map((item) => (
                  // 原生 button：读屏按「按钮/导航项」播报，Tab 顺序即 DOM 顺序，
                  // 不再需要手工 Enter/Space 键处理（浏览器自带），也不用显式焦点序号模拟。
                  <button
                    key={item.key}
                    type="button"
                    className={`nav-item${tab === item.key ? ' active' : ''}`}
                    aria-current={tab === item.key ? 'page' : undefined}
                    data-tab={item.key}
                    onClick={() => selectTab(item.key)}
                  >
                    <span className="ic">{item.icon}</span>
                    {item.label}
                    {item.count !== undefined && <span className="cnt">{item.count}</span>}
                  </button>
                ))}
            </React.Fragment>
          ))}

          {navReady && <div className="nav-foot">
            {APP_VERSION_LABEL}
            <br />
             离线可用 · 数据存于本机
          </div>}
        </nav>

        {/* ===================== 右侧内容 ===================== */}
        <div ref={paneRef} className="content" data-pane-content data-active={tab}>
          {/* 统一分区标题：随 pane 变化；原来的三个 .page-hd 由 CSS 隐藏，避免三处标题并存 */}
          <div className="page-hd" data-pane-header>
            <h2 key={tab} aria-live="polite">{PANE_META[tab]}</h2>
          </div>

          {/* ========================= 外观 ========================= */}
          <div className={`page${tab === 'appearance' ? ' active' : ''}`} id="page-skin" data-pane="appearance">
            {visited.has('appearance') && <>
            {/* ---------- 显示模式（浅色 / 深色 / 跟随系统） ---------- */}
            <div className="sec" id="sec-theme-mode">
              <div className="sec-t">
                <span>显示模式</span>
              </div>
              <div className="theme-mode-row" role="radiogroup" aria-label="显示模式" onKeyDown={navigate}>
                {([
                  { value: 'light' as const, label: '浅色', hint: '明亮清爽' },
                  { value: 'dark' as const, label: '深色', hint: '夜间护眼' },
                  { value: 'system' as const, label: '跟随系统', hint: '随电脑切换' }
                ]).map((item) => {
                  const selected = (uiPrefs?.themeMode ?? 'light') === item.value
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className={`theme-choice${selected ? ' sel' : ''}`}
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      data-theme-choice={item.value}
                      onClick={() => void saveUiPrefs({ themeMode: item.value })}
                    >
                      <span className={`theme-preview tp-${item.value}`} aria-hidden="true">
                        <i className="tp-card">
                          <b />
                          <em />
                        </i>
                        <i className="tp-dot" />
                      </span>
                      <span className="theme-choice-label">{item.label}</span>
                      <span className="theme-choice-hint">{item.hint}</span>
                    </button>
                  )
                })}
              </div>
              <div className="sec-hint">主界面与桌面挂件同步切换；配色仍跟随所选的院校主题色。</div>
            </div>

            {/* ---------- 主题配色 ---------- */}
            {groups.appearance >= 2 && (
            <div className="sec">
              <div className="sec-t">
                <span>主题配色</span>
              </div>

              {/* 跟随今日院校 */}
              <div
                className={`opt${uiPrefs?.colorMode !== 'fixed' ? ' sel' : ''}`}
                id="opt-follow"
              >
                <input
                  className="palette-mode"
                  type="radio"
                  name="palette-mode"
                  aria-label="跟随今日院校标准色"
                  checked={uiPrefs?.colorMode !== 'fixed'}
                  onChange={() => void handlePickColorMode('follow')}
                />
                <span className="radio" />
                <div className="body">
                  <div className="tt">
                    跟随今日院校标准色
                  </div>
                  {/* 局部预览：内联 --brand* 只作用于本 demo 块（全局注入归 T04） */}
                  <div className="skin-demo" style={schoolPreview}>
                    <div className="l">
                      <div className="n">{todayName}</div>
                      <div className="m">{todayMotto}</div>
                      <div className="en">{todayEnName}</div>
                    </div>
                    <div className="r">
                      {groups.appearance >= 3 && <>
                      <div className="row">
                        <span className="chip">学科评估 {levelText(todayUniversity?.disciplineLevel ?? null, todayUniversity?.fieldStatus?.disciplineLevel?.state)}</span>
                        {todayUniversity?.ruanke && !todayUniversity.ruanke.notRanked && todayUniversity.ruanke.rank != null && (
                          <span className="chip">
                            软科第 {todayUniversity.ruanke.rank} · {todayUniversity.ruanke.percentile ?? '—'}
                          </span>
                        )}
                        {todayUniversity?.qsRank != null && <span className="chip">QS #{todayUniversity.qsRank}</span>}
                      </div>
                      <div className="row" style={{ color: 'var(--ink-2)' }}>
                        倒计日数字：
                        <b style={{ color: 'var(--brand)' }}>90 天</b>
                        <span style={{ color: 'var(--brand-2)' }}>链接色 ↗</span>
                      </div>
                      </>}
                    </div>
                  </div>
                </div>
              </div>

              {/* 固定色 */}
              {groups.appearance >= 4 && (
              <div
                className={`opt${uiPrefs?.colorMode === 'fixed' ? ' sel' : ''}`}
                id="opt-fixed"
              >
                <input
                  className="palette-mode"
                  type="radio"
                  name="palette-mode"
                  aria-label="固定色"
                  checked={uiPrefs?.colorMode === 'fixed'}
                  onChange={() => void handlePickColorMode('fixed')}
                />
                <span className="radio" />
                <div className="body">
                  <div className="tt">固定色（可读性保底）</div>
                  <div className="swatches">
                    {(groups.appearance >= 5 ? colorCards : colorCards.slice(0, 1)).map((card) => {
                      // ★ 选中判定提到 map 回调内：原先内联在模板字符串里，
                      //   下方的 style / aria-pressed 都要复用它，抽出来避免三处各判一次。
                      const isSel =
                        uiPrefs?.colorMode === 'fixed' && uiPrefs?.fixedColor?.hex === card.hex
                      return (
                      <button
                        type="button"
                        key={`${card.hex}-${card.name}`}
                        className={`sw-card${isSel ? ' sel' : ''}`}
                        aria-pressed={isSel}
                        data-hex={card.hex}
                        // ★ 选中态外圈注入 --sw-sel = 该色卡自身主色。
                        //   原实现 .sw-card.sel 的 box-shadow 固定 var(--brand-tint)，
                        //   而 fixed 模式下 --brand 要等保存成功后才切换 ——
                        //   选中瞬间会出现「选中清华紫 / 外圈是默认蓝」的错配。
                        //   在 JSX 侧用 color-mix 派生，不新增全局令牌：
                        //   这三张色卡是**数据**（用户可选方案），不是主题令牌，
                        //   若把它们收进 :root 反而会与「手填任意 hex」的能力冲突。
                        style={
                          isSel ? ({ '--sw-sel': card.hex } as React.CSSProperties) : undefined
                        }
                        onClick={() => void handlePickColorCard(card)}
                      >
                        <span className="bar">
                          <i style={{ background: card.hex }} />
                          <i style={{ background: card.c2 }} />
                        </span>
                        <span className="nm">{card.name}</span>
                        <span className="hex">{card.hex}</span>
                      </button>
                      )
                    })}
                    {groups.appearance >= 5 && <button className="btn-add" type="button" onClick={() => void handleAddCurrentColor()}>
                      ＋ 添加当前院校标准色
                    </button>}
                  </div>
                </div>
              </div>
              )}
            </div>
            )}
            {/* ---------- 卡片与背景 ---------- */}
            {groups.appearance >= 6 && (
            <div className="sec">
              <div className="sec-t">
                <span>卡片与背景</span>
              </div>
              <div className="sec-hint">仅作用于主界面卡片</div>
              <div className="panel">
                {/* ---------- 无障碍：减少透明效果 ----------
                    审查 P1-2：Windows/Electron 上 prefers-reduced-transparency 不可靠，
                    必须给出应用内出口。开启后由 apple.css 的 html[data-reduce-transparency]
                    把卡片/工具条/弹窗改为实底，并关闭模糊；此时下方两个「透明类」滑块
                    被显式禁用并注明原因 —— 它们是同一组效果的调节器，不能一边关掉效果
                    一边让滑块看起来还能用。 */}
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">减少透明效果</span>
                  </span>
                  <span className="ctl">
                    <Switch
                      size="small"
                      checked={uiPrefs?.reduceTransparency ?? false}
                      // MUI 9 移除了 inputProps，改 slotProps.input（同本文件其它 Switch 的迁移口径）
                      slotProps={{ input: { 'aria-label': '减少透明效果' } }}
                      onChange={(e) => void saveUiPrefs({ reduceTransparency: e.target.checked })}
                    />
                  </span>
                </div>
                <div className="hr" />
                {/* ★ 系统级降级的显式告知。
                    这一条是本次修复的核心：Windows 关掉「透明效果」后
                    prefers-reduced-transparency 变为 reduce，卡片被无障碍规则钉成实底，
                    两个滑块静默空转。原先界面只在应用内开关旁写过一句「系统开启时也会实底」，
                    用户既不知道当前是否命中，也不知道该去哪里改。 */}
                {osReduce && uiPrefs?.reduceTransparency !== true && (
                  <div className="set-note" data-tone="warn" role="status">
                    <b>系统「透明效果」当前已关闭</b>
                    <span>
                      卡片以不透明实底显示，下方两个滑块暂不生效。可在 Windows「设置 › 个性化 › 颜色」开启「透明效果」。
                    </span>
                  </div>
                )}
                {osForcedColors && (
                  <div className="set-note" data-tone="warn" role="status">
                    <b>系统高对比度模式已开启</b>
                    <span>卡片会改用系统画布色并关闭模糊，此时两个透明度相关滑块不生效。</span>
                  </div>
                )}
                {/* ★ 加载期（uiPrefs 为 null）不得把滑块伪装成 meta.min：
                    真实默认是 92/ 10 / 78 / 92，而 meta.min 是 60 / 0 / 40 / 50。
                    原实现在 IPC 返回前就显示 min 值，用户若此时触碰滑块，
                    onChange 会直接把错误值落盘 —— 且界面上看不出任何异常。
                    未就绪时禁用并显示「--」，加载完成后自动恢复。 */}
                {!uiPrefs && (
                  <div className="tip" style={{ marginBottom: 8 }}>
                    正在读取外观设置…
                  </div>
                )}
                {SLIDER_META.map((meta) => {
                  const value = uiPrefs ? uiPrefs[meta.key] : (undefined as unknown as number)
                  // 透明类滑块在「减少透明效果」（应用内开关 / 系统偏好 / 高对比）开启时
                  // 没有可见作用：禁用而不是留一个空转控件
                  const blockedByReduce = meta.transparency === true && reduceActive
                  const blockedByApp = meta.transparency === true && uiPrefs?.reduceTransparency === true
                  return (
                    <div className="slider-row" key={meta.key}>
                      <span className="lb">{meta.label}</span>
                      <input
                        type="range"
                        min={meta.min}
                        max={meta.max}
                        step={meta.step}
                        value={value ?? meta.min}
                        disabled={!uiPrefs || blockedByReduce}
                        aria-label={meta.label}
                        // 读屏播报裸数字不够，补「百分号 / 像素」单位
                        aria-valuetext={
                          value == null
                            ? '读取中'
                            : blockedByReduce
                              ? `${value}${meta.unit}，当前由${blockedByApp ? '「减少透明效果」' : '系统透明设置'}关闭`
                              : meta.unit === '%'
                                ? `${value}%`
                                : `${value} 像素`
                        }
                        onChange={(e) => void saveUiPrefs({ [meta.key]: Number(e.target.value) } as Partial<UiPrefs>)}
                      />
                      <span className="vl">
                        {uiPrefs ? formatSliderValue(value ?? meta.min, meta.unit) : '--'}
                        {blockedByReduce && (
                          <span className="vl-off"> {blockedByApp ? '已关闭' : '受限'}</span>
                        )}
                      </span>
                    </div>
                  )
                })}
              </div>

              {/* ★ 实时材质预览：与主界面卡片读**同一组**变量（--glass-bg / --glass-blur），
                  不是另写一套演示样式。作用有二：
                    ① 无背景图时（卡片背后是纯色，模糊本就没有可观察内容）也能看出材质差异；
                    ② 系统降级生效时，这里同样变成实底 —— 预览与主界面永远说同一句话。 */}
              {groups.appearance >= 7 && <>
              <div className="mat-preview" data-state={reduceActive ? 'solid' : 'glass'}>
                <div className="mat-preview-scene" aria-hidden="true">
                  <span className="p1" />
                  <span className="p2" />
                  <span className="p3" />
                </div>
                <div className="mat-preview-card">
                  <b>今日日程</b>
                  <span className="ln">08:00–09:50　工科数学分析（A）Ⅰ</span>
                  <span className="ln dim">DQ210 · 第01-16周</span>
                </div>
              </div>
              <div className="mat-preview-cap">
                材质预览{reduceActive ? ' · 当前为实底' : ''}
              </div>
              </>}
            </div>

            )}
            {/* ---------- 背景图 ---------- */}
            {groups.appearance >= 8 && (
            <div className="sec">
              <div className="sec-t">
                <span>背景图</span>
              </div>
              <div className="panel">
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">使用今日院校校园图作为背景图</span>
                  </span>
                  <span className="ctl">
                    <Switch
                      size="small"
                      checked={uiPrefs?.bgImageEnabled ?? true}
                      onChange={(e) => void saveUiPrefs({ bgImageEnabled: e.target.checked })}
                    />
                  </span>
                </div>
                <div className="hr" />
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">自定义背景图</span>
                    <span className="d">
                      {uiPrefs?.customBgPath ? '已设置' : '未设置，使用当前院校校园图'}
                    </span>
                  </span>
                  <span className="ctl">
                    <button type="button" className="background-action" onClick={() => void handleImportImage()}>
                      上传本地图片…
                    </button>
                    <button type="button"
                      className="background-action plain"
                      disabled={!uiPrefs?.customBgPath}
                      onClick={() => void handleResetBgImage()}
                    >
                      恢复默认
                    </button>
                  </span>
                </div>
                <div className="hr" />
                {/* ---------- 同校多背景：自动轮播 ---------- */}
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">自动轮播背景</span>
                  </span>
                  <span className="ctl">
                    <Switch
                      size="small"
                      checked={uiPrefs?.bgAutoCarousel ?? false}
                      onChange={(e) => void saveUiPrefs({ bgAutoCarousel: e.target.checked })}
                    />
                  </span>
                </div>
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">轮播间隔</span>
                  </span>
                  <span className="ctl">
                    {CAROUSEL_INTERVAL_OPTIONS.map((opt) => (
                      <button type="button"
                        key={opt.value}
                        className="background-action"
                        aria-pressed={(uiPrefs?.bgCarouselSeconds ?? 60) === opt.value}
                        disabled={!(uiPrefs?.bgAutoCarousel ?? false)}
                        onClick={() => void saveUiPrefs({ bgCarouselSeconds: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </span>
                </div>
                <div className="hr" />
                {/* ---------- V3.4：院校图片裁切工具（校徽/背景图的来源） ---------- */}
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">院校图片裁切工具</span>
                    {cropperPath && !cropperPath.path ? (
                      <span className="d">未找到，请点击「指定目录…」</span>
                    ) : null}
                  </span>
                  <span className="ctl">
                    <button type="button"
                      className="background-action"
                      disabled={cropperBusy}
                      onClick={() => void handleLaunchCropper()}
                    >
                      <PlayArrowIcon fontSize="small" />启动裁切工具
                    </button>
                    <button type="button"
                      className="background-action plain"
                      disabled={cropperBusy}
                      onClick={() => void handlePickCropperPath()}
                    >
                      指定目录…
                    </button>
                  </span>
                </div>
              </div>
            </div>
            )}
            </>}
          </div>

          {/* ========================= 院校库 ========================= */}
          <div className={`page${tab === 'university' ? ' active' : ''}`} id="page-lib" data-pane="university">
            {visited.has('university') && <>
            {/* ---------- 当前专业（V4：切专业 → 院校库 / 前沿方向 / 配色一起换，课表与计划不受影响） ---------- */}
            <div className="sec" id="sec-discipline">
              <div className="sec-t">
                <span>{catalog ? catalog.uiCopy.switchTitle : '切换专业'}</span>
              </div>
              <div className="panel">
                {/* 当前专业（下拉：四个 enabled 专业，不用分段控件 —— 中文专业名过长会换行挤压） */}
                <div className="set-row">
                  <span className="lb">
                    <span className="t">当前专业</span>
                  </span>
                  <span className="ctl">
                    <DisciplinePicker
                      catalog={catalog}
                      value={currentDiscipline?.code ?? ''}
                      disabled={!catalog || catalog.disciplines.length === 0}
                      onSelect={handleSwitchDiscipline}
                    />
                  </span>
                </div>

                {/* 数据口径：默认折叠，只留一行摘要。
                    原先「收录口径」是 15 行 11px 密集正文，直接摆在「当前专业」下拉旁边，
                    把页面上唯一可操作的那一项压成了配角。依据仍逐字保留在折叠区内，不删。
                    摘要行右端另挂「专业库 <版本>」尾标（.fv）：本页下方还有院校库自己的
                    「数据版本 / 榜单定稿 / 本机上次同步」取证行，两者是**两份不同的文件**
                    （libraryVersion 是当前专业的院校名单快照），故尾标必须带「专业库」前缀，
                    且只出现在行尾、不与描述句混读——否则又回到「哪个版本是哪个」的混淆。 */}
                {currentDiscipline?.pilot && (
                  <div className="discipline-pending">
                    <span className="d">{currentDiscipline.note}</span>
                  </div>
                )}
                {disciplineReady ? (
                  <details className="set-fold" data-fold="data-policy">
                    <summary>
                      <span className="ft">数据口径</span>
                      {/* 尾标：行尾单列，靠「专业库」前缀与下方院校库数据版本区分 */}
                      <span className="fv" title="专业库快照版本（与页面下方「院校库数据版本」是两份不同的文件）">
                        专业库 {libraryVersion ?? UNI_DATA_VERSION_FALLBACK}
                      </span>
                    </summary>
                    <div className="set-fold-body">
                      <div className="set-row">
                        <span className="lb">
                          <span className="t">收录口径</span>
                          <span className="d">{currentDiscipline?.pilot ? currentDiscipline.note : selectionText(catalog)}</span>
                          <span className="d">{policyStatement(catalog)}</span>
                        </span>
                      </div>

                      {/* 排名口径：仅在该学科缺 GRAS 时渲染（0839 / 0816 命中） */}
                      {disciplineGrasNotice ? (
                        <div className="set-row">
                          <span className="lb">
                            <span className="t">排名口径</span>
                            <span className="d">{disciplineGrasNotice}</span>
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </details>
                ) : (
                  <div className="discipline-pending" data-testid="discipline-pending">
                    <span className="t">资料待补充</span>
                    <span className="d">
                      该专业已依据《研究生教育学科专业目录（2022 年）》收录。院校库、排名与前沿资料尚在补充中；未匹配时展示空态，不以推算数据填充。
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* 当前院校 / 锁定状态条 */}
            <div className="pin-bar" id="pin-bar">
              <span className="pb-label">当前院校</span>
              <span className="pb-name" id="pb-name">
                {pinnedId ? (universities.find((u) => u.id === pinnedId)?.name ?? todayName) : todayName}
              </span>
              <span className="pb-mode" id="pb-mode">
                {pinnedId
                  ? pinExpiresOn
                    ? `锁定至 ${pinExpiresOn}`
                    : '永久锁定'
                  : '每日轮换中'}
              </span>
              <span className="pb-sp" />
              <span className="pb-dur" id="pb-dur">
                {PIN_DURATION_CHIPS.map((chip) => (
                  <span
                    key={chip.value}
                    className={`dchip${pinDuration === chip.value ? ' on' : ''}`}
                    data-d={chip.value}
                    role="button"
                    tabIndex={0}
                    onClick={() => setPinDuration(chip.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setPinDuration(chip.value)
                      }
                    }}
                  >
                    {chip.label}
                  </span>
                ))}
              </span>
              {pinnedId ? (
                <Button size="small" variant="outlined" id="btn-unpin" onClick={() => void handleUnpin()}>
                  恢复每日轮换
                </Button>
              ) : null}
            </div>

            {/* 搜索 + 筛选 */}
            <div className="lib-bar">
              <label className="search">
                🔍
                <NativeTextInput
                  value={libQuery}
                  placeholder="搜索校名…"
                  ariaLabel="搜索校名"
                  onChange={setLibQuery}
                />
              </label>
              {filterChips.map((chip) => (
                <span
                  key={chip.key}
                  className={`fchip${libFilter === chip.key ? ' on' : ''}`}
                  data-f={chip.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => setLibFilter(chip.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setLibFilter(chip.key)
                    }
                  }}
                >
                  {chip.label}
                  <span className="n">{chip.count}</span>
                </span>
              ))}
            </div>

            {/* 院校库表格（唯一表格：MUI Table，受上方搜索 + 筛选 chips 驱动） */}
            <div className="set-embed">
              <UniversityLibrarySettings
                universities={visibleUniversities}
                ruankeSource={ruankeSource ?? 'bcsr'}
                pinnedId={pinnedId}
                pinExpiresOn={pinExpiresOn}
                qsRefreshDue={qsRefreshDue}
                lastLibraryUpdatedAt={lastLibraryUpdatedAt}
                libraryDataVersion={libraryDataVersion}
                libraryDataUpdatedAt={libraryDataUpdatedAt}
                libraryLastSyncedAt={libraryLastSyncedAt}
                onSyncRankings={handleRankingSync}
                brandOverrides={brandOverrides}
                onPin={handlePin}
                onUnpin={handleUnpin}
                onImport={handleUniImport}
                onAddUniversity={handleAddUniversity}
                onSetRotation={handleSetRotation}
                onRemoveUniversity={handleRemoveUniversity}
                onSetBrandOverride={handleSetBrandOverride}
                onClearBrandOverride={handleClearBrandOverride}
              />
            </div>

            {/* 空库降级提示：该专业尚无院校数据（不是错误，不弹 snackbar） */}
            {universities.length === 0 ? (
              <div className="tip">
                本专业院校数据待录入
              </div>
            ) : null}

            {/* 表脚：数据版本 + 当前显示数（重复的「导入院校数据文件…」入口已删除，导入统一收敛到「常规」页） */}
            <div className="lib-foot">
              <span>
                数据版本 {libraryVersion ?? UNI_DATA_VERSION_FALLBACK} · 共 <b>{universities.length}</b> 所（当前显示{' '}
                <b>{visibleUniversities.length}</b> 所）
              </span>
            </div>
            </>}
          </div>

          {/* ========================= 常规 ========================= */}
          <div className={`page${GEN_PANES.includes(tab) ? ' active' : ''}`} id="page-gen" data-pane="gen">
            {/* ---------- 启动与常驻 ---------- */}
            {groups.general >= 1 && (
            <div className="sec" data-pane="general">
              <div className="sec-t">
                <span>启动与常驻</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">开机自动启动</span>
                  </span>
                  <span className="ctl">
                    <Switch size="small" checked={autoLaunch} onChange={(e) => void handleToggleAutoLaunch(e.target.checked)} />
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">关闭窗口时最小化到托盘</span>
                  </span>
                  <span className="ctl">
                    <Switch size="small" checked={trayEnabled} onChange={(e) => void handleTrayEnabled(e.target.checked)} />
                  </span>
                </div>
              </div>
            </div>
            )}

            {/* ---------- 桌面挂件（V4.1 阶段 4） ---------- */}
            {/* ★ id="sec-widget"：挂件头部 ⚙ 跳转的滚动锚点（V4.11）。
               做法照抄下方 #sec-discipline 的既有约定，不另立一套机制。
               滚动容器是 .content（v3.css 的 overflow:auto），见 tab/section 的 useEffect。 */}
            {visited.has('widget') && (
            <div className="sec" id="sec-widget" data-pane="widget">
              <div className="sec-t">
                <span>显示</span>
                <span className="sp" />
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">启用桌面挂件</span>
                  </span>
                  <span className="ctl">
                    <Switch
                      size="small"
                      checked={uiPrefs?.widgetEnabled ?? true}
                      onChange={(e) => void saveUiPrefs({ widgetEnabled: e.target.checked })}
                    />
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">显示模块</span>
                  </span>
                  <span className="ctl">
                    {(
                      [
                        ['schedule', '下一节'],
                        ['countdown', '倒计日'],
                        ['focus', '专注计时']
                      ] as const
                    ).map(([key, label]) => (
                      <FormControlLabel
                        key={key}
                        control={
                          <Checkbox
                            size="small"
                            checked={uiPrefs?.widgetSections?.[key] ?? true}
                            onChange={(e) =>
                              void saveUiPrefs({
                                widgetSections: {
                                  ...(uiPrefs?.widgetSections ?? { schedule: true, countdown: true, focus: true }),
                                  [key]: e.target.checked
                                }
                              })
                            }
                          />
                        }
                        label={label}
                      />
                    ))}
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">窗口位置</span>
                  </span>
                  <span className="ctl">
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => {
                        void widgetResetPos()
                          .then(() => {
                            void widgetNotifyRefresh().catch(() => {
                              // 挂件窗口不存在属于正常情况（懒建），不必打扰用户
                            })
                            onSnackbar('挂件位置已重置到默认', 'success')
                          })
                          .catch((err) => {
                            onSnackbar(`重置挂件位置失败：${ipcErrorMessage(err)}`, 'error')
                          })
                      }}
                    >
                      重置位置
                    </Button>
                  </span>
                </div>
              </div>
            </div>
            )}

            {/* ---------- 院校数据更新 ---------- */}
            {visited.has('data') && (
            <div className="sec" data-pane="data">
              <div className="sec-t">
                <span>院校数据更新</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">院校数据更新方式</span>
                  </span>
                  <span className="ctl">
                    <span className="badge tint">仅本地手动</span>
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">数据版本</span>
                    <span className="d">
                      {libraryVersion ?? UNI_DATA_VERSION_FALLBACK}
                      {qsRefreshDue ? ' · 已过期，建议导入最新院校库 JSON' : ' · 有效'}
                    </span>
                  </span>
                  <span className="ctl">
                    <Button size="small" variant="outlined" onClick={() => void handleUniImport()}>
                      立即更新
                    </Button>
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">每日轮换规则</span>
                  </span>
                  <span className="ctl">
                    <span className="badge tint">今日：{todayName}</span>
                  </span>
                </div>
              </div>
            </div>
            )}

            {/* ---------- 在线更新（前沿数据源 / 频率） ---------- */}
            {visited.has('data') && <OnlineUpdateSettings onSnackbar={onSnackbar} section="frontier" />}

            {/* ---------- 所在学校（P0-①：校级假日层按校名生效） ---------- */}
            {visited.has('calendar') && (
            <div className="sec" data-pane="calendar">
              <div className="sec-t">
                <span>所在学校</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">我就读的学校</span>
                  </span>
                  <span className="ctl">
                    <SettingWheelSelect
                      value={uiPrefs?.school ?? ''}
                      ariaLabel="所在学校"
                      options={schoolOptions}
                      onChange={(v) => void handleSchoolChange(v)}
                    />
                  </span>
                </div>
              </div>
            </div>
            )}

            {/* ---------- 提醒 ---------- */}
            {groups.general >= 2 && (
            <div className="sec" data-pane="general">
              <div className="sec-t">
                <span>提醒</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">提醒提前量</span>
                  </span>
                  <span className="ctl">
                    <SettingWheelSelect
                      value={String(advance)}
                      ariaLabel="提醒提前量"
                      options={ADVANCE_OPTIONS.map((n) => ({
                        value: String(n),
                        label: n === 0 ? '不提前（仅开始时）' : `${n} 分钟`
                      }))}
                      onChange={(v) => void handleAdvanceChange(Number(v))}
                    />
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">课程提醒提前量</span>
                  </span>
                  <span className="ctl">
                    <SettingWheelSelect
                      value={String(uiPrefs?.courseAdvanceMinutes ?? 10)}
                      ariaLabel="课程提醒提前量"
                      options={ADVANCE_OPTIONS.map((n) => ({
                        value: String(n),
                        label: n === 0 ? '不提前（仅开始时）' : `${n} 分钟`
                      }))}
                      onChange={(v) => void saveUiPrefs({ courseAdvanceMinutes: Number(v) })}
                    />
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">提醒声音</span>
                  </span>
                  <span className="ctl">
                    <Switch size="small" checked={soundEnabled} onChange={(e) => void handleSoundEnabled(e.target.checked)} />
                    <SettingWheelSelect
                      value={soundId}
                      ariaLabel="提醒声音"
                      options={SOUND_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                      onChange={(v) => void handleSoundId(v as SoundId)}
                    />
                    <Tooltip title="试听">
                      <IconButton size="small" onClick={() => previewSound(soundId)} sx={{ p: 0.25 }}>
                        <PlayArrowIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Tooltip>
                  </span>
                </div>
              </div>
            </div>
            )}

            {/* ---------- 学期设置（自院校库页迁入，避免两处维护） ---------- */}
            {visited.has('calendar') && (
            <div className="sec" data-pane="calendar">
              <div className="sec-t">
                <span>学期设置</span>
              </div>
              <div className="panel">
                <TermSettingsPanel defaultTerm={termSettings} onSnackbar={onSnackbar} onSave={onRefresh} />
              </div>
            </div>
            )}

            {/* ---------- 节假日与校历（V4 新增） ---------- */}
            {visited.has('calendar') && (
            <div className="sec" data-pane="calendar">
              <div className="sec-t">
                <span>节假日与校历</span>
              </div>
              <div className="panel">
                {/* 一支摘要 + 一条折叠：数据版本、更新日期、覆盖年份、学期跨度原本是四行平铺，
                    四个日期挤在同一层级，读的人分不清哪个是「关于假日的」、哪个是「关于学期的」。 */}
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">节假日数据</span>
                    <span className="d">
                      {holiday?.version || '—'}
                      {holiday?.updatedAt ? ` · 更新于 ${holiday.updatedAt}` : ''}
                    </span>
                  </span>
                  <span className="ctl">
                    <span className="badge tint">离线内置</span>
                  </span>
                </div>

                <details className="set-fold" data-fold="holiday-meta">
                  <summary>
                    <span className="ft">来源与覆盖范围</span>
                    <span className="fd">
                      {holiday?.coveredYears.join('、') || '—'} 年 · 本学期 {termBounds.start} ~ {termBounds.end}
                    </span>
                  </summary>
                  <div className="set-fold-body">
                    <div className="set-row tight">
                      <span className="lb">
                        <span className="t">官方来源</span>
                        <span className="d">{holiday?.source || '—'}</span>
                      </span>
                      <span className="ctl">
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => {
                            void uniOpenLink('https://www.gov.cn/zhengce/content/202511/content_7048000.htm').catch(
                              (err) => {
                                onSnackbar(`打开通知原文失败：${ipcErrorMessage(err)}`, 'error')
                              }
                            )
                          }}
                        >
                          查看通知原文
                        </Button>
                      </span>
                    </div>
                  </div>
                </details>

                {holiday && holiday.fallbackYears.length > 0 ? (
                  <div style={{ marginTop: 6 }}>
                    <span className="badge warn">
                       {holiday.fallbackYears.join('、')} 年放假安排未发布，已按兜底规则显示（仅含公历固定假日，不含调休）
                    </span>
                  </div>
                ) : null}

                <div className="lib-scroll" style={{ marginTop: 10 }}>
                  <table className="lib">
                    <thead>
                      <tr>
                        <th style={{ width: 96 }}>日期</th>
                        <th style={{ width: 60 }}>星期</th>
                        <th style={{ width: 150 }}>性质</th>
                        <th>名称</th>
                        <th style={{ width: 80 }}>来源</th>
                        <th style={{ width: 210 }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {holidayRows.length === 0 ? (
                        <tr>
                          <td colSpan={6}>本学期跨度内暂无「放假 / 调休上课」记录</td>
                        </tr>
                      ) : (
                        holidayRows.map((d) => (
                          <tr key={d.date}>
                            <td style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{d.date}</td>
                            <td>{weekdayName(weekdayOf(d.date))}</td>
                            <td>
                              {d.kind === 'holiday' ? '放假' : '调休上课'}
                              {d.confidence === 'tentative' ? (
                                <span
                                  className="badge warn"
                                  style={{ marginLeft: 6 }}
                                  title="校方通知与转载口径不一致，请以教学运行中心通知为准；可在设置页对本日单独调整"
                                >
                                  待确认
                                </span>
                              ) : null}
                            </td>
                            <td>{d.name ?? '—'}</td>
                            <td>{ORIGIN_LABEL[d.origin]}</td>
                            <td>
                              {d.kind === 'workday' ? (
                                <SettingWheelSelect
                                  value={String(d.asWeekday ?? 0)}
                                  ariaLabel={`${d.date} 生效星期`}
                                  options={WORKDAY_WEEKDAY_OPTIONS}
                                  onChange={(v) =>
                                    void handleSetHolidayOverride(
                                      d.date,
                                      'workday',
                                      d.name,
                                      Number(v) === 0 ? undefined : (Number(v) as Weekday)
                                    )
                                  }
                                />
                              ) : null}
                              {d.origin === 'user' ? (
                                <Button size="small" onClick={() => void handleClearHolidayOverride(d.date)}>
                                  恢复官方
                                </Button>
                              ) : null}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="set-row" style={{ marginTop: 10 }}>
                  <span className="lb">
                    <span className="t">新增 / 修改单日覆盖</span>
                  </span>
                  <span className="ctl">
                    <WheelPickerField
                      mode="date"
                      className="wheel-field--settings"
                      style={{ width: 140 }}
                      value={holidayDate}
                      onChange={setHolidayDate}
                      ariaLabel="日期"
                      min={termBounds.start}
                      max={termBounds.end}
                      fallbackValue={termBounds.start}
                    />
                    <SettingWheelSelect
                      value={holidayKind}
                      ariaLabel="日期性质"
                      options={[
                        { value: 'holiday', label: '放假（当日无课）' },
                        { value: 'workday', label: '调休上课（当日有课）' }
                      ]}
                      onChange={(v) => setHolidayKind(v as HolidayKind)}
                    />
                    <input
                      className="inp"
                      style={{ width: 150, textAlign: 'left' }}
                      placeholder="如：校运动会（可留空）"
                      aria-label="节假日名称"
                      value={holidayName}
                      onChange={(e) => setHolidayName(e.target.value)}
                    />
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => {
                        if (holidayDate === '') {
                          setHolidayErr('请选择日期')
                          return
                        }
                        void (async () => {
                          await handleSetHolidayOverride(holidayDate, holidayKind, holidayName.trim() || undefined)
                          setHolidayName('')
                          setHolidayErr('')
                        })()
                      }}
                    >
                      保存
                    </Button>
                    {holidayErr !== '' ? <span style={{ color: 'var(--warn-fg, #E0852B)', fontSize: 12 }}>{holidayErr}</span> : null}
                  </span>
                </div>
              </div>
            </div>
            )}

            {/* ---------- 节次映射（保留原功能） ---------- */}
            {visited.has('calendar') && (
            <div className="sec" data-pane="calendar">
              <div className="sec-t">
                <span>节次-时间映射</span>
              </div>
              <div className="panel">
                <table className="lib">
                  <thead>
                    <tr>
                      <th style={{ width: 88 }}>起始节</th>
                      <th style={{ width: 88 }}>结束节</th>
                      <th style={{ width: 130 }}>开始时间</th>
                      <th style={{ width: 130 }}>结束时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periodTimes.map((p, idx) => (
                      <tr key={idx}>
                        <td>
                          <input
                            className="inp"
                            value={p.periods[0]}
                            aria-label={`第 ${idx + 1} 行起始节`}
                            onChange={(e) => updatePeriod(idx, 'p1', e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            className="inp"
                            value={p.periods[1]}
                            aria-label={`第 ${idx + 1} 行结束节`}
                            onChange={(e) => updatePeriod(idx, 'p2', e.target.value)}
                          />
                        </td>
                        <td>
                          <WheelPickerField
                            mode="time"
                            className="wheel-field--mini"
                            style={{ width: 86 }}
                            value={p.start}
                            placeholder="HH:mm"
                            ariaLabel={`第 ${idx + 1} 行开始时间`}
                            onChange={(next) => updatePeriod(idx, 'start', next)}
                          />
                        </td>
                        <td>
                          <WheelPickerField
                            mode="time"
                            className="wheel-field--mini"
                            style={{ width: 86 }}
                            value={p.end}
                            placeholder="HH:mm"
                            ariaLabel={`第 ${idx + 1} 行结束时间`}
                            onChange={(next) => updatePeriod(idx, 'end', next)}
                          />
                        </td>
                        <td>
                          <IconButton size="small" onClick={() => removePeriodRow(idx)} disabled={periodTimes.length <= 1}>
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {periodError && (
                  <Typography variant="caption" color="error" sx={{ mt: 1, display: 'block' }}>
                    {periodError}
                  </Typography>
                )}

                <Box sx={{ mt: 1.5, display: 'flex', gap: 1 }}>
                  <Button size="small" startIcon={<AddIcon />} onClick={addPeriodRow}>
                    增加一行
                  </Button>
                  <Button size="small" variant="contained" onClick={() => void savePeriodTimes()}>
                    保存节次映射
                  </Button>
                </Box>
              </div>
            </div>
            )}

            {/* ---------- 应用更新（GitHub Release） ---------- */}
            {visited.has('about') && <OnlineUpdateSettings onSnackbar={onSnackbar} section="app" />}

            {/* ---------- 数据（保留） ---------- */}
            {visited.has('data') && (
            <div className="sec" data-pane="data">
              <div className="sec-t">
                <span>数据</span>
              </div>
              <div className="panel">
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">存储位置</span>
                  </span>
                  <span className="ctl">
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<FolderOpenIcon />}
                      onClick={() => void handleOpenFolder()}
                    >
                      打开
                    </Button>
                  </span>
                </div>
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">数据备份 / 恢复</span>
                    <span className="d">直接复制数据目录即可备份或恢复。</span>
                  </span>
                  <span className="ctl">
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<DriveFileMoveOutlinedIcon />}
                      onClick={() => void handleOpenFolder()}
                    >
                      打开数据目录
                    </Button>
                  </span>
                </div>
              </div>
            </div>
            )}

            {/* ---------- 格言收藏（保留） ---------- */}
            {visited.has('about') && (
            <div className="sec" data-pane="about">
              <div className="sec-t">
                <span>格言收藏</span>
              </div>
              <div className="panel">
                {favorites.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    暂无收藏；在今日视图点击格言卡的 ⭐ 即可收藏
                  </Typography>
                ) : (
                  <List dense disablePadding sx={{ maxHeight: 260, overflow: 'auto' }}>
                    {favorites.map((q) => (
                      <ListItem
                        key={q.id}
                        divider
                        secondaryAction={
                          <Tooltip title="取消收藏">
                            <IconButton edge="end" size="small" onClick={() => void handleRemoveFavorite(q.id)}>
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        }
                      >
                        <Box sx={{ flex: 1, minWidth: 0, pr: 5 }}>
                          <Typography variant="body2">「{q.text}」</Typography>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
                            {q.author && (
                              <Typography variant="caption" color="text.secondary">
                                —— {q.author}
                              </Typography>
                            )}
                            {q.topic && <Chip size="small" label={TOPIC_LABEL[q.topic]} variant="outlined" />}
                          </Box>
                        </Box>
                      </ListItem>
                    ))}
                  </List>
                )}
              </div>
            </div>
            )}

            {visited.has('about') && (
            <div data-pane="about">
              <Divider sx={{ my: 1.5 }} />
            </div>
            )}

            {/* ---------- 支持作者（打赏，V4.27） ---------- */}
            {visited.has('about') && (
            <div className="sec" id="sec-donate" data-pane="about">
              <div className="sec-t">
                <span>支持作者</span>
                <span className="sp" />
                <span className="sub">打赏完全自愿，不影响任何功能</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">请作者喝一杯</span>
                    <span className="d keep-visible">
                      如果这个应用帮到了你，欢迎微信扫一扫打赏一笔 —— 金额随意，心意最重要。
                    </span>
                  </span>
                  <span className="ctl">
                    <Button size="small" variant="contained" onClick={() => setDonateOpen(true)}>
                      打赏
                    </Button>
                  </span>
                </div>
              </div>
            </div>
            )}

          </div>
        </div>

        {/* 打赏对话框（V4.27）：二维码静态打进产物，见 src/assets/donate-qr.jpg */}
        <DonateDialog open={donateOpen} onClose={() => setDonateOpen(false)} />
      </div>

      {/* ===================== 底部状态栏 ===================== */}
      {/* 只留一句真正需要一直可见的规则说明：
          「哪些改动即时生效、哪些必须点保存」——这决定用户会不会丢改动。
          版本号与「纯本地离线」已由左侧导航页脚承担，此处不再重复。 */}
      <div className="statusbar">
        <span className="dot" aria-hidden="true" />
        {/*
          ★ 文案不能说「已自动保存」：本页存在**显式提交**控件 ——
          节次映射的增删行、节假日单日覆盖、学期设置都要点「保存」才落盘。
          原文案让用户改完不点保存也以为存上了，属信息误导。
          改为中性描述：说明「即时生效」的与「需点保存」的各是什么。
        */}
        <span>开关即时生效 · 表格类设置需点「保存」</span>
      </div>
    </div>
  )
}

export default SettingsView
