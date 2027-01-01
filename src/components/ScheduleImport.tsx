/**
 * 课表导入向导 + 课表条目列表管理（PRD 界面 4 / F05+F06）
 * - ScheduleImportWizard（命名导出）：选文件 → 解析预览（条目列表 + warnings）→ 确认后 course:replaceAll
 * - ScheduleImport（默认导出）：已导入课表条目列表管理（全选 / 一键转提醒 / 删除）
 *
 * 说明（V3 T05）：原「周课表网格视图」已由 App 主界面的 TimetableGrid 承接，此处仅保留
 * 导入向导与条目列表管理，移除旧的 7 列周课表网格渲染。
 */
import React, { useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Paper from '@mui/material/Paper'
import Checkbox from '@mui/material/Checkbox'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Stepper from '@mui/material/Stepper'
import Step from '@mui/material/Step'
import StepLabel from '@mui/material/StepLabel'
import Alert from '@mui/material/Alert'
import UploadFileIcon from '@mui/icons-material/UploadFile'
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive'
import RefreshIcon from '@mui/icons-material/Refresh'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined'
import AddIcon from '@mui/icons-material/Add'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import InputBase from '@mui/material/InputBase'
import type { CourseEntry, PlanEntry, PlanInput, Settings, Weekday } from '../types'
import { weekdayName } from '../lib/dateUtils'
import { WheelPickerField, WheelSelectField } from './WheelPicker'
import { isSameIdentity } from '../lib/conflict'
import {
  appSelectFile,
  courseDelete,
  courseList,
  courseReplaceAll,
  importParseCourseTable,
  planBulkCreate,
  ipcErrorMessage
} from '../ipc'

const STEPS = ['选择文件', '预览', '确认导入']

// =====================================================================
// 课表导入向导（独立组件，由 App 挂载）
// =====================================================================
export interface ScheduleImportWizardProps {
  onImage?: (path: string) => void
  open: boolean
  existingPlans: PlanEntry[]
  settings: Settings
  onClose: () => void
  onImported: () => void
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
}

export const ScheduleImportWizard: React.FC<ScheduleImportWizardProps> = ({
  open,
  onImage,
  onClose,
  onImported,
  onSnackbar
}) => {
  const [step, setStep] = useState(0)
  const [filePath, setFilePath] = useState('')
  const [parsing, setParsing] = useState(false)
  const [entries, setEntries] = useState<CourseEntry[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [sourceFile, setSourceFile] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace')
  /**
   * ★ 现有课表条数：整表替换是**破坏性**操作（主进程 courseReplaceAll 直接
   *   writeCourses，无备份无软删），原先标题只说「将以整表替换方式导入 N 条」，
   *   不告知用户会丢多少 —— 必须把条数摆出来。
   *   只在进入第3 步时读一次，不做实时订阅。
   */
  const [existingCount, setExistingCount] = useState<number | null>(null)
  /** 拖入的文件类型提示（课表截图应走「导入日程」，此处只收表格/文档） */
  const [dropHint, setDropHint] = useState('')

  /** 课表导入只接受表格/文档；图片走OCR 通道但本组件未订阅进度，会变成数十秒黑箱等待 */
  const handOffImage = (path: string, name = path): boolean => {
    if (!onImage || !/\.(png|jpe?g)$/i.test(name)) return false
    if (!path) {
      setDropHint('请将截图保存为 PNG 或 JPG 后再选择文件。')
      return true
    }
    reset()
    onImage(path)
    return true
  }
  const SCHEDULE_EXT = /\.(xlsx|xls|xlsm|csv|docx|pdf)$/i

  /** 草稿逐条行内编辑：局部更新某条目的字段 */
  const handleEntryChange = (id: string, patch: Partial<CourseEntry>): void => {
    setEntries((es) => es.map((e) => (e.id === id ? { ...e, ...patch } : e)))
  }

  /** 草稿删行 */
  const handleEntryDelete = (id: string): void => {
    setEntries((es) => es.filter((e) => e.id !== id))
  }

  /** 草稿新增一行空白条目（手动录入用） */
  const handleAddRow = (): void => {
    const now = new Date().toISOString()
    setEntries((es) => [
      ...es,
      {
        id: `manual-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        weekday: 1 as Weekday,
        startTime: '08:00',
        endTime: '09:50',
        courseName: '',
        createdAt: now,
        updatedAt: now
      }
    ])
  }

  const reset = (): void => {
    setStep(0)
    setFilePath('')
    setParsing(false)
    setEntries([])
    setWarnings([])
    setSourceFile('')
    setConfirming(false)
    setImportMode('replace')
    setExistingCount(null)
    setDropHint('')
  }

  const handleClose = (): void => {
    reset()
    onClose()
  }

  const handleSelectFile = async (): Promise<void> => {
    try {
      const result = await appSelectFile([
        { name: '课表文件（xlsx / xls / csv / docx / pdf）', extensions: ['xlsx', 'xls', 'xlsm', 'csv', 'docx', 'pdf'] },
        ...(onImage ? [{ name: '课表截图（转入日程识别）', extensions: ['png', 'jpg', 'jpeg'] }] : [])
      ])
      if (result.canceled || !result.filePath) return
      if (handOffImage(result.filePath)) return
      setFilePath(result.filePath)
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  const handleParse = async (): Promise<void> => {
    if (!filePath) {
      onSnackbar('请先选择文件', 'info')
      return
    }
    setParsing(true)
    try {
      const result = await importParseCourseTable(filePath)
      setEntries(result.entries)
      setWarnings(result.warnings)
      setSourceFile(result.sourceFile)
      setStep(1)
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    } finally {
      setParsing(false)
    }
  }

  /** 用户已确认才写库：「整表替换」直接覆盖；「追加」先读现有课表并入新条目再整体写回 */
  const handleConfirm = async (): Promise<void> => {
    setConfirming(true)
    try {
      let toWrite = entries
      if (importMode === 'append') {
        const existing = await courseList()
        toWrite = [...existing, ...entries]
      }
      await courseReplaceAll(toWrite)
      onSnackbar(
        importMode === 'append'
          ? `已追加导入 ${entries.length} 条（现有课表共 ${toWrite.length} 条）`
          : `课表已导入（整表替换，共 ${entries.length} 条）`,
        'success'
      )
      reset()
      onImported()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    } finally {
      setConfirming(false)
    }
  }

  const fileName = filePath.split(/[\\/]/).pop() ?? ''
  /** 选中的文件是什么类型 —— 用扩展名回答，比「已选择文件」有用 */
  const fileExtLabel = (() => {
    const m = /\.([A-Za-z0-9]+)$/.exec(fileName)
    if (!m) return '未识别扩展名'
    const ext = m[1].toLowerCase()
    const map: Record<string, string> = {
      xlsx: 'Excel 工作簿',
      xls: 'Excel 工作簿（旧格式）',
      xlsm: 'Excel 工作簿（含宏）',
      csv: 'CSV 表格',
      docx: 'Word 文档',
      doc: 'Word 文档（旧格式）',
      pdf: 'PDF 文档'
    }
    return map[ext] ?? `${ext.toUpperCase()} 文件`
  })()

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="lg"
      fullWidth
      onPaste={(e) => {
        // 粘贴入口：与拖拽同一条校验，避免粘进来的是图片却在黑箱里等数十秒
        const file = e.clipboardData?.files?.[0]
        if (!file) return
        if (handOffImage(window.api?.getPathForFile?.(file) ?? '', file.name)) return
        if (!SCHEDULE_EXT.test(file.name)) {
          setDropHint('课表截图请用「导入日程」（带识别进度与取消）；此处只接受表格 / 文档 / PDF。')
          return
        }
        setDropHint('')
        const abs = window.api?.getPathForFile?.(file) ?? ''
        setFilePath(abs || file.name)
      }}
    >
      <DialogTitle>导入课表 · 结构化解析</DialogTitle>
      <DialogContent dividers>
        <Stepper activeStep={step} sx={{ mb: 3 }}>
          {STEPS.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {/* ① 选文件 */}
        {step === 0 && (
          <Box
            role="button"
            tabIndex={0}
            aria-label="选择课表文件：可拖拽、点击浏览，或粘贴表格文件"
            onClick={() => void handleSelectFile()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                void handleSelectFile()
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const file = e.dataTransfer.files?.[0]
              if (!file) return
              // ★ 课表截图（图片）走OCR 会进入数十秒黑箱等待 —— 本组件**没有订阅
              //   ocr:progress**（见文件头 import 列表），用户既看不到进度也取消不了。
              //   与其让用户踩进去，不如就地拦下并指向正确入口。
              if (handOffImage(window.api?.getPathForFile?.(file) ?? '', file.name)) return
              if (!SCHEDULE_EXT.test(file.name)) {
                setDropHint('课表截图请用「导入日程」（带识别进度与取消）；此处只接受表格 / 文档 / PDF。')
                return
              }
              setDropHint('')
              // File.path 自 Electron 32 起移除，必须走 preload 的 webUtils
              const abs = window.api?.getPathForFile?.(file) ?? ''
              setFilePath(abs || file.name)
            }}
            sx={{
              border: '2px dashed',
              borderColor: filePath ? 'success.main' : 'divider',
              borderRadius: 2,
              py: filePath ? 3 : 6,
              textAlign: 'center',
              cursor: 'pointer',
              '&:hover': { bgcolor: 'action.hover' },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 }
            }}
          >
            {filePath ? (
              <Box>
                <UploadFileIcon color="success" sx={{ fontSize: 40, mb: 1 }} />
                <Typography noWrap title={filePath} sx={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {fileName}
                </Typography>
                {/* 选中后要能回答三件事：这是什么类型的文件、还能不能换、怎么撤回 */}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                  {fileExtLabel} · 点击此处更换文件
                </Typography>
                <Button
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation()
                    setFilePath('')
                  }}
                  sx={{ mt: 0.5 }}
                >
                  移除
                </Button>
              </Box>
            ) : (
              <Box>
                <UploadFileIcon color="action" sx={{ fontSize: 40, mb: 1 }} />
                <Typography>将课表文件拖到此处，或点击浏览</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  支持 Excel · 课表模板 · docx 表格 · pdf 文本（pdf 需含文本层）
                </Typography>
              </Box>
            )}
          </Box>
        )}
        {step === 0 && !filePath && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            可粘贴表格文件。选择 PNG 或 JPG 截图会转到「导入日程」，核对后再导入。
          </Typography>
        )}

        {/* 拖入图片时就地说明，不用等解析失败后才弹 snackbar */}
        {step === 0 && dropHint && (
          <Alert severity="info" sx={{ mt: 1 }} onClose={() => setDropHint('')}>
            {dropHint}
          </Alert>
        )}

        {/* ② 预览（可逐条行内编辑 / 删行 / 加行） */}
        {step === 1 && (
          <Box>
            <Typography sx={{ mb: 1 }}>
              已解析「{sourceFile}」· 识别出 {entries.length} 条课表条目（可直接在下方单元格内修改，或删除 / 新增）
            </Typography>
            {/* warnings 截断到 8 条后原本**永久不可见**，而这些恰是必须人工处理的行 */}
            {warnings.length > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {warnings.length} 条提示（请校对后导入）：
                </Typography>
                <Box component="details" sx={{ mt: 0.5 }}>
                  <Box
                    component="summary"
                    sx={{ cursor: 'pointer', fontSize: 12, color: 'text.secondary', userSelect: 'none' }}
                  >
                    {warnings.length > 8 ? `展开全部 ${warnings.length} 条提示` : '展开提示明细'}
                  </Box>
                  {warnings.map((w, i) => (
                    <Typography key={i} variant="caption" sx={{ display: 'block' }}>
                      · {w}
                    </Typography>
                  ))}
                </Box>
              </Alert>
            )}
            <EditableCourseList
              courses={entries}
              onChange={handleEntryChange}
              onDelete={handleEntryDelete}
            />
            <Box sx={{ mt: 1 }}>
              <Button size="small" startIcon={<AddIcon />} onClick={handleAddRow}>
                添加一行
              </Button>
            </Box>
          </Box>
        )}

        {/* ③ 确认导入（可选整表替换 / 追加） */}
        {step === 2 && (
          <Box sx={{ display: 'grid', gap: 2 }}>
            <Typography variant="h6">
              将以「{importMode === 'replace' ? '整表替换' : '追加'}」方式导入 {entries.length} 条课表条目
            </Typography>
            {/* ★ 整表替换是破坏性操作（主进程 courseReplaceAll 直接 writeCourses，
                无备份无软删）。原标题只说导入几条、不说会丢几条，
                而 existingPlans/settings 两个 prop 传了却从未被解构 —— 整个组件
                一次都没读过现有数据。必须把条数摆出来。 */}
            {importMode === 'replace' && existingCount != null && existingCount > 0 && (
              <Alert severity="error">
                <Typography variant="body2" sx={{ display: 'block' }}>
                  <b>整表替换将清除现有 {existingCount} 条课表条目</b>，替换后仅保留本次导入的 {entries.length} 条。
                  该操作<b>无备份、不可撤销</b>。若只是想补充新课表，请改用「追加」。
                </Typography>
              </Alert>
            )}
            {importMode === 'append' && existingCount != null && (
              <Alert severity="info">
                <Typography variant="body2" sx={{ display: 'block' }}>
                  追加模式：现有 {existingCount} 条将全部保留，导入后共 {existingCount + entries.length} 条。
                </Typography>
              </Alert>
            )}
            <Alert severity="info">
              <Typography variant="body2" sx={{ mb: 1 }}>
                请选择导入方式（不影响已有学习计划条目）：
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  variant={importMode === 'replace' ? 'contained' : 'outlined'}
                  onClick={() => setImportMode('replace')}
                >
                  整表替换（覆盖现有课表）
                </Button>
                <Button
                  size="small"
                  variant={importMode === 'append' ? 'contained' : 'outlined'}
                  onClick={() => setImportMode('append')}
                >
                  追加（保留现有课表，并入新条目）
                </Button>
              </Box>
            </Alert>
            {/* ★ Step ③ 原先又是一份可编辑表格 + 「添加一行」，
                在确认页改数据没有任何生效提示、标题数字还会跳变。
                编辑统一留在 Step ②；此处 onToggle/onDelete 都不传 → 天然只读，
                也顺带省掉一整份可编辑表格的重复实现。 */}
            <Box sx={{ maxHeight: 420, overflow: 'auto' }}>
              <CoursePreviewList courses={entries} />
            </Box>
            <Typography variant="caption" color="text.secondary">
              如需修改，请在「上一步」的表格中编辑。
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose}>取消</Button>
        {step === 0 && !filePath && !parsing && (
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center', mr: 1 }}>
            先选择或拖入一个文件
          </Typography>
        )}
        {step === 0 && (
          <Button
            variant="contained"
            disabled={!filePath || parsing}
            title={!filePath ? '先选择或拖入一个文件' : parsing ? '正在解析，请稍候' : ''}
            onClick={() => void handleParse()}
          >
            {parsing ? '解析中…' : '开始解析 →'}
          </Button>
        )}
        {step === 1 && (
          <>
            <Button onClick={() => setStep(0)}>← 重新选择</Button>
            <Button
              variant="contained"
              disabled={entries.length === 0}
              onClick={() => {
                // ★ 进入确认页时读一次现有课表条数：整表替换会清空它们，
                //   必须在选择模式之前就把「会丢多少」摆出来。
                void courseList()
                  .then((list) => setExistingCount(list.length))
                  .catch(() => setExistingCount(null))
                setStep(2)
              }}
            >
              下一步 →
            </Button>
          </>
        )}
        {step === 2 && (
          <>
            <Button onClick={() => setStep(1)}>← 上一步</Button>
            <Button variant="contained" color="warning" disabled={confirming} onClick={() => void handleConfirm()}>
              {confirming ? '导入中…' : '确认导入 ✓'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}

// =====================================================================
// 课表条目列表管理（默认导出）
// =====================================================================
interface ScheduleImportProps {
  courses: CourseEntry[]
  plans: PlanEntry[]
  onRefresh: () => Promise<void>
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
  onOpenWizard: () => void
}

const ScheduleImport: React.FC<ScheduleImportProps> = ({ courses, plans, onRefresh, onSnackbar, onOpenWizard }) => {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [converting, setConverting] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<CourseEntry | null>(null)

  const allIds = useMemo(() => courses.map((c) => c.id), [courses])
  // ★ 原为 selected.size === courses.length：若selected 里残留了不在 courses 中的
  //   id（转换后清理、逐条删除都可能留下），会误判为「全选」而实际漏选。
  //   逐项校验才是真全选。
  const allSelected = courses.length > 0 && courses.every((c) => selected.has(c.id))

  const toggleAll = (): void => {
    setSelected(allSelected ? new Set() : new Set(allIds))
  }

  const toggleOne = (id: string): void => {
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** 一键转为定时提醒：CourseEntry → PlanEntry（weekly/schedule-import/remind.enabled=true） */
  const handleConvert = async (): Promise<void> => {
    const selectedCourses = courses.filter((c) => selected.has(c.id))
    if (selectedCourses.length === 0) {
      onSnackbar('请先勾选要转换的课表条目', 'info')
      return
    }
    setConverting(true)
    try {
      // 全等条目跳过并计数（标题+星期+起止时间全等）
      const inputs: PlanInput[] = []
      let skipped = 0
      for (const c of selectedCourses) {
        const input: PlanInput = {
          title: c.courseName,
          type: 'course',
          repeat: 'weekly',
          weekday: c.weekday,
          startTime: c.startTime,
          endTime: c.endTime,
          location: c.location,
          teacher: c.teacher,
          weeksRaw: c.weeksRaw,
          source: 'schedule-import',
          remind: { enabled: true }
        }
        const duplicated = plans.some((p) => isSameIdentity(input, p))
        if (duplicated) {
          skipped += 1
        } else {
          inputs.push(input)
        }
      }
      if (inputs.length > 0) {
        const created = await planBulkCreate(inputs)
        onSnackbar(
          `已转换 ${created.length} 条为定时提醒${skipped > 0 ? `；${skipped} 条已存在已跳过` : ''}`,
          'success'
        )
      } else {
        onSnackbar(`${skipped} 条已存在已跳过（全部为重复条目）`, 'info')
      }
      setSelected(new Set())
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    } finally {
      setConverting(false)
    }
  }

  const handleDeleteCourse = async (): Promise<void> => {
    if (!deleteTarget) return
    try {
      await courseDelete(deleteTarget.id)
      setSelected((s) => {
        const next = new Set(s)
        next.delete(deleteTarget.id)
        return next
      })
      onSnackbar('已删除课表条目', 'success')
      setDeleteTarget(null)
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  if (courses.length === 0) {
    return (
      <Box sx={{ p: 2.5, maxWidth: 1180, mx: 'auto' }}>
        <Box
          sx={{
            border: '2px dashed',
            borderColor: 'divider',
            borderRadius: 2,
            py: 8,
            textAlign: 'center'
          }}
        >
          <UploadFileIcon color="action" sx={{ fontSize: 48, mb: 1 }} />
          <Typography variant="h6">尚未导入课表</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            导入教务系统 Excel / 普通课表模板 / docx 表格，自动生成课表条目
          </Typography>
          <Button variant="contained" startIcon={<UploadFileIcon />} onClick={onOpenWizard}>
            导入课表
          </Button>
        </Box>
      </Box>
    )
  }

  return (
    <Box sx={{ p: 2.5, maxWidth: 1180, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          已导入课表（{courses.length} 条）
        </Typography>
        <Button startIcon={<RefreshIcon />} sx={{ mr: 1 }} onClick={onOpenWizard}>
          重新导入
        </Button>
      </Box>

      <CoursePreviewList courses={courses} selected={selected} onToggle={toggleOne} onDelete={setDeleteTarget} />

      {/* 底部操作条：全选 + 一键转为定时提醒 */}
      <Box sx={{ display: 'flex', alignItems: 'center', mt: 2, gap: 1 }}>
        <Checkbox checked={allSelected} onChange={toggleAll} />
        <Typography variant="body2">全选 · 已选 {selected.size} 项</Typography>
        <Box sx={{ flex: 1 }} />
        <Button
          variant="contained"
          color="primary"
          startIcon={<NotificationsActiveIcon />}
          disabled={converting || selected.size === 0}
          onClick={() => void handleConvert()}
        >
          {converting ? '转换中…' : '一键转为定时提醒 →'}
        </Button>
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ mt: 0.75, display: 'block' }}>
        转换后条目以「课表转入」来源出现在时间表与今日视图，提醒引擎按其触发；重复条目（标题+星期+起止全等）自动跳过。
      </Typography>

      {/* 删除确认 */}
      <Dialog open={deleteTarget !== null} onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>删除课表条目</DialogTitle>
        <DialogContent>
          <Typography>
            将删除「{deleteTarget?.courseName}」（{weekdayName(deleteTarget?.weekday ?? 1)}{' '}
            {deleteTarget?.startTime}-{deleteTarget?.endTime}）。此操作不可撤销。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)}>取消</Button>
          <Button color="error" variant="contained" onClick={() => void handleDeleteCourse()}>
            删除
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

// =====================================================================
// 共享：可编辑课表草稿列表（导入向导预览 / 确认步共用，支持逐条行内编辑、删行、加行）
// =====================================================================
const WEEKDAY_OPTIONS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

interface EditableCourseListProps {
  courses: CourseEntry[]
  onChange: (id: string, patch: Partial<CourseEntry>) => void
  onDelete: (id: string) => void
}

const EditableCourseList: React.FC<EditableCourseListProps> = ({ courses, onChange, onDelete }) => {
  if (courses.length === 0) {
    return (
      <Alert severity="info" sx={{ py: 3, justifyContent: 'center' }}>
        暂无条目，可点击「添加一行」手动录入
      </Alert>
    )
  }
  return (
    <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 460, overflow: 'auto' }}>
      <Table size="small">
        <TableHead sx={{ position: 'sticky', top: 0, zIndex: 1, bgcolor: 'background.paper' }}>
        {/* ★ sticky 表头：表格横向溢出可滚动时，
            没有它则滚远后表头与数据列无法对齐 */}

          <TableRow>
            <TableCell sx={{ fontWeight: 700, minWidth: 150 }}>课程</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>星期</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>起</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>止</TableCell>
            <TableCell sx={{ fontWeight: 700, minWidth: 90 }}>地点</TableCell>
            <TableCell sx={{ fontWeight: 700, minWidth: 90 }}>教师</TableCell>
            <TableCell sx={{ fontWeight: 700, minWidth: 90 }}>周次</TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>
              操作
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {courses.map((c) => (
            <TableRow key={c.id} hover>
              <TableCell sx={{ p: 0.5 }}>
                <InputBase
                  value={c.courseName}
                  onChange={(e) => onChange(c.id, { courseName: e.target.value })}
                  placeholder="课程名"
                  sx={{ fontSize: 13 }}
                />
              </TableCell>
              <TableCell sx={{ p: 0.5 }}>
                <WheelSelectField
                  className="wheel-field--mini"
                  value={String(c.weekday)}
                  options={WEEKDAY_OPTIONS.map((label, i) => ({ value: String(i + 1), label }))}
                  ariaLabel={`${c.courseName || '课程'}星期`}
                  title="选择星期"
                  onChange={(next) => onChange(c.id, { weekday: Number(next) as Weekday })}
                />
              </TableCell>
              <TableCell sx={{ p: 0.5 }}>
                <WheelPickerField
                  mode="time"
                  className="wheel-field--mini"
                  value={c.startTime}
                  onChange={(next) => onChange(c.id, { startTime: next })}
                  placeholder="HH:mm"
                  ariaLabel={`${c.courseName || '课程'}开始时间`}
                  fallbackValue="08:00"
                  allowClear
                />
              </TableCell>
              <TableCell sx={{ p: 0.5 }}>
                <WheelPickerField
                  mode="time"
                  className="wheel-field--mini"
                  value={c.endTime}
                  onChange={(next) => onChange(c.id, { endTime: next })}
                  placeholder="HH:mm"
                  ariaLabel={`${c.courseName || '课程'}结束时间`}
                  fallbackValue="09:50"
                  allowClear
                />
              </TableCell>
              <TableCell sx={{ p: 0.5 }}>
                <InputBase
                  value={c.location ?? ''}
                  onChange={(e) => onChange(c.id, { location: e.target.value || undefined })}
                  placeholder="地点"
                  sx={{ fontSize: 13 }}
                />
              </TableCell>
              <TableCell sx={{ p: 0.5 }}>
                <InputBase
                  value={c.teacher ?? ''}
                  onChange={(e) => onChange(c.id, { teacher: e.target.value || undefined })}
                  placeholder="教师"
                  sx={{ fontSize: 13 }}
                />
              </TableCell>
              <TableCell sx={{ p: 0.5 }}>
                <InputBase
                  value={c.weeksRaw ?? ''}
                  onChange={(e) => onChange(c.id, { weeksRaw: e.target.value || undefined })}
                  placeholder="如 1-16周"
                  sx={{ fontSize: 13 }}
                />
              </TableCell>
              <TableCell align="right" sx={{ p: 0.5 }}>
                <Tooltip title="删除该条目">
                  <IconButton size="small" onClick={() => onDelete(c.id)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}

// =====================================================================
// 共享：课表条目列表预览（导入预览与条目管理共用，非周课表网格）
// =====================================================================
interface CoursePreviewListProps {
  courses: CourseEntry[]
  selected?: Set<string>
  onToggle?: (id: string) => void
  onDelete?: (c: CourseEntry) => void
}

const CoursePreviewList: React.FC<CoursePreviewListProps> = ({ courses, selected, onToggle, onDelete }) => {
  if (courses.length === 0) {
    return (
      <Alert severity="info" sx={{ py: 3, justifyContent: 'center' }}>
        未解析出课表条目，请检查文件格式或改用其他来源
      </Alert>
    )
  }

  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small">
        <TableHead sx={{ position: 'sticky', top: 0, zIndex: 1, bgcolor: 'background.paper' }}>
        {/* ★ sticky 表头：表格横向溢出可滚动时，
            没有它则滚远后表头与数据列无法对齐 */}

          <TableRow>
            {onToggle && (
              <TableCell sx={{ width: 40, fontWeight: 700 }} />
            )}
            <TableCell sx={{ fontWeight: 700 }}>课程</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>星期</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>时间</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>地点</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>教师</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>周次</TableCell>
            {onDelete && (
              <TableCell align="right" sx={{ fontWeight: 700 }}>
                操作
              </TableCell>
            )}
          </TableRow>
        </TableHead>
        <TableBody>
          {courses.map((c) => (
            <TableRow key={c.id} hover>
              {onToggle && (
                <TableCell sx={{ p: 0.5 }}>
                  <Checkbox size="small" checked={selected?.has(c.id) ?? false} onChange={() => onToggle(c.id)} />
                </TableCell>
              )}
              <TableCell sx={{ fontWeight: 600 }}>{c.courseName}</TableCell>
              <TableCell>{weekdayName(c.weekday)}</TableCell>
              <TableCell>
                {c.startTime}-{c.endTime}
              </TableCell>
              <TableCell>{c.location ?? '—'}</TableCell>
              <TableCell>{c.teacher ?? '—'}</TableCell>
              <TableCell>{c.weeksRaw ? <Chip size="small" label={c.weeksRaw} /> : '—'}</TableCell>
              {onDelete && (
                <TableCell align="right">
                  <Tooltip title="删除该条目">
                    <IconButton size="small" onClick={() => onDelete(c)}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}

export default ScheduleImport
