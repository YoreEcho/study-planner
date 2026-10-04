/**
 * IPC 注册（架构 §1.4：22 通道 + V2 增量 6 通道 = 28）
 * 全部 R→M invoke 通道统一 try-catch，失败 throw new Error(中文消息)
 * 依赖注入：store / scheduler / OCR 路径由 main.ts 传入
 * V2 增量：ocr:progress(M→R 事件) / ocr:cancel / app:importImage / fav:list / fav:add / fav:remove
 */
import fs from 'node:fs'
import path from 'node:path'
import { app, dialog, ipcMain, shell } from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent, OpenDialogOptions } from 'electron'
import type {
  CourseEntry,
  CropperLaunchResult,
  CropperPathInfo,
  DisciplineCatalog,
  DisciplineSnapshot,
  DisciplineSwitchResult,
  HolidayKind,
  HolidaySnapshot,
  ImageImportResult,
  ImportantDay,
  NewUniversityInput,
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
  UniversityCustomImages,
  Weekday
} from '../src/types'
import type { StoreService } from './store'
import { MAX_TERM_WEEKS, MIN_TERM_WEEKS, isDeletable, normalizeTheme, readSeedUniversityIds } from './store'
import { isValidDateStr, todayStr } from '../src/lib/dateUtils'
import { parseByExt, type OcrRouteOptions } from './parser'
import type { TesseractRuntimePaths } from './main'
import { getAutoLaunch, setAutoLaunch } from './autoLaunch'
import { cancelOcr } from './parser/imageParser'
import { extract } from './ruleEngine'
import { parseCourseTable } from './courseTableParser'
import {
  buildTodayUniversity,
  getDisciplineSnapshot,
  isPinDuration,
  loadLibrary,
  pinUniversity,
  switchDiscipline,
  switchToNextUniversity,
  unpinUniversity
} from './universityService'
import { scanUserImages } from './universityImage'
import { advancePhotoIndex } from './photoCarousel'
import { readUiPrefs, writeUiPrefs } from './uiPrefs'
import {
  CROPPER_DIR_NAME,
  CROPPER_ENTRY,
  launchCropper,
  looksLikeCropperDir,
  pickCropperDir,
  resolveCropperDir
} from './cropper'

/** uni:updated 事件的触发原因（V4：'discipline' = 切换专业导致院校库整体换掉） */
export type UniUpdatedReason = 'pin' | 'unpin' | 'library' | 'image' | 'discipline'

/** 校验非空字符串参数 */
function requireString(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`参数 ${name} 不能为空`)
  return v
}

/** 校验对象参数 */
function requireObject<T>(v: unknown, name: string): T {
  if (v === null || v === undefined || typeof v !== 'object' || Array.isArray(v)) {
    throw new Error(`参数 ${name} 必须为对象`)
  }
  return v as T
}

/** 校验 PlanInput 必填字段 */
function validatePlanInput(input: PlanInput): void {
  requireString(input.title, '标题')
  if (input.repeat !== 'weekly' && input.repeat !== 'once') throw new Error('repeat 必须为 weekly 或 once')
  if (!/^\d{2}:\d{2}$/.test(input.startTime ?? '')) throw new Error('startTime 必须为 HH:mm 格式')
  if (!/^\d{2}:\d{2}$/.test(input.endTime ?? '')) throw new Error('endTime 必须为 HH:mm 格式')
  if (input.repeat === 'weekly' && (input.weekday == null || input.weekday < 1 || input.weekday > 7)) {
    throw new Error('每周重复条目必须指定星期（1-7）')
  }
  if (input.repeat === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(input.specificDate ?? '')) {
    throw new Error('单次条目必须指定日期（YYYY-MM-DD）')
  }
}

export interface IpcDeps {
  store: StoreService
  getMainWindow: () => BrowserWindow | null
  getReminderWindow: () => BrowserWindow | null
  /**
   * V4.1 阶段 1：桌面挂件单例获取器。
   * `show=true` 确保窗口存在并显示（首次调用时懒建），`show=false` 只确保存在。
   * 由 main.ts 注入以复用其单例与右下角定位逻辑，避免 ipc ↔ main 循环依赖。
   */
  ensureWidgetWindow: (show: boolean) => BrowserWindow | null
  /**
   * V4.1 阶段 4：挂件窗口操作（位置记忆/ 折叠 / 输入态 focusable / 重置位置 / 打开设置页）。
   * 窗口机制一律留在 main.ts，本文件只做通道转发，避免 ipc ↔ main 循环依赖。
   */
  widgetOps: {
    saveBounds: () => void
    setCollapsed: (collapsed: boolean) => void
    setInputMode: (enabled: boolean) => void
    resetPos: () => void
    /**
     * 唤起主窗口。`target` 决定落点：
     *  - `'settings'` 打开设置页（挂件头部 ⚙ 按钮）
     *  - `'main'` 关掉设置页并回到今日主页（挂件底栏「主界面」按钮）
     */
    openSettings: (target?: 'settings' | 'main') => void
    /**
     * 把窗口高度贴合渲染层实测的内容高度。
     * @param contentH 实测内容自然高度（CSS px，未乘 zoom）；缺省时主进程沿用上次实测值
     */
    autoFit: (contentH?: number) => void
  }
  /** V2：tessdata 目录（dev=assets/tessdata；prod=resources/tessdata） */
  getTessdataPath: () => string
  /** V2：tesseract worker/core 打包态真实路径（asar.unpacked） */
  getTesseractRuntimePaths: () => TesseractRuntimePaths
}

export function registerIpcHandlers(deps: IpcDeps): void {
  const { store, getMainWindow, getReminderWindow, ensureWidgetWindow, widgetOps } = deps

  // ===== V2 OCR 进度事件（M→R：ocr:progress，主进程节流 ≤10 次/秒）=====
  const OCR_THROTTLE_MS = 100
  let lastOcrSentAt = 0

  /** V3：院校数据变更 → 通知渲染层重新 uni:today() 并换肤 */
  function sendUniUpdated(reason: UniUpdatedReason): void {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('uni:updated', { reason })
    }
  }

  function sendOcrProgress(event: OcrProgressEvent): void {
    const now = Date.now()
    if (event.stage === 'recognize' && now - lastOcrSentAt < OCR_THROTTLE_MS) return
    lastOcrSentAt = now
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('ocr:progress', event)
    }
  }

  /** 图片文件 → OCR 路由参数（taskId + 节流进度事件） */
  function makeOcrRouteOptions(taskId: string): OcrRouteOptions {
    const runtimePaths = deps.getTesseractRuntimePaths()
    return {
      langPath: deps.getTessdataPath(),
      workerPath: runtimePaths.workerPath,
      corePath: runtimePaths.corePath,
      taskId,
      onOcrProgress: (event) => sendOcrProgress(event)
    }
  }

  /** 统一注册（自动 try-catch → throw new Error(中文消息)） */
  function handle<TArgs extends unknown[], TResult>(
    channel: string,
    handler: (...args: TArgs) => TResult
  ): void {
    ipcMain.handle(channel, async (_event: IpcMainInvokeEvent, ...args: unknown[]) => {
      try {
        return await handler(...(args as TArgs))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[ipc] ${channel} failed:`, message)
        throw new Error(message)
      }
    })
  }

  // ===== plan（5 个）=====
  handle('plan:list', (): PlanEntry[] => store.readPlans())

  handle('plan:create', (raw: unknown): PlanEntry => {
    const input = requireObject<PlanInput>(raw, 'PlanInput')
    validatePlanInput(input)
    const now = new Date().toISOString()
    const entry: PlanEntry = {
      ...input,
      source: input.source ?? 'manual',
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now
    }
    const plans = store.readPlans()
    plans.push(entry)
    store.writePlans(plans)
    return entry
  })

  handle('plan:update', (raw: unknown): PlanEntry => {
    const entry = requireObject<PlanEntry>(raw, 'PlanEntry')
    requireString(entry.id, 'id')
    validatePlanInput(entry)
    const plans = store.readPlans()
    const idx = plans.findIndex((p) => p.id === entry.id)
    if (idx < 0) throw new Error(`条目不存在（id=${entry.id}）`)
    const updated: PlanEntry = { ...entry, updatedAt: new Date().toISOString() }
    plans[idx] = updated
    store.writePlans(plans)
    return updated
  })

  handle('plan:delete', (raw: unknown): { ok: true } => {
    const { id } = requireObject<{ id: string }>(raw, 'id')
    const plans = store.readPlans()
    const idx = plans.findIndex((p) => p.id === id)
    if (idx < 0) throw new Error(`条目不存在（id=${id}）`)
    plans.splice(idx, 1)
    store.writePlans(plans)
    return { ok: true }
  })

  handle('plan:bulkCreate', (raw: unknown): PlanEntry[] => {
    const inputs = raw as PlanInput[]
    if (!Array.isArray(inputs)) throw new Error('参数必须为 PlanInput 数组')
    const now = new Date().toISOString()
    const created: PlanEntry[] = []
    const plans = store.readPlans()
    for (const input of inputs) {
      validatePlanInput(input)
      const entry: PlanEntry = {
        ...input,
        source: input.source ?? 'doc-import',
        id: crypto.randomUUID(),
        createdAt: now,
        updatedAt: now
      }
      plans.push(entry)
      created.push(entry)
    }
    store.writePlans(plans)
    return created
  })

  // ===== course（3 个）=====
  handle('course:list', (): CourseEntry[] => store.readCourses())

  handle('course:replaceAll', (raw: unknown): CourseEntry[] => {
    const entries = raw as CourseEntry[]
    if (!Array.isArray(entries)) throw new Error('参数必须为 CourseEntry 数组')
    const now = new Date().toISOString()
    const normalized = entries.map((e) => ({
      ...e,
      id: e.id || crypto.randomUUID(),
      createdAt: e.createdAt || now,
      updatedAt: now
    }))
    store.writeCourses(normalized)
    return normalized
  })

  handle('course:delete', (raw: unknown): { ok: true } => {
    const { id } = requireObject<{ id: string }>(raw, 'id')
    const courses = store.readCourses()
    const idx = courses.findIndex((c) => c.id === id)
    if (idx < 0) throw new Error(`课表条目不存在（id=${id}）`)
    courses.splice(idx, 1)
    store.writeCourses(courses)
    return { ok: true }
  })

  // ===== days（4 个）=====
  handle('days:list', (): ImportantDay[] => store.readDays())

  handle('days:create', (raw: unknown): ImportantDay => {
    const input = requireObject<Omit<ImportantDay, 'id' | 'createdAt'>>(raw, 'ImportantDay')
    requireString(input.name, '名称')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date ?? '')) throw new Error('日期必须为 YYYY-MM-DD 格式')
    const day: ImportantDay = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      date: input.date,
      repeatYearly: Boolean(input.repeatYearly),
      createdAt: new Date().toISOString()
    }
    const days = store.readDays()
    days.push(day)
    store.writeDays(days)
    return day
  })

  handle('days:update', (raw: unknown): ImportantDay => {
    const day = requireObject<ImportantDay>(raw, 'ImportantDay')
    requireString(day.id, 'id')
    requireString(day.name, '名称')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date ?? '')) throw new Error('日期必须为 YYYY-MM-DD 格式')
    const days = store.readDays()
    const idx = days.findIndex((d) => d.id === day.id)
    if (idx < 0) throw new Error(`重要日子不存在（id=${day.id}）`)
    days[idx] = { ...day }
    store.writeDays(days)
    return day
  })

  handle('days:delete', (raw: unknown): { ok: true } => {
    const { id } = requireObject<{ id: string }>(raw, 'id')
    const days = store.readDays()
    const idx = days.findIndex((d) => d.id === id)
    if (idx < 0) throw new Error(`重要日子不存在（id=${id}）`)
    days.splice(idx, 1)
    store.writeDays(days)
    return { ok: true }
  })

  // ===== settings（2 个）=====
  handle('settings:get', (): Settings => store.readSettings())

  handle('settings:set', (raw: unknown): Settings => {
    const partial = requireObject<Partial<Settings>>(raw, 'Settings')
    const current = store.readSettings()
    // 浅合并；periodTimes 整体替换；theme 整体替换（V2：前端合并后整传，避免嵌套 Partial 合并歧义）
    const merged: Settings = {
      remindAdvanceMinutes:
        typeof partial.remindAdvanceMinutes === 'number' && Number.isFinite(partial.remindAdvanceMinutes)
          ? Math.round(Math.min(120, Math.max(0, partial.remindAdvanceMinutes)) / 5) * 5
          : current.remindAdvanceMinutes,
      soundEnabled: typeof partial.soundEnabled === 'boolean' ? partial.soundEnabled : current.soundEnabled,
      soundId:
        partial.soundId === 'ding' ||
        partial.soundId === 'bell' ||
        partial.soundId === 'chime' ||
        partial.soundId === 'sunrise' ||
        partial.soundId === 'harp' ||
        partial.soundId === 'marimba' ||
        partial.soundId === 'glass' ||
        partial.soundId === 'warm'
          ? partial.soundId
          : current.soundId,
      trayEnabled: typeof partial.trayEnabled === 'boolean' ? partial.trayEnabled : current.trayEnabled,
      periodTimes: Array.isArray(partial.periodTimes) ? partial.periodTimes : current.periodTimes,
      theme: partial.theme !== undefined ? normalizeTheme(partial.theme) : current.theme
    }
    store.writeSettings(merged)
    return merged
  })

  // ===== import（2 个；V2 起支持 jpg/jpeg/png → OCR）=====
  handle('import:extractDoc', async (raw: unknown) => {
    const { filePath } = requireObject<{ filePath: string }>(raw, 'filePath')
    requireString(filePath, 'filePath')
    const sourceFile = filePath.split(/[\\/]/).pop() ?? filePath
    const isImage = /\.(jpe?g|png)$/i.test(filePath)
    const taskId = crypto.randomUUID()
    const content = await parseByExt(filePath, isImage ? makeOcrRouteOptions(taskId) : undefined)
    if (isImage) sendOcrProgress({ taskId, stage: 'done', progress: 1, message: 'OCR 完成' })
    // pdf 无文本层（扫描件）→ 明确提示
    if (content.kind === 'pdf' && content.textLines.length === 0) {
      throw new Error('该 PDF 无文本层（可能为扫描件），请对页面截图后使用图片导入')
    }
    // 图片 OCR 无文字 → 明确提示
    if (content.kind === 'image' && content.textLines.length === 0) {
      throw new Error('未能从图片中识别出文字（可能为空白图片或清晰度不足），请更换更清晰的截图')
    }
    // docx：段落行 + 表格行（拼接）都参与规则引擎
    const lines: string[] = [...content.textLines]
    for (const table of content.tables) {
      for (const row of table) {
        const line = row.join(' ').replace(/\s+/g, ' ').trim()
        if (line) lines.push(line)
      }
    }
    const settings = store.readSettings()
    return extract(lines, settings.periodTimes, sourceFile)
  })

  handle('import:parseCourseTable', async (raw: unknown) => {
    const { filePath } = requireObject<{ filePath: string }>(raw, 'filePath')
    requireString(filePath, 'filePath')
    const sourceFile = filePath.split(/[\\/]/).pop() ?? filePath
    const isImage = /\.(jpe?g|png)$/i.test(filePath)
    const taskId = crypto.randomUUID()
    const content = await parseByExt(filePath, isImage ? makeOcrRouteOptions(taskId) : undefined)
    if (isImage) sendOcrProgress({ taskId, stage: 'done', progress: 1, message: 'OCR 完成' })
    const settings = store.readSettings()

    if (content.kind === 'pdf') {
      if (content.textLines.length === 0) {
        throw new Error('该 PDF 无文本层（可能为扫描件），请对页面截图后使用图片导入')
      }
      // pdf 降级为逐行规则匹配（置信度上限 0.7）
      const result = extract(content.textLines, settings.periodTimes, sourceFile)
      const entries: CourseEntry[] = []
      const now = new Date().toISOString()
      const warnings = ['PDF 文本已降级为逐行规则匹配（置信度上限 0.7），请仔细校对', ...result.unrecognized.map((u) => `未识别：${u.sourceLine.slice(0, 30)}（${u.reason}）`)]
      for (const item of result.items) {
        if (item.kind !== 'weekly' || item.weekday == null || !item.startTime || !item.endTime) continue
        entries.push({
          id: crypto.randomUUID(),
          weekday: item.weekday,
          periodRaw: undefined, // 文本行（PDF）解析路径无法还原「第X节」原文，时间来自节次映射
          startTime: item.startTime,
          endTime: item.endTime,
          courseName: item.title,
          location: item.location,
          teacher: undefined,
          weeksRaw: item.weeksRaw,
          createdAt: now,
          updatedAt: now
        })
      }
      return { entries, warnings, sourceFile }
    }

    // V2：图片 OCR 文本无网格结构 → 自动降级规则引擎行匹配（P1/P3）并附固定 warning
    const isImageContent = content.kind === 'image'

    // docx：全部表格逐一尝试；xlsx：全部 sheet 逐一尝试；image：无表格
    const tables: string[][][] = content.kind === 'docx' ? content.tables : content.tables
    const warnings: string[] = []
    const entries: CourseEntry[] = []
    if (isImageContent) {
      warnings.push('图片课表按文本行解析，无表格结构')
    }

    if (tables.length === 0) {
      // docx 无表格 / 图片 OCR → 文本行降级规则引擎
      const result = extract(content.textLines, settings.periodTimes, sourceFile)
      const now = new Date().toISOString()
      for (const item of result.items) {
        if (item.kind !== 'weekly' || item.weekday == null || !item.startTime || !item.endTime) continue
        entries.push({
          id: crypto.randomUUID(),
          weekday: item.weekday,
          periodRaw: undefined,
          startTime: item.startTime,
          endTime: item.endTime,
          courseName: item.title,
          location: item.location,
          teacher: undefined,
          weeksRaw: item.weeksRaw,
          createdAt: now,
          updatedAt: now
        })
      }
      warnings.push('未识别到表格，已按文本行规则匹配（低置信），请仔细校对')
      return { entries, warnings, sourceFile }
    }

    // 取识别出条目最多的表格结果（教务导出可能含说明表）
    let bestEntries: CourseEntry[] = []
    for (const table of tables) {
      const result = parseCourseTable(table, settings.periodTimes, sourceFile)
      if (result.layout !== 'unknown' && result.entries.length > bestEntries.length) {
        bestEntries = result.entries
        warnings.length = 0
        warnings.push(...result.warnings)
      }
    }
    if (bestEntries.length === 0) {
      // 全部表格无法结构化解析 → 文本行降级
      const result = extract(content.textLines, settings.periodTimes, sourceFile)
      const now = new Date().toISOString()
      for (const item of result.items) {
        if (item.kind !== 'weekly' || item.weekday == null || !item.startTime || !item.endTime) continue
        entries.push({
          id: crypto.randomUUID(),
          weekday: item.weekday,
          periodRaw: undefined,
          startTime: item.startTime,
          endTime: item.endTime,
          courseName: item.title,
          location: item.location,
          teacher: undefined,
          weeksRaw: item.weeksRaw,
          createdAt: now,
          updatedAt: now
        })
      }
      warnings.push('表格无法结构化解析，已降级为逐行规则匹配（低置信），请仔细校对')
      return { entries, warnings, sourceFile }
    }

    return { entries: bestEntries, warnings, sourceFile }
  })

  // ===== app（2 个）=====
  handle('app:selectFile', async (raw: unknown): Promise<SelectFileResult> => {
    const params = requireObject<{ filters?: { name: string; extensions: string[] }[] }>(raw ?? {}, 'filters')
    const filters = Array.isArray(params.filters)
      ? params.filters
      : [{ name: '支持的文档', extensions: ['docx', 'xlsx', 'pdf'] }]
    const win = getMainWindow()
    const options: OpenDialogOptions = {
      title: '选择文件',
      properties: ['openFile'],
      filters
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { canceled: true }
    return { canceled: false, filePath: result.filePaths[0] }
  })

  handle('app:openUserDataFolder', async (): Promise<void> => {
    const dir = store.getDataDir()
    const err = await shell.openPath(dir)
    if (err) throw new Error(`无法打开存储目录：${err}`)
  })

  /**
   * V3.3：打开用户自定义院校图片目录（userData/uni-images/，不存在则创建）。
   * 返回目录绝对路径；用户把 <universityId>-emblem.<ext> / <universityId>-photo.<ext>
   * 放进去即可覆盖该校图片，无需重启。
   */
  handle('app:openUniImagesFolder', async (): Promise<string> => {
    const dir = store.ensureUniImagesDir()
    const err = await shell.openPath(dir)
    if (err) throw new Error(`无法打开自定义图片目录：${err}`)
    return dir
  })

  // ===== V3.4：院校图片裁切工具（外部 Electron 应用；默认路径 + 手动指定并长期记住）=====

  /**
   * 当前解析到的裁切工具目录（供设置页显示「当前指向 / 未找到」）。
   * 只读，不产生副作用。
   */
  handle('cropper:getPath', (): CropperPathInfo =>
    resolveCropperDir({ prefPath: readUiPrefs().cropperPath })
  )

  /**
   * 手动指定裁切工具目录（只选文件夹）。
   * 选中且含 main.js → 写入 ui-prefs 长期记住；取消 → 原样返回当前解析结果。
   */
  handle('cropper:pickPath', async (): Promise<CropperPathInfo> => {
    const dir = await pickCropperDir(getMainWindow())
    if (!dir) return resolveCropperDir({ prefPath: readUiPrefs().cropperPath })
    if (!looksLikeCropperDir(dir)) {
      throw new Error(`该目录下没有 ${CROPPER_ENTRY} 或裁切工具的 exe，请选择 ${CROPPER_DIR_NAME} 文件夹`)
    }
    // ★ writeUiPrefs 是整对象 + 归一化写（不是 patch）—— 必须先展开当前值
    writeUiPrefs({ ...readUiPrefs(), cropperPath: dir })
    return resolveCropperDir({ prefPath: dir })
  })

  /**
   * 启动裁切工具。dir 非空时优先使用（并长期记住）。
   * 重复点击不会开第二个窗口：由 cropper 侧单实例锁把已有窗口带到前台。
   */
  handle('cropper:launch', (raw: unknown): CropperLaunchResult => {
    const payload = raw && typeof raw === 'object' ? (raw as { dir?: unknown }) : {}
    const dir = typeof payload.dir === 'string' && payload.dir.trim() !== '' ? payload.dir.trim() : null
    return launchCropper(dir, {
      prefPath: readUiPrefs().cropperPath,
      remember: (p) => writeUiPrefs({ ...readUiPrefs(), cropperPath: p })
    })
  })

  // ===== V3 第二批：开机自启（2 个；系统级状态，不入 settings.json）=====

  /** 读取开机自启状态（以操作系统实际设置为准） */
  handle('app:getAutoLaunch', (): boolean => getAutoLaunch())

  /** 设置开机自启；返回设置后的实际状态 */
  handle('app:setAutoLaunch', (raw: unknown): boolean => {
    const { enabled } = requireObject<{ enabled: boolean }>(raw, 'enabled')
    if (typeof enabled !== 'boolean') throw new Error('enabled 必须为布尔值')
    return setAutoLaunch(enabled)
  })

  // ===== V2：ocr:cancel（1 个；taskId 语义校验，取消当前 OCR worker）=====
  handle('ocr:cancel', (raw: unknown): { ok: true } => {
    const { taskId } = requireObject<{ taskId: string }>(raw, 'taskId')
    requireString(taskId, 'taskId')
    cancelOcr()
    return { ok: true }
  })

  // ===== V2：app:importImage（1 个；选择图片复制进 userData/theme/，零静默覆盖）=====
  handle('app:importImage', async (raw: unknown): Promise<ImageImportResult> => {
    const { kind } = requireObject<{ kind: 'bg' | 'logo' }>(raw, 'kind')
    if (kind !== 'bg' && kind !== 'logo') throw new Error('kind 必须为 bg 或 logo')
    const win = getMainWindow()
    const options: OpenDialogOptions = {
      title: kind === 'bg' ? '选择背景图片' : '选择校徽图片',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png'] }]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { canceled: true }
    const src = result.filePaths[0]
    const ext = path.extname(src).toLowerCase()
    if (!/\.(jpe?g|png)$/.test(ext)) return { canceled: false, error: '仅支持 jpg / jpeg / png 图片' }
    const themeDir = path.join(store.getDataDir(), 'theme')
    fs.mkdirSync(themeDir, { recursive: true })
    // 零静默覆盖：目标名冲突（同毫秒）→ 追加随机后缀重试
    let fileName = `${kind}-${Date.now()}${ext}`
    let dest = path.join(themeDir, fileName)
    while (fs.existsSync(dest)) {
      fileName = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`
      dest = path.join(themeDir, fileName)
    }
    fs.copyFileSync(src, dest)
    return { canceled: false, savedPath: dest }
  })

  // ===== V2：favorites（3 个；返回全量 quoteId 列表）=====
  handle('fav:list', (): number[] => store.readFavorites().map((f) => f.quoteId))

  handle('fav:add', (raw: unknown): number[] => {
    const { quoteId } = requireObject<{ quoteId: number }>(raw, 'quoteId')
    if (typeof quoteId !== 'number' || !Number.isInteger(quoteId) || quoteId <= 0) {
      throw new Error('quoteId 必须为正整数')
    }
    return store.addFavorite(quoteId).map((f) => f.quoteId)
  })

  handle('fav:remove', (raw: unknown): number[] => {
    const { quoteId } = requireObject<{ quoteId: number }>(raw, 'quoteId')
    if (typeof quoteId !== 'number' || !Number.isInteger(quoteId) || quoteId <= 0) {
      throw new Error('quoteId 必须为正整数')
    }
    return store.removeFavorite(quoteId).map((f) => f.quoteId)
  })

  // ===== reminder（2 个 R→M）=====
  handle('reminder:close', (raw: unknown): void => {
    // 校验 payloadId 存在（语义校验，实际只需关闭小窗）
    requireObject<{ payloadId: string }>(raw, 'payloadId')
    const win = getReminderWindow()
    if (win && !win.isDestroyed()) win.hide()
  })

  handle('reminder:focusEntry', (raw: unknown): void => {
    const { entryId } = requireObject<{ entryId: string }>(raw, 'entryId')
    requireString(entryId, 'entryId')
    const main = getMainWindow()
    if (main && !main.isDestroyed()) {
      main.show()
      main.focus()
      // 转发给主窗口渲染层：切换今日视图并高亮定位条目
      main.webContents.send('app:activateEntry', { entryId })
    }
    // 小窗随后关闭
    const reminder = getReminderWindow()
    if (reminder && !reminder.isDestroyed()) reminder.hide()
  })

  // ===== V4.1 阶段 1 · 桌面挂件 widget:*（3 个 R→M）=====
  // 阶段 1 只为验证「透明 + 拖动 + 缩放」可行性，业务内容与右键菜单留到阶段 2/4。
  // 窗口单例由 main.ts 的 ensureWidgetWindow 保证（首次懒建，之后只 hide/show）。

  handle('widget:show', (): void => {
    ensureWidgetWindow(true)
  })

  handle('widget:hide', (): void => {
    // 只在已存在时 hide；不存在则什么都不做（不为此触发懒建）
    const win = ensureWidgetWindow(false)
    if (win && !win.isDestroyed()) win.hide()
  })

  /** 返回切换后的可见性，便于调用方确认结果 */
  handle('widget:toggle', (): boolean => {
    const win = ensureWidgetWindow(false)
    if (!win || win.isDestroyed()) {
      ensureWidgetWindow(true)
      return true
    }
    if (win.isVisible()) {
      win.hide()
      return false
    }
    ensureWidgetWindow(true)
    return true
  })

  // ===== V4.1 阶段 2~4 · 桌面挂件位置记忆 / 交互 / 入口（6 个 R→M）=====

  /**
   * 保存拖动或缩放后的位置尺寸。
   * 由渲染层在 window 空闲时调用一次即可（主进程侧也挂了 moved/resized 兜底落盘，
   * 本通道用于「渲染层主动上报」场景，例如折叠导致的高度变化后立即对齐磁盘值）。
   */
  handle('widget:saveBounds', (): void => {
    widgetOps.saveBounds()
  })

  /** 折叠 / 展开：主进程换 minHeight 档位 + setBounds + 落盘 widgetCollapsed */
  handle('widget:setCollapsed', (raw: unknown): void => {
    const { collapsed } = requireObject<{ collapsed: boolean }>(raw, 'collapsed')
    widgetOps.setCollapsed(Boolean(collapsed))
  })

  /**
   * ★ 冲突②：`focusable:false` 的窗内<input> 拿不到键盘输入，
   *   故展开快捷添加输入态时必须临时放开并focus()，收起后立刻复原。
   */
  handle('widget:setInputMode', (raw: unknown): void => {
    const { enabled } = requireObject<{ enabled: boolean }>(raw, 'enabled')
    widgetOps.setInputMode(Boolean(enabled))
  })

  /**
   * 唤起主窗口。`target` 决定落点：
   *  - `'settings'` 打开设置页（挂件头部 ⚙ 按钮）
   *  - `'main'` 关掉设置页并回到今日主页（挂件底栏「主界面」按钮）
   *
   * ★ V4.3 新增 'main'：原先底栏那个「主界面」按钮调的就是本通道且不带参，
   *   于是打开的是设置页 —— 用户反馈「主界面打开是设置界面，不是主界面」。
   */
  handle('widget:openSettings', (_e, raw): void => {
    const { target } = requireObject<{ target?: string }>(raw, 'target')
    widgetOps.openSettings(target === 'main' ? 'main' : 'settings')
  })

  /** 设置页「重置位置」→ 清空持久化坐标并回落到视觉稿默认位置 */
  handle('widget:resetPos', (): void => {
    widgetOps.resetPos()
  })

  /**
   * 阶段 3 刷新机制：主界面数据变更时调用 → 主进程向挂件广播 `widget:refresh`。
   * 挂件侧订阅后重拉数据。**平时零开销**（无轮询），也不需要主进程常驻定时器。
   */
  handle('widget:notifyRefresh', (): void => {
    const win = ensureWidgetWindow(false)
    if (win && !win.isDestroyed() && win.webContents) {
      win.webContents.send('widget:refresh')
    }
  })

  /**
   * 把窗口高度贴合内容（三个模块都关掉时不留一大块空白）。
   *
   * ★ 高度由**渲染层实测**后随参数传上来（contentH，CSS px）：
   *   主进程按 getZoomFactor() 换算成窗口高度再 setContentSize。
   *   旧实现是主进程用「模块数线性插值」猜一个高度（420/313.67/207.33/101），
   *   而 420 是视觉稿的「建议尺寸」而非实测内容高 → 内容超出即被裁掉（N1）。
   */
  handle('widget:autoFit', (raw: unknown): void => {
    // 参数可缺失（老调用方不传），故按 unknown 接住后自行判断
    const params = (raw && typeof raw === 'object' ? raw : {}) as { contentH?: unknown }
    const contentH = typeof params.contentH === 'number' ? params.contentH : undefined
    widgetOps.autoFit(contentH)
  })

  // ===== V3 · uni:*（8 个）=====

  /** 主界面唯一入口：轮换 / pin / 到期 / 徽章 / 图片 / 明日院校一次算完 */
  handle('uni:today', async (raw: unknown): Promise<TodayUniversity> => {
    const code = store.readCurrentDisciplineCode()
    const params = (raw && typeof raw === 'object' ? raw : {}) as { dateStr?: string }
    const dateStr = typeof params.dateStr === 'string' && isValidDateStr(params.dateStr) ? params.dateStr : todayStr()
    return await buildTodayUniversity(store, dateStr, code)
  })

  /**
   * 设置页院校库数据源（当前专业全库，含 inRotation=false）
   *
   * V4.1：逐条注入**瞬态**字段 `deletable`，供设置页决定是否渲染删除按钮。
   * ⚠️ 必须 map 出新对象、绝不原地 mutate —— `applyBrandOverrides` 在无覆盖时
   *   会返回原引用，就地改会污染 store 缓存的对象并可能被写盘。
   */
  handle('uni:list', (): University[] => {
    const code = store.readCurrentDisciplineCode()
    const list = loadLibrary(store, code).universities
    const seedIds = readSeedUniversityIds(code)
    return list.map((u) => ({ ...u, deletable: isDeletable(u, seedIds) }))
  })

  /**
   * 「所在学校」下拉的选项来源：**四专业院校库并集的校名**（已去重）。
   *
   * 需求：「新用户选学校时包含现在四专业所有学校，并且按照拼音顺序排序」。
   * 排序不在这里做 —— 排序是纯函数 `buildSchoolOptions` 的职责（渲染层），
   * 这里只负责「把四个专业的校名取齐」，避免同一份排序逻辑散落两处。
   *
   * ★ 为什么必须开新通道而不能复用 `uni:list`：uni:list 硬编码
   *   `readCurrentDisciplineCode()`，只能拿到当前专业；`disc:list` 只返回专业目录元信息
   *   （code / name / enabled），**不含院校**。渲染层没有任何既有通道能读到其它三个专业的院校库。
   * ★ 为什么返回 `string[]` 而不是 `University[]`：跨专业同一所学校（如「北京邮电大学」
   *   同时在 0810 与 0839）的 `id` 不同，返回整个 University 会让调用方误以为是两所不同的学校；
   *   而「所在学校」只按**校名**匹配 `holidays-cn.json` 的 `schoolLayer.school`，只需要名字。
   * ★ 去重按 `name`（不是 id），与buildSchoolOptions 的去重口径一致。
   */
  handle('uni:listAllNames', (): string[] => {
    const seen = new Set<string>()
    const names: string[] = []
    for (const d of store.readDisciplineCatalog().disciplines) {
      if (d?.enabled !== true) continue
      for (const u of loadLibrary(store, d.code).universities) {
        const name = typeof u?.name === 'string' ? u.name.trim() : ''
        if (name === '' || seen.has(name)) continue
        seen.add(name)
        names.push(name)
      }
    }
    return names
  })

  /** 导入 JSON 后整体替换（校验：非空数组、id 唯一、name 非空） */
  handle('uni:replaceAll', (raw: unknown): University[] => {
    const code = store.readCurrentDisciplineCode()
    const list = raw as University[]
    if (!Array.isArray(list)) throw new Error('参数必须为 University 数组')
    if (list.length === 0) throw new Error('院校库不能为空')
    const seen = new Set<string>()
    for (const u of list) {
      if (!u || typeof u !== 'object') throw new Error('院校数据存在非法条目')
      if (typeof u.id !== 'string' || u.id.trim() === '') throw new Error('院校 id 不能为空')
      if (seen.has(u.id)) throw new Error(`院校 id 重复：${u.id}`)
      seen.add(u.id)
      if (typeof u.name !== 'string' || u.name.trim() === '') throw new Error('院校名称不能为空')
    }
    store.writeUniversities(list, code)
    sendUniUpdated('library')
    return list
  })

  /** 选择本地 JSON 文件导入院校库 */
  handle('uni:importFile', async (): Promise<{ canceled: true } | { canceled: false; count: number }> => {
    const code = store.readCurrentDisciplineCode()
    const win = getMainWindow()
    const options: OpenDialogOptions = {
      title: '导入院校库 JSON',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { canceled: true }
    const filePath = result.filePaths[0]!
    let parsed: unknown
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as unknown
    } catch {
      throw new Error('院校库文件解析失败，请确认是合法 JSON')
    }
    const obj = parsed && typeof parsed === 'object' ? (parsed as { universities?: unknown }) : {}
    const list = Array.isArray(parsed) ? (parsed as University[]) : (obj.universities as University[])
    if (!Array.isArray(list) || list.length === 0) throw new Error('院校库文件未包含 universities 数组')
    const seen = new Set<string>()
    for (const u of list) {
      if (!u || typeof u !== 'object') throw new Error('院校数据存在非法条目')
      if (typeof u.id !== 'string' || u.id.trim() === '') throw new Error('院校 id 不能为空')
      if (seen.has(u.id)) throw new Error(`院校 id 重复：${u.id}`)
      seen.add(u.id)
      if (typeof u.name !== 'string' || u.name.trim() === '') throw new Error('院校名称不能为空')
    }
    store.writeUniversities(list, code)
    sendUniUpdated('library')
    return { canceled: false, count: list.length }
  })

  /** 手动设为当前（pin）；expiresOn 由本地日期 + 档位算出 */
  handle('uni:pin', (raw: unknown): PinState => {
    const code = store.readCurrentDisciplineCode()
    const params = requireObject<{ universityId: string; duration: PinDuration }>(raw, 'uni:pin 参数')
    requireString(params.universityId, 'universityId')
    if (!isPinDuration(params.duration)) throw new Error('锁定期档位必须为 1日 / 3日 / 一周 / 一月 / 永久')
    const pin = pinUniversity(store, params.universityId, params.duration, undefined, code)
    sendUniUpdated('pin')
    return pin
  })

  /** 取消锁定，立即恢复每日轮换 */
  handle('uni:unpin', (): PinState => {
    const pin = unpinUniversity(store, store.readCurrentDisciplineCode())
    sendUniUpdated('unpin')
    return pin
  })

  /**
   * 切换到轮换池中的下一所院校（V3.2 终审 C）
   * - 立即生效（顺序取下一所），当日保持（同日重启不回退）
   * - **不写 pin 锁定**：仅记录日作用域 dayPick，次日由 pickForDate 日期哈希自然恢复轮换
   * - 返回最新 TodayUniversity，渲染层直接换肤；snackbar 文案由渲染层给（「已切换到 X 大学」）
   */
  handle('uni:next', async (raw: unknown): Promise<TodayUniversity> => {
    const code = store.readCurrentDisciplineCode()
    const params = (raw && typeof raw === 'object' ? raw : {}) as { dateStr?: string }
    const dateStr =
      typeof params.dateStr === 'string' && isValidDateStr(params.dateStr) ? params.dateStr : undefined
    // 不广播 uni:updated —— 返回值已是最新 TodayUniversity，渲染层直接换肤，避免重复取图
    return await switchToNextUniversity(store, dateStr, code)
  })

  /**
   * 切换到「当前院校」的下一张用户上传背景（手动「刷新背景」按钮 + 自动轮播共用）。
   * - 读取该校自定义背景数量 count；count<=1 时 index 保持 0（切不动，属预期）
   * - 写 store.photoIndex[universityId] = (cur+1) % count，并广播 uni:updated('image')
   * - 返回 { index, count } 供渲染层提示「第 N / M 张」
   * - 绝不联网；该校无任何自定义背景时 count=0，index 复位为 0。
   */
  handle('uni:nextBackground', (raw: unknown): { index: number; count: number } => {
    const { universityId } = requireObject<{ universityId: string }>(raw, 'uni:nextBackground 参数')
    requireString(universityId, 'universityId')
    const result = advancePhotoIndex(store, universityId, store.readCurrentDisciplineCode())
    sendUniUpdated('image')
    return result
  })

  /** 系统浏览器打开外链；只放行 http / https */
  handle('uni:openLink', async (raw: unknown): Promise<void> => {
    const { url } = requireObject<{ url: string }>(raw, 'url')
    requireString(url, 'url')
    if (!/^https?:\/\//i.test(url.trim())) throw new Error('仅支持打开 http / https 链接')
    await shell.openExternal(url.trim())
  })

  /** 读取全部院校的手填配色覆盖（设置页回显手填值） */
  handle('uni:getBrandOverrides', (): UniversityBrandOverrides => store.readBrandOverrides(store.readCurrentDisciplineCode()))

  /**
   * 手填院校配色：primary / secondary 必须为 #RRGGBB 或 null。
   * 落盘于独立覆盖层 university-brand-overrides.json，绝不写入 universities.json。
   * 写后广播换肤，渲染层重新 uni:today() 取用新配色。
   */
  handle('uni:setBrandOverride', (raw: unknown): UniversityBrandOverrides => {
    const code = store.readCurrentDisciplineCode()
    const params = requireObject<{ universityId: string; primary?: string | null; secondary?: string | null }>(
      raw,
      'uni:setBrandOverride 参数'
    )
    requireString(params.universityId, 'universityId')
    const HEX = /^#[0-9a-fA-F]{6}$/
    for (const key of ['primary', 'secondary'] as const) {
      const v = params[key]
      if (v !== undefined && v !== null && (typeof v !== 'string' || !HEX.test(v))) {
        throw new Error(`${key} 必须为 #RRGGBB 格式或 null`)
      }
    }
    const next = store.writeBrandOverride(
      params.universityId,
      {
        primary: params.primary,
        secondary: params.secondary
      },
      code
    )
    sendUniUpdated('library')
    return next
  })

  /** 清除某校手填配色（回落到库内官方色）；写后广播换肤 */
  handle('uni:clearBrandOverride', (raw: unknown): UniversityBrandOverrides => {
    const { universityId } = requireObject<{ universityId: string }>(raw, 'uni:clearBrandOverride 参数')
    requireString(universityId, 'universityId')
    const next = store.clearBrandOverride(universityId, store.readCurrentDisciplineCode())
    sendUniUpdated('library')
    return next
  })

  /**
   * V3.3：重新扫描用户自定义院校图片（userData/uni-images/）并广播换肤。
   * 用户在自定义目录放好/删除图片后调用即可立即生效（无需重启）：
   * 广播 uni:updated → 主界面重新 uni:today() → ensureImage 走到「⓿ 用户自定义图」分支。
   * 返回各院校两类图命中的文件名，供设置页显示「已自定义」状态。
   */
  handle('uni:reloadImages', (): UniversityCustomImages => {
    const ids = loadLibrary(store, store.readCurrentDisciplineCode()).universities.map((u) => u.id)
    sendUniUpdated('image')
    return scanUserImages(store, ids)
  })

  /**
   * V3.4：新增一所院校 → 写入**当前专业**的用户库 universities-<code>.json。
   *
   * ★ id 冲突不报错：自动加 -2 / -3 后缀，最终 id 随返回值回给界面明说。
   * ★ 新增院校默认 inRotation=false —— 不能让"加了一所院校"就把每日轮换整体打乱。
   * ★ 写库后广播 'library'：院校库表格、今日院校、以及**裁切工具下次刷新**都会看到它。
   */
  handle('uni:addUniversity', (raw: unknown): University => {
    const code = store.readCurrentDisciplineCode()
    const input = requireObject<NewUniversityInput>(raw, 'uni:addUniversity 参数')
    const university = store.addUniversity(input, code)
    sendUniUpdated('library')
    return university
  })

  /**
   * V4.1：切换某所院校是否参与每日轮换池（设置页表格「轮换」列的开关）。
   *
   * ★ 语义：关闭 = 仅库内（仍可手动「设为当前」），不参与每日自动轮换。
   * ★ 会连带重算 rotation 元信息（poolSize / libraryOnly / excluded），
   *   否则主界面显示的池规模会是过期数字。
   * ★ 写库后广播 'library'：今日院校与明日预告都会立即按新池重算。
   */
  handle('uni:setRotation', (raw: unknown): University[] => {
    const code = store.readCurrentDisciplineCode()
    const params = requireObject<{ universityId: string; inRotation: boolean }>(raw, 'uni:setRotation 参数')
    requireString(params.universityId, 'universityId')
    if (typeof params.inRotation !== 'boolean') throw new Error('inRotation 必须为布尔值')
    const list = store.setUniversityRotation(params.universityId, params.inRotation, code)
    sendUniUpdated('library')
    return list
  })

  /**
   * V4.1：删除一所院校（**仅限用户自建 / 导入的**，内置种子院校受保护）。
   *
   * ★ 只删院校条目 —— 磁盘上的校徽与背景图文件一律保留（用户明确要求），
   *   设置页的确认框会列出文件名并提示手动清理。
   * ★ 写库后广播 'library'：若被删的正是今日显示的院校，主界面会自动切到另一所。
   */
  handle('uni:removeUniversity', (raw: unknown): University[] => {
    const code = store.readCurrentDisciplineCode()
    const { universityId } = requireObject<{ universityId: string }>(raw, 'uni:removeUniversity 参数')
    requireString(universityId, 'universityId')
    const list = store.removeUniversity(universityId, code)
    sendUniUpdated('library')
    return list
  })

  // ===== V4 · disc:*（3 个；切专业只换院校库与前沿方向，绝不碰课表与学习计划）=====

  /** 专业目录 + 排名政策 + 口径文案（设置页「当前专业」选择器数据源）；无参、永不抛错 */
  handle('disc:list', (): DisciplineCatalog => store.readDisciplineCatalog())

  /**
   * 当前专业快照：专业 + 今日院校 + 前沿方向 + 逐校档位。
   * `dateStr` 非法 → 视为 undefined（沿用 uni:today 的校验范式）；
   * 该专业院校库为空时 `today = null`，**不是错误**，请勿弹错误提示。
   */
  handle('disc:get', async (raw: unknown): Promise<DisciplineSnapshot> => {
    const params = (raw && typeof raw === 'object' ? raw : {}) as { dateStr?: string }
    const dateStr = typeof params.dateStr === 'string' && isValidDateStr(params.dateStr) ? params.dateStr : undefined
    return await getDisciplineSnapshot(store, undefined, dateStr)
  })

  /**
   * 切换专业：校验 → 写 discipline.json → 返回切换后快照（含 previousCode）。
   * 写盘成功后广播 uni:updated{reason:'discipline'}，渲染层自动重新拉取。
   */
  handle('disc:switch', async (raw: unknown): Promise<DisciplineSwitchResult> => {
    const params = requireObject<{ code: string }>(raw, 'disc:switch 参数')
    requireString(params.code, 'code')
    const result = await switchDiscipline(store, params.code)
    sendUniUpdated('discipline')
    return result
  })

  // ===== V3 · term:*（2 个）=====

  /** 学期设置（默认 2026-09-07 开学 / 18 周） */
  handle('term:get', (): TermSettings => store.readTerm())

  /** 保存学期设置：校验日期合法且 1 <= weeks <= 30 */
  handle('term:set', (raw: unknown): TermSettings => {
    const params = requireObject<{ startDate?: string; weeks?: number }>(raw, '学期设置')
    const startDate = typeof params.startDate === 'string' ? params.startDate.trim() : ''
    if (!isValidDateStr(startDate)) throw new Error('开学日期必须为合法的 YYYY-MM-DD')
    const weeks = typeof params.weeks === 'number' && Number.isFinite(params.weeks) ? Math.round(params.weeks) : NaN
    if (!Number.isFinite(weeks) || weeks < MIN_TERM_WEEKS || weeks > MAX_TERM_WEEKS) {
      throw new Error(`学期周数必须为 ${MIN_TERM_WEEKS}-${MAX_TERM_WEEKS} 的整数`)
    }
    const term: TermSettings = { startDate, weeks, updatedAt: new Date().toISOString() }
    store.writeTerm(term)
    return term
  })

  // ===== V4 · 节假日 holiday:*（3 个；种子 ∪ 用户覆盖 ∪ 兜底，主进程合并完毕）=====

  /** 读取节假日快照（渲染层零判断直出） */
  handle('holiday:get', (): HolidaySnapshot => store.readHolidaySnapshot())

  /** 单日覆盖（改放假 / 改调休上课 / 自定义名称）；返回最新全量快照 */
  handle('holiday:setOverride', (raw: unknown): HolidaySnapshot => {
    const input = requireObject<{ date: string; kind: HolidayKind; name?: string; asWeekday?: number }>(
      raw,
      'HolidayOverride'
    )
    return store.setHolidayOverride({
      date: input.date,
      kind: input.kind,
      name: input.name,
      asWeekday: typeof input.asWeekday === 'number' ? (input.asWeekday as Weekday) : undefined
    })
  })

  /** 清除某日覆盖（恢复为官方数据）；返回最新全量快照 */
  handle('holiday:clearOverride', (raw: unknown): HolidaySnapshot => {
    const { date } = requireObject<{ date: string }>(raw, 'date')
    return store.clearHolidayOverride(date)
  })

  // ===== V3 · win:*（4 个；自绘标题栏窗口控制）=====
  // 取窗口引用：沿用 deps.getMainWindow()（main.ts 以模块级变量持有 mainWindow 并通过注册参数注入）。
  // 选择理由：ipc.ts 无模块级窗口引用，getMainWindow() 已是既有依赖注入通道，语义最清晰且无循环依赖。

  /** 最小化主窗口 */
  handle('win:minimize', (): void => {
    getMainWindow()?.minimize()
  })

  /** 最大化 / 还原切换；返回切换后的 isMaximized */
  handle('win:toggleMaximize', (): boolean => {
    const win = getMainWindow()
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })

  /**
   * 关闭主窗口。
   * ⛔ 必须用 close()：走 win.on('close') 的 trayEnabled 分支（e.preventDefault + hide 进托盘）。
   * 禁止 destroy() / app.quit()，否则绕过托盘常驻逻辑导致进程残留。
   */
  handle('win:close', (): void => {
    getMainWindow()?.close()
  })

  /** 查询当前最大化状态（自绘标题栏初始同步用） */
  handle('win:isMaximized', (): boolean => getMainWindow()?.isMaximized() ?? false)

  // ===== V3 · ui:*（2 个；独立 ui-prefs.json，硬约束 C1 绝不进 settings.json）=====

  /** 读取 UI 偏好（外观/滑块/背景图）；文件缺失或脏数据 → 归一化默认值 */
  handle('ui:getPrefs', (): UiPrefs => readUiPrefs())

  /** 保存 UI 偏好（写前归一化：逐字段类型/范围校验，落盘干净）；返回实际写入值 */
  handle('ui:setPrefs', (raw: unknown): UiPrefs => {
    const partial = requireObject<Partial<UiPrefs>>(raw, 'UiPrefs')
    const current = readUiPrefs()
    // 浅合并：仅覆盖传入字段，未传字段沿用当前值（与 settings:set 一致的「部分更新」语义）
    const merged: UiPrefs = { ...current, ...partial, version: 1 }
    return writeUiPrefs(merged)
  })

  // ===== M→R 事件（V2：3 个 + V3：1 个）：reminder:show 由 scheduler 调用 webContents.send，不在此注册 =====
  // app:activateEntry 亦为 M→R 事件（见 reminder:focusEntry）
  // ocr:progress 亦为 M→R 事件（见 sendOcrProgress，识别进度节流 ≤10 次/秒）
  // uni:updated 亦为 M→R 事件（见 sendUniUpdated）
  // win:maximizedChanged 亦为 M→R 事件（见 main.ts createMainWindow 的 maximize/unmaximize 绑定）
}

/** 主进程 → 提醒小窗发送 payload（scheduler 依赖注入用；窗口展示位置由调用方控制，此处不抢焦点） */
export function sendReminderShow(win: BrowserWindow | null, payload: ReminderPayload): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send('reminder:show', payload)
  }
}

/** 应用名（通知标题兜底） */
export function getAppName(): string {
  return app.getName() || '学习计划助手'
}
