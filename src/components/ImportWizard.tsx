/**
 * 通用文档导入向导（PRD 界面 3 + V2 F23）：三步
 * ① 选文件（拖拽/浏览，docx/xlsx/pdf/jpg/png；图片将离线 OCR 识别）
 * ② 解析预览：逐条展示（置信度徽标三档，<0.60 默认不勾），可编辑/删除/勾选，可查看 sourceLine 原文；
 *    OCR 来源附「OCR 识别可能不准确，请逐条核对」横幅
 * ③ 确认入库：周重复/单次统计 + 全等重复与时间重叠提示（不阻断）；仅勾选项 plan:bulkCreate 追加
 * 识别中：LinearProgress（绑 ocr:progress）+ [取消]（ocr:cancel → worker.terminate → extractDoc reject('已取消') 静默回步骤①）
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Stepper from '@mui/material/Stepper'
import Step from '@mui/material/Step'
import StepLabel from '@mui/material/StepLabel'
import Chip from '@mui/material/Chip'
import Checkbox from '@mui/material/Checkbox'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import TextField from '@mui/material/TextField'
import Alert from '@mui/material/Alert'
import Collapse from '@mui/material/Collapse'
import LinearProgress from '@mui/material/LinearProgress'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import Divider from '@mui/material/Divider'
import UploadFileIcon from '@mui/icons-material/UploadFile'
import EditIcon from '@mui/icons-material/Edit'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined'
import VisibilityIcon from '@mui/icons-material/Visibility'
import RefreshIcon from '@mui/icons-material/Refresh'
import type { EntryType, ExtractedSchedule, OcrProgressEvent, PlanEntry, PlanInput, Weekday } from '../types'
import { weekdayName, isValidDateStr, isValidHM } from '../lib/dateUtils'
import { WheelPickerField, WheelSelectField } from './WheelPicker'
import { findExactDuplicates, findTimeOverlaps } from '../lib/conflict'
import { appSelectFile, importExtractDoc, ocrCancel, onOcrProgress, planBulkCreate, ipcErrorMessage } from '../ipc'

// 与「导入课表」向导使用同一套步骤名：同一件事在两个入口叫不同名字，用户会以为流程不同
const STEPS = ['选择文件', '预览', '确认导入']
const CONF_THRESHOLD = 0.6

interface ImportWizardProps {
  initialImage?: string
  open: boolean
  existingPlans: PlanEntry[]
  onClose: () => void
  onImported: () => void
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
}

/** 预览行（含勾选状态） */
interface PreviewRow extends ExtractedSchedule {
  checked: boolean
}

/** 行内编辑表单 */
interface RowForm {
  title: string
  weekday: string
  specificDate: string
  startTime: string
  endTime: string
  location: string
  type: EntryType
}

const WEEKDAY_OPTIONS: { value: Weekday; label: string }[] = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' }
]

const TYPE_OPTIONS: { value: EntryType; label: string }[] = [
  { value: 'course', label: '课程' },
  { value: 'exam', label: '考试' },
  { value: 'study', label: '计划' },
  { value: 'custom', label: '自定义' }
]

const WEEKDAY_SELECT_OPTIONS = WEEKDAY_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))
const TYPE_SELECT_OPTIONS = TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))

/** 置信度徽标三档 */
function ConfidenceChip({ value }: { value: number }): React.JSX.Element {
  const level = value >= 0.8 ? '高' : value >= CONF_THRESHOLD ? '中' : '低'
  const color = value >= 0.8 ? 'success' : value >= CONF_THRESHOLD ? 'info' : 'warning'
  return (
    <Chip size="small" label={`置信度 ${value.toFixed(2)} ${level}`} color={color} variant="outlined" />
  )
}

const ImportWizard: React.FC<ImportWizardProps> = ({ open, initialImage, existingPlans, onClose, onImported, onSnackbar }) => {
  const [step, setStep] = useState(0)
  const [filePath, setFilePath] = useState('')
  React.useEffect(() => {
    if (open && initialImage) setFilePath(initialImage)
  }, [open, initialImage])
  const [parsing, setParsing] = useState(false)
  const [rows, setRows] = useState<PreviewRow[]>([])
  const [unrecognized, setUnrecognized] = useState<{ sourceLine: string; reason: string }[]>([])
  const [sourceFile, setSourceFile] = useState('')
  const [showUnrecognized, setShowUnrecognized] = useState(false)
  const [editingIdx, setEditingIdx] = useState<number | null>(null)
  const [editForm, setEditForm] = useState<RowForm | null>(null)
  const [editError, setEditError] = useState('')
  const [importing, setImporting] = useState(false)
  // V2 OCR：进度事件 + 取消（taskId 来自 ocr:progress 事件）
  const [ocrEvent, setOcrEvent] = useState<OcrProgressEvent | null>(null)
  const [ocrTaskId, setOcrTaskId] = useState('')
  /** 拖拽悬停态：原先只有 preventDefault，用户拖进来完全没有视觉反馈 */
  const [dragOver, setDragOver] = useState(false)
  /** 拖入非支持类型时的就地错误（不再只靠 snackbar 一闪而过） */
  const [dropError, setDropError] = useState('')
  /** 「只看未勾选」筛选 */
  const [onlyUnchecked, setOnlyUnchecked] = useState(false)

  const isImageFile = /\.(jpe?g|png)$/i.test(filePath)

  // 识别期间订阅 ocr:progress（M→R 事件，主进程节流 ≤10 次/秒）
  useEffect(() => {
    if (!parsing) return
    const off = onOcrProgress((event) => {
      setOcrEvent(event)
      if (event.taskId) setOcrTaskId(event.taskId)
    })
    return off
  }, [parsing])

  const reset = (): void => {
    setStep(0)
    setFilePath('')
    setParsing(false)
    setRows([])
    setUnrecognized([])
    setSourceFile('')
    setShowUnrecognized(false)
    setEditingIdx(null)
    setEditForm(null)
    setEditError('')
    setOcrEvent(null)
    setOcrTaskId('')
    setDragOver(false)
    setDropError('')
    setOnlyUnchecked(false)
  }

  const handleClose = (): void => {
    // 关闭时若在识别中，先尝试取消（静默）
    if (parsing) void ocrCancel(ocrTaskId).catch(() => undefined)
    reset()
    onClose()
  }

  /** 支持的扩展名白名单：与 handleSelectFile 的 filters 保持同一事实 */
  const SUPPORTED_EXT = /\.(docx|xlsx|xls|xlsm|csv|pdf|jpe?g|png)$/i

  /**
   * ★★ 统一取绝对路径：File.path 在 Electron 32 起被移除，
   * 直读 file.path 只能拿到裸文件名 → 主进程报「图片文件不存在」，拖拽导入必然失败。
   * 走 preload 暴露的 webUtils.getPathForFile；非文件拖入返回空串则回退文件名。
   */
  const resolveDroppedPath = (file: File): string => {
    const abs = window.api?.getPathForFile?.(file) ?? ''
    return abs || file.name
  }

  /** ① 拖拽 / 粘贴入口：校验类型 → 落路径；失败时错误就地显示在 dropzone 内 */
  const acceptFile = (file: File | undefined | null): void => {
    if (!file) return
    if (!SUPPORTED_EXT.test(file.name)) {
      setDropError(`不支持的文件类型 ${file.name.slice(file.name.lastIndexOf('.')) || '（无扩展名）'}，请选择 docx / xlsx / csv / pdf / 图片`)
      return
    }
    setDropError('')
    setFilePath(resolveDroppedPath(file))
  }

  /** ① 选文件（浏览）：docx / xlsx / pdf / jpg / png */
  const handleSelectFile = async (): Promise<void> => {
    try {
      const result = await appSelectFile([
        { name: '支持的文档（docx / xlsx / xls / csv / pdf / jpg / png）', extensions: ['docx', 'xlsx', 'xls', 'xlsm', 'csv', 'pdf', 'jpg', 'jpeg', 'png'] }
      ])
      if (result.canceled || !result.filePath) return
      setDropError('')
      setFilePath(result.filePath)
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  /** ① 拖拽悬停：进入/离开都要重置计数，避免子元素触发 dragleave 后高亮抖动 */
  const dragDepth = useRef(0)
  const handleDragEnter = (e: React.DragEvent): void => {
    e.preventDefault()
    dragDepth.current += 1
    setDragOver(true)
  }
  const handleDragLeave = (e: React.DragEvent): void => {
    e.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragOver(false)
  }
  const handleDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    dragDepth.current = 0
    setDragOver(false)
    acceptFile(e.dataTransfer.files?.[0])
  }
  /** 键盘可达：dropzone 之前只是裸 Box onClick，Tab 进不去 */
  const handleDropzoneKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      void handleSelectFile()
    }
  }
  /** 粘贴入口：Ctrl+V 粘截图是最自然的路径，原先完全不存在 */
  const handlePaste = (e: React.ClipboardEvent): void => {
    const file = e.clipboardData?.files?.[0]
    if (file) {
      e.preventDefault()
      acceptFile(file)
    }
  }

  /** ①→② 开始解析 */
  const handleParse = async (): Promise<void> => {
    if (!filePath) {
      onSnackbar('请先选择文件', 'info')
      return
    }
    setParsing(true)
    setOcrEvent(null)
    setOcrTaskId('')
    try {
      const result = await importExtractDoc(filePath)
      setSourceFile(result.sourceFile)
      setUnrecognized(result.unrecognized)
      setShowUnrecognized(false)
      setRows(
        result.items.map((item) => ({
          ...item,
          // 置信度 <0.60 默认不勾选（PRD F04；OCR 低置信同样默认不勾）
          checked: item.confidence >= CONF_THRESHOLD && Boolean(item.title)
        }))
      )
      setStep(1)
    } catch (err) {
      const message = ipcErrorMessage(err)
      // 取消为预期流程：静默回步骤①，不得当错误弹窗（架构 v2 §8.5）
      if (message === '已取消') {
        setFilePath('')
      } else {
        onSnackbar(message, 'error')
      }
    } finally {
      setParsing(false)
      setOcrEvent(null)
    }
  }

  /**
   * 识别中取消：ocr:cancel → worker.terminate → extractDoc reject('已取消')
   *
   * ★★ ocrTaskId 初值是空串，只有收到首个 ocr:progress 事件后才拿到真实 id。
   *   在此之前点「取消」→ taskId='' → 主进程 requireString 抛错 → 若静默吞掉，
   *   用户看到「点了没反应，OCR 继续跑到底」。所以这里必须把失败**说出来**。
   *   ⚠️ 不改 ocr:cancel 的签名（taskId 保持必填）——
   *   那会撞 tests/qa/qa-v2-ipc.test.ts 的通道断言与 qa-ipc-optional-args 的必填校验。
   */
  const handleCancelOcr = async (): Promise<void> => {
    try {
      await ocrCancel(ocrTaskId)
    } catch {
      onSnackbar('识别任务尚未启动，取消未生效 —— 可直接关闭本对话框', 'info')
    }
  }

  const checkedRows = useMemo(() => rows.filter((r) => r.checked), [rows])

  /** 勾选项 → PlanInput[]（用于冲突检测与入库） */
  const checkedInputs = useMemo<PlanInput[]>(
    () =>
      checkedRows.map((r) => ({
        title: r.title,
        type: r.type,
        repeat: r.kind,
        weekday: r.kind === 'weekly' ? r.weekday : undefined,
        specificDate: r.kind === 'once' ? r.specificDate : undefined,
        startTime: r.startTime ?? '00:00',
        endTime: r.endTime ?? '00:00',
        location: r.location,
        weeksRaw: r.weeksRaw,
        source: 'doc-import' as const,
        remind: { enabled: true }
      })),
    [checkedRows]
  )

  /** ③ 冲突检测：全等重复 + 时间重叠（提示不阻断） */
  const exactDupIdx = useMemo(() => new Set(findExactDuplicates(checkedInputs, existingPlans)), [checkedInputs, existingPlans])
  const overlapIdx = useMemo(() => new Set(findTimeOverlaps(checkedInputs, existingPlans)), [checkedInputs, existingPlans])

  const weeklyCount = checkedRows.filter((r) => r.kind === 'weekly').length
  const onceCount = checkedRows.filter((r) => r.kind === 'once').length

  /** 行编辑 */
  const startEdit = (idx: number): void => {
    const r = rows[idx]
    setEditingIdx(idx)
    setEditError('')
    setEditForm({
      title: r.title,
      weekday: r.weekday != null ? String(r.weekday) : '1',
      specificDate: r.specificDate ?? '',
      startTime: r.startTime ?? '',
      endTime: r.endTime ?? '',
      location: r.location ?? '',
      type: r.type
    })
  }

  const saveEdit = (): void => {
    if (editingIdx == null || !editForm) return
    const f = editForm
    if (!f.title.trim()) {
      setEditError('标题不能为空')
      return
    }
    if (!isValidHM(f.startTime) || !isValidHM(f.endTime)) {
      setEditError('起止时间须为 HH:mm 格式')
      return
    }
    const kind = rows[editingIdx].kind
    if (kind === 'weekly' && !WEEKDAY_OPTIONS.some((o) => String(o.value) === f.weekday)) {
      setEditError('请选择星期')
      return
    }
    if (kind === 'once' && !isValidDateStr(f.specificDate)) {
      setEditError('请填写合法日期（YYYY-MM-DD）')
      return
    }
    setRows((rs) =>
      rs.map((r, i) =>
        i === editingIdx
          ? {
              ...r,
              title: f.title.trim(),
              weekday: kind === 'weekly' ? (Number(f.weekday) as Weekday) : undefined,
              specificDate: kind === 'once' ? f.specificDate : undefined,
              startTime: f.startTime,
              endTime: f.endTime,
              location: f.location.trim() || undefined,
              type: f.type,
              // ★ 人工修正过的行必须重算置信度并自动勾上：
              //   原实现只写字段，徽标仍显示「置信度 0.35 低」且仍不勾选，
              //   用户改完看着像没保存成功。0.8 = 已人工确认，够过高亮阈值。
              confidence: Math.max(r.confidence, 0.8),
              checked: true
            }
          : r
      )
    )
    setEditingIdx(null)
    setEditForm(null)
  }

  /** ② 批量：全选 / 取消全选（原先只有逐行 Checkbox，30 条以上不可用） */
  const allCheckable = useMemo(() => rows.filter((r) => Boolean(r.title)), [rows])
  const allChecked = allCheckable.length > 0 && allCheckable.every((r) => r.checked)
  const someChecked = allCheckable.some((r) => r.checked)
  const toggleAll = (checked: boolean): void => {
    setRows((rs) => rs.map((r) => (r.title ? { ...r, checked } : r)))
  }

  /** ③ 确认入库（仅勾选项，追加，零覆盖） */
  const handleImport = async (): Promise<void> => {
    if (checkedInputs.length === 0) {
      onSnackbar('未勾选任何条目', 'info')
      return
    }
    setImporting(true)
    try {
      const created = await planBulkCreate(checkedInputs)
      onSnackbar(`已导入 ${created.length} 条（追加，未覆盖现有数据）`, 'success')
      reset()
      onImported()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    } finally {
      setImporting(false)
    }
  }

  const fileName = filePath.split(/[\\/]/).pop() ?? ''

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="md" fullWidth onPaste={handlePaste}>
      <DialogTitle>导入日程 · 提取时间安排</DialogTitle>
      <DialogContent dividers>
        <Stepper activeStep={step} sx={{ mb: 3 }}>
          {STEPS.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {/* ===== ① 选择文件 ===== */}
        {step === 0 && (
          <Box>
            <Box
              role="button"
              tabIndex={0}
              aria-label="选择文件：可拖拽文件到此处、点击浏览，或直接粘贴截图"
              onClick={() => void handleSelectFile()}
              onKeyDown={handleDropzoneKey}
              onDragEnter={handleDragEnter}
              onDragOver={(e) => e.preventDefault()}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              sx={{
                border: '2px dashed',
                // 三态可视：已选 / 拖拽悬停 / 默认
                borderColor: dragOver ? 'primary.main' : filePath ? 'success.main' : 'divider',
                bgcolor: dragOver ? 'action.hover' : 'transparent',
                borderRadius: 2,
                py: filePath ? 3 : 6,
                textAlign: 'center',
                cursor: 'pointer',
                transition: 'border-color 120ms, background-color 120ms',
                '&:hover': { bgcolor: 'action.hover' },
                // 键盘聚焦时与 hover 同等反馈（原先 Tab 进来完全无视觉变化）
                '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 }
              }}
            >
              {filePath ? (
                <Box>
                  <UploadFileIcon color="success" sx={{ fontSize: 40, mb: 1 }} />
                  {/* 长路径会撑破容器，必须单行省略 */}
                  <Typography noWrap title={filePath} sx={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {fileName}
                  </Typography>
                  {isImageFile && (
                    <Typography variant="caption" color="text.secondary">
                      图片将离线 OCR 识别（首次需加载引擎/语言包，稍候）
                    </Typography>
                  )}
                </Box>
              ) : (
                <Box>
                  <UploadFileIcon color="action" sx={{ fontSize: 40, mb: 1 }} />
                  <Typography>将文件拖到此处，或点击浏览</Typography>
                  {/* 文件类型只留一行：原来三行字号各异的小字堆在投放区里，读起来像说明书 */}
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    支持 docx · xlsx / xls · csv · pdf · jpg / png（全程离线，图片走 OCR）
                  </Typography>
                </Box>
              )}
            </Box>
            {step === 0 && !filePath && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                也可以直接 Ctrl+V 粘贴截图。已知限制：手写体与低分辨率照片识别率有限。
              </Typography>
            )}

            {/* 拖入不支持类型时就地报错，不再只靠 snackbar 一闪而过 */}
            {dropError && (
              <Alert severity="error" sx={{ mt: 1 }} onClose={() => setDropError('')}>
                {dropError}
              </Alert>
            )}
            {filePath && !parsing && (
              <Button size="small" startIcon={<RefreshIcon />} sx={{ mt: 1 }} onClick={() => void handleSelectFile()}>
                重新选择
              </Button>
            )}

            {/* 非图片解析（docx/xlsx/pdf）期间此前**完全没有反馈**，大 PDF 会假死 */}
            {parsing && !isImageFile && (
              <Box sx={{ mt: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <LinearProgress sx={{ flex: 1 }} variant="indeterminate" />
                  <Button size="small" onClick={handleClose}>
                    关闭
                  </Button>
                </Box>
                <Typography variant="caption" color="text.secondary">
                  正在解析文档，较大的文件可能需要数秒 —— 解析期间可关闭本对话框
                </Typography>
              </Box>
            )}

            {/* 识别中：进度条（绑 ocr:progress）+ 取消（ocr:cancel） */}
            {parsing && isImageFile && (
              <Box sx={{ mt: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <LinearProgress
                    sx={{ flex: 1 }}
                    variant={ocrEvent?.stage === 'recognize' ? 'determinate' : 'indeterminate'}
                    value={Math.round((ocrEvent?.progress ?? 0) * 100)}
                  />
                  <Button size="small" onClick={() => void handleCancelOcr()}>
                    取消
                  </Button>
                </Box>
                <Typography variant="caption" color="text.secondary">
                  {ocrEvent?.stage === 'recognize'
                    ? `正在识别文字：${Math.round((ocrEvent?.progress ?? 0) * 100)}%`
                    : '正在加载识别引擎 / 语言包（首次较慢，后续复用）'}
                </Typography>
              </Box>
            )}
          </Box>
        )}

        {/* ===== ② 解析预览 ===== */}
        {step === 1 && (
          <Box>
            {isImageFile && (
              <Alert severity="info" sx={{ mb: 1 }}>
                OCR 识别可能不准确，请逐条核对（低置信度已默认不勾选）
              </Alert>
            )}
            <Box sx={{ display: 'flex', alignItems: 'center', mb: 1, gap: 1, flexWrap: 'wrap' }}>
              <Typography sx={{ flex: 1, minWidth: 200 }}>
                已解析「{sourceFile}」· 识别出 {rows.length} 条，已勾选 {checkedRows.length} 条
                {onlyUnchecked && someChecked && !allChecked && (
                  <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                    （已隐藏 {allCheckable.length - checkedRows.length} 条已勾选项）
                  </Typography>
                )}
              </Typography>
              {/* 批量操作：原先只有逐行 Checkbox，30 条以上只能一个个点 */}
              <Button
                size="small"
                onClick={() => toggleAll(!allChecked)}
                disabled={allCheckable.length === 0}
                sx={{ minHeight: 28 }}
              >
                {allChecked ? '取消全选' : '全选'}
              </Button>
              <Button
                size="small"
                color={onlyUnchecked ? 'primary' : 'inherit'}
                onClick={() => setOnlyUnchecked((v) => !v)}
                disabled={allCheckable.length === 0}
                sx={{ minHeight: 28 }}
              >
                只看未勾选
              </Button>
            </Box>

            {rows.length === 0 && (
              <Alert
                severity="warning"
                sx={{ mb: 1 }}
                // 原先只给建议不给出口，用户被卡在空结果页
                action={
                  <Button color="inherit" size="small" onClick={handleClose}>
                    关闭并改用课表导入
                  </Button>
                }
              >
                <Typography variant="body2" sx={{ display: 'block' }}>
                  未识别出任何时间安排。可尝试调整文档表述（如「周一 8:00-10:00 高等数学」），或改用课表导入。
                </Typography>
              </Alert>
            )}

            {/* 高度上限：200 行会把 Stepper 顶出视口（原先只有未识别折叠区有 maxHeight） */}
            <List disablePadding dense sx={{ maxHeight: 460, overflow: 'auto' }}>
              {rows.map((r, idx) => (
                <React.Fragment key={r.tempId}>
                  {idx > 0 && <Divider component="li" />}
                  <ListItem
                    sx={{
                      py: 1,
                      alignItems: 'flex-start',
                      // ★ 用 CSS 显隐而非过滤数组：编辑态靠 idx 定位，
                      //   过滤会让 idx 与 rows 下标错位，点「编辑」改错行。
                      display: onlyUnchecked && r.checked ? 'none' : undefined
                    }}
                  >
                    <Checkbox
                      checked={r.checked}
                      onChange={(e) =>
                        setRows((rs) => rs.map((row, i) => (i === idx ? { ...row, checked: e.target.checked } : row)))
                      }
                      sx={{ mt: -0.5 }}
                    />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      {editingIdx === idx && editForm ? (
                        <Box sx={{ display: 'grid', gap: 1.5, py: 1 }}>
                          <TextField
                            size="small"
                            label="标题"
                            value={editForm.title}
                            onChange={(e) => setEditForm((f) => (f ? { ...f, title: e.target.value } : f))}
                            error={Boolean(editError) && !editForm.title.trim()}
                          />
                          <Box
                          sx={{
                            display: 'grid',
                            gap: 1.5,
                            // ★ 窄屏（Windows 125% 缩放下 md 对话框可用宽约 640px）
                            //   固定 4 列会让「2026-10-15」必被截断
                            gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr 1fr' }
                          }}
                        >
                            {r.kind === 'weekly' ? (
                              <WheelSelectField
                                label="星期"
                                value={editForm.weekday}
                                options={WEEKDAY_SELECT_OPTIONS}
                                onChange={(next) => setEditForm((f) => (f ? { ...f, weekday: next } : f))}
                                style={{ width: '100%' }}
                              />
                            ) : (
                              <WheelPickerField
                                mode="date"
                                label="日期"
                                value={editForm.specificDate}
                                onChange={(next) => setEditForm((f) => (f ? { ...f, specificDate: next } : f))}
                                placeholder="2026-10-15"
                                allowClear
                                style={{ width: '100%' }}
                              />
                            )}
                            <WheelPickerField
                              mode="time"
                              label="开始"
                              value={editForm.startTime}
                              onChange={(next) => setEditForm((f) => (f ? { ...f, startTime: next } : f))}
                              placeholder="08:00"
                              fallbackValue="08:00"
                              allowClear
                              style={{ width: '100%' }}
                            />
                            <WheelPickerField
                              mode="time"
                              label="结束"
                              value={editForm.endTime}
                              onChange={(next) => setEditForm((f) => (f ? { ...f, endTime: next } : f))}
                              placeholder="09:50"
                              fallbackValue="09:50"
                              allowClear
                              style={{ width: '100%' }}
                            />
                            <WheelSelectField
                              label="类型"
                              value={editForm.type}
                              options={TYPE_SELECT_OPTIONS}
                              onChange={(next) => setEditForm((f) => (f ? { ...f, type: next as EntryType } : f))}
                              style={{ width: '100%' }}
                            />
                          </Box>
                          <TextField
                            size="small"
                            label="地点"
                            value={editForm.location}
                            onChange={(e) => setEditForm((f) => (f ? { ...f, location: e.target.value } : f))}
                          />
                          {editError && (
                            <Typography variant="caption" color="error">
                              {editError}
                            </Typography>
                          )}
                          <Box>
                            <Button size="small" variant="contained" sx={{ mr: 1 }} onClick={saveEdit}>
                              保存
                            </Button>
                            <Button size="small" onClick={() => setEditingIdx(null)}>
                              取消
                            </Button>
                          </Box>
                        </Box>
                      ) : (
                        <Box>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                            <Chip size="small" label={r.kind === 'weekly' ? '周重复' : '单次'} variant="outlined" />
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {r.kind === 'weekly' ? weekdayName(r.weekday ?? 1) : r.specificDate}{' '}
                              {r.startTime && r.endTime ? `${r.startTime}-${r.endTime}` : ''}
                            </Typography>
                            {/* 缺时间的行原先只在时间位置显示「（无时间）」灰字，
                                与完整行视觉上无法区分；改成显式警示 Chip */}
                            {!(r.startTime && r.endTime) && (
                              <Chip size="small" color="warning" label="缺时间，入库后将默认 00:00" />
                            )}
                            <Typography variant="body1" component="span" sx={{ ml: 0.5 }}>
                              {r.title}
                            </Typography>
                            {r.location && (
                              <Typography variant="body2" color="text.secondary">
                                {r.location}
                              </Typography>
                            )}
                            {r.weeksRaw && (
                              <Chip size="small" label={r.weeksRaw} variant="outlined" />
                            )}
                          </Box>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                            <ConfidenceChip value={r.confidence} />
                            <Tooltip title={`原文：${r.sourceLine}`}>
                              <Chip
                                size="small"
                                icon={<VisibilityIcon />}
                                label="查看原文"
                                variant="outlined"
                                onClick={() => onSnackbar(`原文：${r.sourceLine}`, 'info')}
                              />
                            </Tooltip>
                          </Box>
                        </Box>
                      )}
                    </Box>
                    {editingIdx !== idx && (
                      <Box sx={{ flexShrink: 0 }}>
                        <Tooltip title="编辑">
                          <IconButton size="small" onClick={() => startEdit(idx)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="删除该行">
                          <IconButton size="small" onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))}>
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Box>
                    )}
                  </ListItem>
                </React.Fragment>
              ))}
            </List>

            {/* 未识别内容 */}
            {unrecognized.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Alert
                  severity="warning"
                  action={
                    <Button color="inherit" size="small" onClick={() => setShowUnrecognized((v) => !v)}>
                      {showUnrecognized ? '收起' : '查看原文'}
                    </Button>
                  }
                >
                  另有 {unrecognized.length} 段未识别内容
                </Alert>
                <Collapse in={showUnrecognized}>
                  <List dense sx={{ mt: 1, maxHeight: 200, overflow: 'auto', bgcolor: 'action.hover', borderRadius: 1 }}>
                    {unrecognized.map((u, i) => (
                      <ListItem key={i}>
                        <Typography variant="body2">
                          <Typography component="span" color="error" sx={{ mr: 1 }}>
                            [{u.reason}]
                          </Typography>
                          {u.sourceLine}
                        </Typography>
                      </ListItem>
                    ))}
                  </List>
                </Collapse>
              </Box>
            )}
          </Box>
        )}

        {/* ===== ③ 确认入库 ===== */}
        {step === 2 && (
          <Box sx={{ display: 'grid', gap: 2 }}>
            <Typography variant="h6">
              将导入 {checkedInputs.length} 条（周重复 {weeklyCount} / 单次 {onceCount}）
            </Typography>

            {exactDupIdx.size > 0 && (
              <Alert
                severity="warning"
                // ★ 原先只让用户「回上一步手工翻找」，冲突在本步看得见却处理不了
                action={
                  <Button color="inherit" size="small" onClick={() => setStep(1)}>
                    ← 回上一步取消勾选
                  </Button>
                }
              >
                检测到与现有时间表<b>全等重复 {exactDupIdx.size} 条</b>（标题+星期/日期+起止时间完全相同），导入后将并存为重复条目，建议取消勾选或删除现有条目。
              </Alert>
            )}
            {overlapIdx.size > 0 && (
              <Alert severity="info">
                检测到与现有条目<b>时间重叠 {overlapIdx.size} 条</b>（同日时段交叉）。导入不被阻断，请注意合理安排。
              </Alert>
            )}

            {/* 高度上限：30+ 条时确认页会变成一面墙 */}
            <List dense disablePadding sx={{ maxHeight: 460, overflow: 'auto' }}>
              {checkedRows.map((r, i) => (
                <ListItem key={r.tempId} divider>
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                    {i + 1}. {r.kind === 'weekly' ? `每周 ${weekdayName(r.weekday ?? 1)}` : r.specificDate}{' '}
                    {r.startTime && r.endTime ? `${r.startTime}-${r.endTime}` : ''} {r.title}
                    {r.location ? ` · ${r.location}` : ''}
                    {exactDupIdx.has(i) ? '（全等重复）' : ''}
                    {overlapIdx.has(i) ? '（时间重叠）' : ''}
                  </Typography>
                  {/* ★ 本步直接可取消勾选/删除，不必回退上一步翻找 */}
                  <Checkbox
                    checked={r.checked}
                    onChange={(e) =>
                      setRows((rs) => rs.map((row) => (row.tempId === r.tempId ? { ...row, checked: e.target.checked } : row)))
                    }
                    size="small"
                    slotProps={{ input: { 'aria-label': `取消导入「${r.title}」` } }}
                  />
                  <IconButton
                    size="small"
                    onClick={() => setRows((rs) => rs.filter((row) => row.tempId !== r.tempId))}
                    aria-label={`删除「${r.title}」`}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </ListItem>
              ))}
            </List>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose}>取消</Button>
        {step === 0 && (
          <>
            {/* 禁用必须说清缺什么：只把按钮调淡，用户只能靠猜 */}
            {!filePath && !parsing && (
              <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center', mr: 1 }}>
                先选择或拖入一个文件
              </Typography>
            )}
            <Button
              variant="contained"
              disabled={!filePath || parsing}
              title={!filePath ? '先选择或拖入一个文件' : parsing ? '正在解析，请稍候' : ''}
              onClick={() => void handleParse()}
            >
              {parsing ? '解析中…' : '开始解析 →'}
            </Button>
          </>
        )}
        {step === 1 && (
          <>
            <Button onClick={() => setStep(0)}>← 重新选择</Button>
            <Button variant="contained" onClick={() => setStep(2)}>
              下一步 →
            </Button>
          </>
        )}
        {step === 2 && (
          <>
            <Button onClick={() => setStep(1)}>← 上一步</Button>
            <Button variant="contained" disabled={importing || checkedInputs.length === 0} onClick={() => void handleImport()}>
              {importing ? '导入中…' : '确认导入 ✓'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}

export default ImportWizard
