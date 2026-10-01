/**
 * 渲染端类型化 IPC 封装（架构 §1.4：每通道一个函数 + on 订阅）
 * 全部经 window.api（preload 白名单暴露），错误 catch 后由全局 snackbar 展示
 */
import type {
  CourseEntry,
  CourseParseResult,
  ImageImportResult,
  ImportantDay,
  ImportResult,
  OcrProgressEvent,
  PinDuration,
  PinState,
  PlanEntry,
  PlanInput,
  ReminderPayload,
  SelectFileResult,
  Settings,
  TermSettings,
  TodayUniversity,
  UiPrefs,
  University,
  UniversityBrandOverrides,
  UniversityImage
} from './types'

/** preload 暴露的 window.api 形状 */
export interface ElectronApi {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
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

/** 跳过 24h 节流强制重下图片；失败返回 null */
export const uniRefreshImage = (universityId: string): Promise<UniversityImage | null> =>
  invokeTyped<UniversityImage | null>('uni:refreshImage', { universityId })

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

// ===== V3 · 学期 term:*（2 个）=====

/** 读取学期设置（默认 2026-09-07 / 18 周） */
export const termGet = (): Promise<TermSettings> => invokeTyped<TermSettings>('term:get')

/** 保存学期设置（校验日期合法、1 <= weeks <= 30） */
export const termSet = (startDate: string, weeks: number): Promise<TermSettings> =>
  invokeTyped<TermSettings>('term:set', { startDate, weeks })

// ===== V3 第二批 · 开机自启 app:*（2 个，系统级）=====

/** 读取开机自启状态（以操作系统实际设置为准） */
export const appGetAutoLaunch = (): Promise<boolean> => invokeTyped<boolean>('app:getAutoLaunch')

/** 设置开机自启；返回设置后的实际状态 */
export const appSetAutoLaunch = (enabled: boolean): Promise<boolean> =>
  invokeTyped<boolean>('app:setAutoLaunch', { enabled })

// ===== V3 · 窗口控制 win:*（4 个；自绘标题栏用）=====

/** 最小化主窗口 */
export const winMinimize = (): Promise<void> => invokeTyped<void>('win:minimize')

/** 最大化 / 还原切换；返回切换后的 isMaximized */
export const winToggleMaximize = (): Promise<boolean> => invokeTyped<boolean>('win:toggleMaximize')

/** 关闭主窗口（走 close→托盘逻辑；绝不等价于退出应用） */
export const winClose = (): Promise<void> => invokeTyped<void>('win:close')

/** 查询当前最大化状态（初始同步用） */
export const winIsMaximized = (): Promise<boolean> => invokeTyped<boolean>('win:isMaximized')

// ===== V3 · UI 偏好 ui:*（2 个；独立 ui-prefs.json）=====

/** 读取 UI 偏好（外观 / 滑块 / 背景图） */
export const uiGetPrefs = (): Promise<UiPrefs> => invokeTyped<UiPrefs>('ui:getPrefs')

/** 保存 UI 偏好（部分更新；返回实际写入值） */
export const uiSetPrefs = (partial: Partial<UiPrefs>): Promise<UiPrefs> =>
  invokeTyped<UiPrefs>('ui:setPrefs', partial)

/** 订阅窗口最大化状态变化（M→R）：win:maximizedChanged → boolean */
export function onWindowMaximizedChanged(callback: (isMaximized: boolean) => void): () => void {
  return api().on('win:maximizedChanged', (payload) => callback(Boolean(payload)))
}

/** 订阅院校数据变更（M→R）：pin / 取消 / 导入库 / 图片更新 → 重新 uniToday 并换肤 */
export function onUniUpdated(callback: (payload: { reason: 'pin' | 'unpin' | 'library' | 'image' }) => void): () => void {
  return api().on('uni:updated', (payload) => {
    const p = payload as { reason?: 'pin' | 'unpin' | 'library' | 'image' }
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
