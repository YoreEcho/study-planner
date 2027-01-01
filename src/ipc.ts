/**
 * 渲染端类型化 IPC 封装（架构 §1.4：每通道一个函数 + on 订阅）
 * 全部经 window.api（preload 白名单暴露）；invokeTyped 只做类型断言、**不做 catch**，
 * 错误一律由各调用点自行 catch 后再交给全局 snackbar 展示。
 */
import type {
  CourseEntry,
  CourseParseResult,
  CropperLaunchResult,
  CropperPathInfo,
  DisciplineCatalog,
  DisciplineSnapshot,
  DisciplineSwitchResult,
  FocusDayLog,
  HolidayKind,
  HolidaySnapshot,
  ImageImportResult,
  ImportantDay,
  ImportResult,
  NewUniversityInput,
  OcrProgressEvent,
  PinDuration,
  PinState,
  PlanEntry,
  PlanInput,
  RankingSyncResult,
  RankingSyncStatus,
  ReminderPayload,
  SelectFileResult,
  Settings,
  TermSettings,
  TodayUniversity,
  UiPrefs,
  University,
  UniversityBrandOverrides,
  UniversityCustomImages,
  Weekday
} from './types'
import type { OnlineState } from './lib/frontierFeed'
import type { WidgetDockLayout } from './lib/widgetDock'

/** preload 暴露的 window.api 形状 */
export interface ElectronApi {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  /**
   * File 对象 → 磁盘绝对路径。
   * ★ File.path 自 Electron 32 起被移除，拖拽取路径必须走这个；
   *   非文件拖入会返回空串，调用方据此回退。
   * ⚠️ 同步方法，不经 invoke 通道白名单。
   */
  getPathForFile?(file: File): string
  on(channel: string, callback: (payload: unknown) => void): () => void
}

declare global {
  interface Window {
    api?: ElectronApi
  }
}

/** 获取 window.api；缺失时抛出明确错误 */
function api(): ElectronApi {
  if (window.api) return window.api
  throw new Error('window.api 不可用（preload 未正确加载）')
}

async function invokeTyped<T>(channel: string, ...args: unknown[]): Promise<T> {
  const raw = await api().invoke(channel, ...args)
  return raw as T
}

// ===== plan =====
export const planList = (): Promise<PlanEntry[]> => invokeTyped<PlanEntry[]>('plan:list')
export const planCreate = (input: PlanInput): Promise<PlanEntry> => invokeTyped<PlanEntry>('plan:create', input)
export const planUpdate = (entry: PlanEntry): Promise<PlanEntry> => invokeTyped<PlanEntry>('plan:update', entry)
export const planDelete = (id: string): Promise<{ ok: true }> => invokeTyped<{ ok: true }>('plan:delete', { id })
export const planBulkCreate = (inputs: PlanInput[]): Promise<PlanEntry[]> =>
  invokeTyped<PlanEntry[]>('plan:bulkCreate', inputs)

// ===== course =====
export const courseList = (): Promise<CourseEntry[]> => invokeTyped<CourseEntry[]>('course:list')
export const courseReplaceAll = (entries: CourseEntry[]): Promise<CourseEntry[]> =>
  invokeTyped<CourseEntry[]>('course:replaceAll', entries)
export const courseDelete = (id: string): Promise<{ ok: true }> => invokeTyped<{ ok: true }>('course:delete', { id })

// ===== days =====
export const daysList = (): Promise<ImportantDay[]> => invokeTyped<ImportantDay[]>('days:list')
export const daysCreate = (input: Omit<ImportantDay, 'id' | 'createdAt'>): Promise<ImportantDay> =>
  invokeTyped<ImportantDay>('days:create', input)
export const daysUpdate = (day: ImportantDay): Promise<ImportantDay> => invokeTyped<ImportantDay>('days:update', day)
export const daysDelete = (id: string): Promise<{ ok: true }> => invokeTyped<{ ok: true }>('days:delete', { id })

// ===== V4.16 专注时长 focus:*（2 个）=====
/** 累加一段专注 session 的秒数（主进程取本地当天为键）；返回当日新的累计秒数 */
export const focusAdd = (seconds: number): Promise<number> => invokeTyped<number>('focus:add', { seconds })

/** 读取专注时长全表（按天累计秒数的稀疏表，键 YYYY-MM-DD） */
export const focusList = (): Promise<FocusDayLog> => invokeTyped<FocusDayLog>('focus:list')

// ===== settings =====
export const settingsGet = (): Promise<Settings> => invokeTyped<Settings>('settings:get')
export const settingsSet = (partial: Partial<Settings>): Promise<Settings> =>
  invokeTyped<Settings>('settings:set', partial)

// ===== import =====
export const importExtractDoc = (filePath: string): Promise<ImportResult> =>
  invokeTyped<ImportResult>('import:extractDoc', { filePath })
export const importParseCourseTable = (filePath: string): Promise<CourseParseResult> =>
  invokeTyped<CourseParseResult>('import:parseCourseTable', { filePath })

// ===== app =====
export const appSelectFile = (filters: { name: string; extensions: string[] }[]): Promise<SelectFileResult> =>
  invokeTyped<SelectFileResult>('app:selectFile', { filters })
export const appOpenUserDataFolder = (): Promise<void> => invokeTyped<void>('app:openUserDataFolder')
/** V3.3：打开用户自定义院校图片目录（userData/uni-images/，不存在则创建）；返回绝对路径 */
export const appOpenUniImagesFolder = (): Promise<string> => invokeTyped<string>('app:openUniImagesFolder')
/** V2 F21：选择图片并复制进 userData/theme/（bg=背景图 / logo=校徽） */
export const appImportImage = (kind: 'bg' | 'logo'): Promise<ImageImportResult> =>
  invokeTyped<ImageImportResult>('app:importImage', { kind })

// ===== OCR（V2 F23）=====
export const ocrCancel = (taskId: string): Promise<{ ok: true }> => invokeTyped<{ ok: true }>('ocr:cancel', { taskId })
/** 订阅 OCR 进度（M→R 事件，主进程节流 ≤10 次/秒） */
export function onOcrProgress(callback: (event: OcrProgressEvent) => void): () => void {
  return api().on('ocr:progress', (payload) => callback(payload as OcrProgressEvent))
}

// ===== favorites（V2 F22 格言收藏）=====
export const favList = (): Promise<number[]> => invokeTyped<number[]>('fav:list')
export const favAdd = (quoteId: number): Promise<number[]> => invokeTyped<number[]>('fav:add', { quoteId })
export const favRemove = (quoteId: number): Promise<number[]> => invokeTyped<number[]>('fav:remove', { quoteId })

// ===== reminder（小窗渲染层用）=====
export const reminderClose = (payloadId: string): Promise<void> =>
  invokeTyped<void>('reminder:close', { payloadId })
export const reminderFocusEntry = (entryId: string): Promise<void> =>
  invokeTyped<void>('reminder:focusEntry', { entryId })

// ===== V3 · 院校 uni:*（8 个）=====

/** 主界面唯一入口：轮换 / pin / 到期 / 徽章 / 图片 / 明日院校一次算完 */
export const uniToday = (dateStr: string): Promise<TodayUniversity> =>
  invokeTyped<TodayUniversity>('uni:today', { dateStr })

/** 设置页院校库数据源（全 20 所，含 inRotation=false） */
export const uniList = (): Promise<University[]> => invokeTyped<University[]>('uni:list')

/**
 * 「所在学校」下拉的选项来源：四专业院校库并集的校名（已去重，**未排序**）。
 *
 * ★ 与 `uniList` 的区别：uniList 只给当前专业；本通道给全部四个专业，
 *   供「新用户选学校」覆盖四专业所有学校。排序由 `buildSchoolOptions` 负责。
 */
export const uniListAllNames = (): Promise<string[]> => invokeTyped<string[]>('uni:listAllNames')

/** 导入 JSON 后整体替换（校验：非空数组、id 唯一、name 非空） */
export const uniReplaceAll = (list: University[]): Promise<University[]> =>
  invokeTyped<University[]>('uni:replaceAll', list)

/** 弹系统文件选择框导入院校库 JSON */
export const uniImportFile = (): Promise<{ canceled: true } | { canceled: false; count: number }> =>
  invokeTyped<{ canceled: true } | { canceled: false; count: number }>('uni:importFile')

/** 手动设为当前（锁定期档位：1d / 3d / 1w / 1m / forever） */
export const uniPin = (universityId: string, duration: PinDuration): Promise<PinState> =>
  invokeTyped<PinState>('uni:pin', { universityId, duration })

/** 取消锁定，立即恢复每日轮换 */
export const uniUnpin = (): Promise<PinState> => invokeTyped<PinState>('uni:unpin')

/**
 * 切换到轮换池中的下一所院校（V3.2 终审 C）
 * 当日保持（不写锁定），次日恢复日期哈希轮换；返回最新 TodayUniversity 供直接换肤。
 */
export const uniNext = (): Promise<TodayUniversity> => invokeTyped<TodayUniversity>('uni:next', {})

/**
 * 切到「当前院校」的下一张用户上传背景（手动「刷新背景」+ 自动轮播共用）。
 * 返回 { index, count }：index = 新显示的第几张（0 起），count = 该校背景总数。
 * 绝不联网；该校无任何自定义背景时 count=0、index=0。
 */
export const uniNextBackground = (
  universityId: string
): Promise<{ index: number; count: number }> => invokeTyped<{ index: number; count: number }>('uni:nextBackground', { universityId })

/** 系统浏览器打开外链（仅 http / https） */
export const uniOpenLink = (url: string): Promise<void> => invokeTyped<void>('uni:openLink', { url })

// ===== V3 增量 · 手填院校配色（3 个）=====

/** 读取全部院校的手填配色覆盖（设置页回显手填值） */
export const uniGetBrandOverrides = (): Promise<UniversityBrandOverrides> =>
  invokeTyped<UniversityBrandOverrides>('uni:getBrandOverrides')

/**
 * 手填院校配色（primary / secondary 为 #RRGGBB 或 null；null = 清除该字段手填值）。
 * 返回最新全量覆盖层，调用方可直接覆盖本地 state。
 */
export const uniSetBrandOverride = (
  universityId: string,
  primary: string | null,
  secondary: string | null
): Promise<UniversityBrandOverrides> =>
  invokeTyped<UniversityBrandOverrides>('uni:setBrandOverride', { universityId, primary, secondary })

/** 清除某校手填配色（回落到库内官方色）；返回最新全量 */
export const uniClearBrandOverride = (universityId: string): Promise<UniversityBrandOverrides> =>
  invokeTyped<UniversityBrandOverrides>('uni:clearBrandOverride', { universityId })

/**
 * V3.3：重新扫描用户自定义院校图片目录并广播换肤，返回各院校命中文件名。
 * 用户在 userData/uni-images/ 放入或删除图片后调用即可立即生效。
 */
export const uniReloadImages = (): Promise<UniversityCustomImages> =>
  invokeTyped<UniversityCustomImages>('uni:reloadImages')

/**
 * V3.4：新增一所院校 → 写入当前专业的用户库。
 * 返回落库后的完整条目（**含最终 id**，可能与表单里建议的值不同，例如重名时会变成 xxx-2）。
 */
export const uniAddUniversity = (input: NewUniversityInput): Promise<University> =>
  invokeTyped<University>('uni:addUniversity', input)

/**
 * V4.1：切换某所院校是否参与每日轮换池。false = 仅库内（仍可手动设为当前）。
 * 返回最新全库（不含瞬态字段）。
 */
export const uniSetRotation = (universityId: string, inRotation: boolean): Promise<University[]> =>
  invokeTyped<University[]>('uni:setRotation', { universityId, inRotation })

/**
 * V4.1：删除一所院校。**仅限用户自建 / 导入的**，内置种子院校会抛中文错误。
 * 只删院校条目，磁盘上的校徽与背景图文件保留。返回剩余院校列表。
 */
export const uniRemoveUniversity = (universityId: string): Promise<University[]> =>
  invokeTyped<University[]>('uni:removeUniversity', { universityId })

// ===== V3.4 · 院校图片裁切工具 cropper:*（3 个；外部 Electron 应用）=====

/** 当前解析到的裁切工具目录（供设置页显示「当前指向 / 未找到」） */
export const cropperGetPath = (): Promise<CropperPathInfo> => invokeTyped<CropperPathInfo>('cropper:getPath')

/** 手动指定目录；用户取消时返回当前解析结果（不抛错） */
export const cropperPickPath = (): Promise<CropperPathInfo> => invokeTyped<CropperPathInfo>('cropper:pickPath')

/** 启动裁切工具；已真 spawn 出进程时 started=true */
export const cropperLaunch = (dir?: string): Promise<CropperLaunchResult> =>
  invokeTyped<CropperLaunchResult>('cropper:launch', dir ? { dir } : {})

// ===== V3 · 学期 term:*（2 个）=====

/** 读取学期设置（默认 2026-09-07 / 18 周） */
export const termGet = (): Promise<TermSettings> => invokeTyped<TermSettings>('term:get')

/** 保存学期设置（校验日期合法、1 <= weeks <= 30） */
export const termSet = (startDate: string, weeks: number): Promise<TermSettings> =>
  invokeTyped<TermSettings>('term:set', { startDate, weeks })

// ===== V4 · 节假日 holiday:*（3 个）=====

/** 读取节假日快照（种子 ∪ 用户覆盖 ∪ 兜底，主进程已合并完毕） */
export const holidayGet = (): Promise<HolidaySnapshot> => invokeTyped<HolidaySnapshot>('holiday:get')

/** 单日覆盖（改放假 / 改调休上课 / 自定义名称）；返回最新全量快照 */
export const holidaySetOverride = (input: {
  date: string
  kind: HolidayKind
  name?: string
  asWeekday?: Weekday
}): Promise<HolidaySnapshot> => invokeTyped<HolidaySnapshot>('holiday:setOverride', input)

/** 清除某日覆盖（恢复为官方数据）；返回最新全量快照 */
export const holidayClearOverride = (date: string): Promise<HolidaySnapshot> =>
  invokeTyped<HolidaySnapshot>('holiday:clearOverride', { date })

// ===== V4 · 专业 disc:*（3 个）=====

/** 专业目录 + 排名政策 + 口径文案（设置页「当前专业」选择器的数据源；永不抛错） */
export const discList = (): Promise<DisciplineCatalog> => invokeTyped<DisciplineCatalog>('disc:list')

/**
 * 当前专业快照：专业 + 今日院校 + 前沿方向 + 逐校档位。
 * `today === null` 表示该专业院校库尚无数据（空库降级），**不是错误**，请勿弹错误提示。
 */
export const discGet = (dateStr?: string): Promise<DisciplineSnapshot> =>
  invokeTyped<DisciplineSnapshot>('disc:get', dateStr ? { dateStr } : {})

/**
 * 切换专业。返回切换后的快照（含 previousCode）。
 * 主进程写盘成功后会广播 `uni:updated{reason:'discipline'}`，订阅方会自动刷新。
 */
export const discSwitch = (code: string): Promise<DisciplineSwitchResult> =>
  invokeTyped<DisciplineSwitchResult>('disc:switch', { code })

// ===== V4.18 · 软科三榜年度同步 ranking:*（2 个；主进程唯一出网点）=====

/**
 * 触发一次软科三榜同步（**联网**，可能耗时数秒；主进程侧有 120s 总超时兜底，
 * invoke 不会无超时挂着）。
 *
 * @param write `true` = 允许在「名单零变化」时落盘（设置页「同步院校数据」是用户的
 *   显式动作，才传 true）；缺省 dry-run 只核对、绝不碰磁盘。
 *   名单有变动时按第 1 期既定守卫**拒绝写入**，结果里 `blockedByDiff=true`。
 * @param confirmed V4.19：第二步「人工确认写入」的标记。**只有 `true` 才放行守卫**，
 *   缺省（false）时行为与 V4.18 逐字一致：有名单变动一律 `blockedByDiff=true` 拒绝写入。
 *   UI 语义：先 `rankingSync(true)` 拿 diff 清单给人看，确认无误后再
 *   `rankingSync(true, true)`。**不要在没让用户看到 diff 的情况下传 true**。
 * @returns 失败时 `ok=false` + `errors[]` 可读信息，原数据文件未被改动。
 */
export const rankingSync = (write: boolean, confirmed = false): Promise<RankingSyncResult> =>
  invokeTyped<RankingSyncResult>('ranking:sync', { write, confirmed })

/** 查询上次同步结果 / 状态（`running` + `last`；内存态，重启后清空） */
export const rankingStatus = (): Promise<RankingSyncStatus> => invokeTyped<RankingSyncStatus>('ranking:status')

// ===== V5.1 · 在线更新 online:*（6 个；主进程唯一出网口）=====
export const onlineGetState = (): Promise<OnlineState> => invokeTyped<OnlineState>('online:getState')
export const onlineSetPrefs = (prefs: Partial<OnlineState['prefs']>): Promise<OnlineState> =>
  invokeTyped<OnlineState>('online:setPrefs', prefs)
export const onlineCheckFrontier = (): Promise<OnlineState> => invokeTyped<OnlineState>('online:checkFrontier')
export const onlineCheckAppUpdate = (): Promise<OnlineState> => invokeTyped<OnlineState>('online:checkAppUpdate')
export const onlineDownloadAppUpdate = (): Promise<OnlineState> =>
  invokeTyped<OnlineState>('online:downloadAppUpdate')
export const onlineCancelAppUpdate = (): Promise<OnlineState> =>
  invokeTyped<OnlineState>('online:cancelAppUpdate')
export const onlineInstallAppUpdate = (): Promise<OnlineState> =>
  invokeTyped<OnlineState>('online:installAppUpdate')
export function onOnlineUpdated(callback: (state: OnlineState) => void): () => void {
  return api().on('online:updated', (payload) => callback(payload as OnlineState))
}

// ===== V3 第二批 · 开机自启 app:*（2 个，系统级）=====

/** 读取开机自启状态（以操作系统实际设置为准） */
export const appGetAutoLaunch = (): Promise<boolean> => invokeTyped<boolean>('app:getAutoLaunch')

/** 设置开机自启；返回设置后的实际状态 */
export const appSetAutoLaunch = (enabled: boolean): Promise<boolean> =>
  invokeTyped<boolean>('app:setAutoLaunch', { enabled })

/**
 * V4.27 打赏：消费「安装完成」标记（NSIS 每次安装落在安装目录的 .fresh-install）。
 * 返回 true = 应弹打赏窗；主进程读后即删（一次性）。dev 态恒 false。
 */
export const appConsumeInstallDonateFlag = (): Promise<boolean> =>
  invokeTyped<boolean>('app:consumeInstallDonateFlag')

// ===== V3 · 窗口控制 win:*（5 个；标题栏和窗口可见性）=====

/** 最小化主窗口 */
export const winMinimize = (): Promise<void> => invokeTyped<void>('win:minimize')

/** 最大化 / 还原切换；返回切换后的 isMaximized */
export const winToggleMaximize = (): Promise<boolean> => invokeTyped<boolean>('win:toggleMaximize')

/** 关闭主窗口（走 close→托盘逻辑；绝不等价于退出应用） */
export const winClose = (): Promise<void> => invokeTyped<void>('win:close')

/** 查询主窗口是否显示且未最小化 */
export const winIsVisible = (): Promise<boolean> => invokeTyped<boolean>('win:isVisible')
export function onWindowVisibilityChanged(callback: (visible: boolean) => void): () => void {
  return api().on('win:visibilityChanged', value => callback(value === true))
}

/** 查询当前最大化状态（初始同步用） */
export const winIsMaximized = (): Promise<boolean> => invokeTyped<boolean>('win:isMaximized')

// ===== V3 · UI 偏好 ui:*（2 个；独立 ui-prefs.json）=====

/** 读取 UI 偏好（外观 / 滑块 / 背景图） */
export const uiGetPrefs = (): Promise<UiPrefs> => invokeTyped<UiPrefs>('ui:getPrefs')

/** 保存 UI 偏好（部分更新；返回实际写入值） */
export const uiSetPrefs = (partial: Partial<UiPrefs>): Promise<UiPrefs> =>
  invokeTyped<UiPrefs>('ui:setPrefs', partial)

/** 读取系统明暗的当前真实值（来自主进程 nativeTheme，避免 Windows 下 matchMedia 旧值） */
export const themeGetSystem = (): Promise<boolean> => invokeTyped<boolean>('theme:getSystem')

/** 订阅系统明暗变化：主进程 nativeTheme.updated → 主窗口与挂件同步 */
export function onSystemThemeChanged(callback: (dark: boolean) => void): () => void {
  return api().on('theme:changed', (payload) => callback(Boolean(payload)))
}

// ===== V4.1 · 桌面挂件 widget:*（10 个）=====

/** 显示桌面挂件（懒建→ 显示） */
export const widgetShow = (): Promise<void> => invokeTyped<void>('widget:show')

/** 隐藏桌面挂件 */
export const widgetHide = (): Promise<void> => invokeTyped<void>('widget:hide')

/** 切换挂件可见性；返回切换后的可见性 */
export const widgetToggle = (): Promise<boolean> => invokeTyped<boolean>('widget:toggle')

/** 落盘当前挂件位置 / 尺寸（拖动或缩放结束后调用） */
export const widgetSaveBounds = (): Promise<void> => invokeTyped<void>('widget:saveBounds')

/** 折叠 / 展开挂件（主进程负责 320×420 ↔ 320×94 的尺寸切换） */
export const widgetSetCollapsed = (collapsed: boolean): Promise<void> =>
  invokeTyped<void>('widget:setCollapsed', { collapsed })

/**
 * ★ 冲突②：展开快捷添加输入态时传 true（主进程 setFocusable(true)+focus()），
 *   收起后传 false 复原「不抢焦点」。不改这里快捷添加就打不出字。
 */
export const widgetSetInputMode = (enabled: boolean): Promise<void> =>
  invokeTyped<void>('widget:setInputMode', { enabled })

/**
 * 唤起主窗口。
 *
 * @param target `'settings'` 打开设置页（挂件头部「设置」按钮）；
 *   `'main'` 关掉设置页并回到今日主页（挂件底栏「主界面」按钮）。
 *   省略时等同 `'settings'`（旧调用方兼容）。
 *
 * ★ V4.3：底栏「主界面」此前调的是本函数且不带参，打开的是设置页 ——
 *   用户反馈「主界面打开是设置界面，不是主界面」。根因就是漏了这个参数。
 *
 * @param section V4.11：`'widget'` 让设置页额外滚动到「桌面挂件」分区
 *   （挂件头部 ⚙ 用）。只对 target==='settings' 有意义。
 */
export const widgetOpenSettings = (
  target: 'settings' | 'main' = 'settings',
  section?: 'widget'
): Promise<void> => invokeTyped<void>('widget:openSettings', { target, section })

/** 重置挂件位置到视觉稿默认值（设置页「重置位置」） */
export const widgetResetPos = (): Promise<void> => invokeTyped<void>('widget:resetPos')

/**
 * 通知挂件重拉数据（阶段 3 刷新机制）。
 * 课程/计划变更无任何 M→R 广播，故由主界面在数据变更后主动调用一次。
 */
export const widgetNotifyRefresh = (): Promise<void> => invokeTyped<void>('widget:notifyRefresh')

/**
 * 请求挂件窗口贴合内容高度（用户决策②：三个模块全关时不留一大块空白）。
 *
 * @param contentH **实测**的内容自然高度（CSS px，未乘 zoom）。主进程按
 *   `getZoomFactor()` 换算成窗口高度。缺省时主进程沿用上次实测值。
 *   ⚠️ 不要再在主进程侧按「模块数」猜高度 —— 那是 N1 裁切的根因。
 */
export const widgetAutoFit = (contentH?: number, holdDock?: boolean): Promise<void> =>
  invokeTyped<void>('widget:autoFit', { contentH, holdDock })

/** V5.8：开始/结束自定义挂件拖动（主进程按全局光标逐帧移动窗口）。 */
export const widgetBeginDrag = (): Promise<void> => invokeTyped<void>('widget:beginDrag')
export const widgetEndDrag = (): Promise<void> => invokeTyped<void>('widget:endDrag')

/**
 * 订阅「数据变更 → 重拉」（M→R：widget:refresh）。
 * V5.3：payload 可选携带 `{ dock, peek }`，停靠布局变化时也会走这条既有通道，
 * 不新增白名单频率通道；老调用方不关心 payload 仍可传无参回调。
 */
export function onWidgetRefresh(callback: (layout?: WidgetDockLayout) => void): () => void {
  return api().on('widget:refresh', (payload) => {
    const p = payload as Partial<WidgetDockLayout> | null | undefined
    callback({ dock: p?.dock ?? null, peek: p?.peek === true })
  })
}

/**
 * 订阅「数据变更 → 重拉」（M→R：data:updated；**挂件→主** 方向）
 *
 * ★ 与 onWidgetRefresh 是相反方向、不可互换的一对 ━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   onWidgetRefresh 收 widget:refresh —— 主窗口写完数据后通知挂件重拉；
 *   本函数收 data:updated —— 挂件写完数据后通知主窗口重拉。
 *
 *   根因：7 个写入 handler（plan:create/update/delete/bulkCreate +
 *   days:create/update/delete）原先只落盘不通知，而主窗口的 plans/days 是
 *   React state、只在挂载时拉一次。用户在挂件上快捷添加一条，主界面就停在
 *   旧数据，直到手动重载才同步。
 *
 *   无 payload：主窗口的处理是「无脑重拉」（refreshAll()），不需要知道
 *   是哪张表、哪一行变了 —— 四张表一起拉的代价远小于维护差量逻辑。
 */
export function onDataUpdated(callback: () => void): () => void {
  return api().on('data:updated', () => callback())
}

/**
 * 订阅「打开设置页」（M→R：app:openSettings；挂件「设置」按钮触发）
 *
 * ★ V4.11：payload 带 section，挂件 ⚙ 要求直达「常规」页的桌面挂件分区。
 *   保持可选参数（`payload?`）而不是必填：老调用方与「不带 section 的 ⚙」
 *   都还能正常工作，不至于因为主进程改了 emit 形状就白屏。
 */
export function onOpenSettings(
  callback: (payload?: { section?: string | null }) => void
): () => void {
  return api().on('app:openSettings', (payload) => {
    const p = payload as { section?: string | null } | null | undefined
    callback({ section: p?.section ?? null })
  })
}

/**
 * 订阅「回到今日主页」（M→R：app:openHome；挂件底栏「主界面」按钮触发）
 *
 * ★ 与 onOpenSettings 分开：主窗口的处理是**相反方向**的 ——
 *   openSettings 置 settingsOpen=true，openHome 要把它置回 false。
 *   合并成一个带参事件的话，主窗口就得自己判断「上次是什么状态」，
 *   反而更容易出「关了又开」这类 bug。
 */
export function onOpenHome(callback: () => void): () => void {
  return api().on('app:openHome', () => callback())
}

/** 订阅窗口最大化状态变化（M→R）：win:maximizedChanged → boolean */
export function onWindowMaximizedChanged(callback: (isMaximized: boolean) => void): () => void {
  return api().on('win:maximizedChanged', (payload) => callback(Boolean(payload)))
}

/** 订阅院校数据变更（M→R）：pin / 取消 / 导入库 / 图片更新 / 切专业 → 重新取快照并换肤 */
export function onUniUpdated(
  callback: (payload: { reason: 'pin' | 'unpin' | 'library' | 'image' | 'discipline' }) => void
): () => void {
  return api().on('uni:updated', (payload) => {
    const p = payload as { reason?: 'pin' | 'unpin' | 'library' | 'image' | 'discipline' }
    callback({ reason: p?.reason ?? 'library' })
  })
}

// ===== M→R 事件订阅 =====

/** 提醒小窗：接收提醒 payload */
export function onReminderShow(callback: (payload: ReminderPayload) => void): () => void {
  return api().on('reminder:show', (payload) => callback(payload as ReminderPayload))
}

/** 主窗口：激活并高亮条目（提醒小窗点击条目转发） */
export function onAppActivateEntry(callback: (entryId: string) => void): () => void {
  return api().on('app:activateEntry', (payload) => {
    const p = payload as { entryId?: string }
    if (p && typeof p.entryId === 'string') callback(p.entryId)
  })
}

// ===== 通用错误转中文提示 =====
export function ipcErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

// ===== V2 主题图片资源 URL（themeimg:// 自定义协议，dev/prod 通用）=====
/** userData 本地图片 → themeimg://local?path=<encoded>（main.ts protocol.handle 解析为真实文件） */
export function themeImageUrl(absPath: string): string {
  return `themeimg://local?path=${encodeURIComponent(absPath)}`
}
