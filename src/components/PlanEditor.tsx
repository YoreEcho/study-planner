/**
 * 时间表编辑（PRD 界面 2）：周网格（列=周一~周日，行=时段）+ 全部条目列表 + 删除确认
 * - 点击网格中已有条目 → 编辑弹窗
 * - 点击网格空白格 → 新建该时段+星期条目
 * - 全部条目列表（含 once 单次条目）：编辑/删除（删除有确认）
 */
import React, { useEffect, useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Paper from '@mui/material/Paper'
import Chip from '@mui/material/Chip'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import AddIcon from '@mui/icons-material/Add'
import EditIcon from '@mui/icons-material/Edit'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import TableChartIcon from '@mui/icons-material/TableChart'
import type { PlanEntry, Settings, Weekday } from '../types'
import { hmToMinutes, weekdayName } from '../lib/dateUtils'
import EntryDialog from './EntryDialog'
import { planDelete, ipcErrorMessage } from '../ipc'

interface PlanEditorProps {
  plans: PlanEntry[]
  settings: Settings | null
  pendingEdit: PlanEntry | 'new' | null
  onConsumePendingEdit: () => void
  onRefresh: () => Promise<void>
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
}

const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 7]
const TYPE_COLOR: Record<string, 'primary' | 'error' | 'success' | 'default'> = {
  course: 'primary',
  exam: 'error',
  study: 'success',
  custom: 'default'
}

interface TimeSlot {
  startTime: string
  endTime: string
}

const PlanEditor: React.FC<PlanEditorProps> = ({
  plans,
  settings,
  pendingEdit,
  onConsumePendingEdit,
  onRefresh,
  onSnackbar
}) => {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingEntry, setEditingEntry] = useState<PlanEntry | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<PlanEntry | null>(null)
  const [prefill, setPrefill] = useState<{ weekday?: Weekday; startTime?: string; endTime?: string }>({})
  const [goScheduleHint, setGoScheduleHint] = useState(false)

  // 跨视图打开（今日视图"新建/编辑"跳转过来）
  useEffect(() => {
    if (pendingEdit === 'new') {
      setEditingEntry(null)
      setPrefill({})
      setDialogOpen(true)
      onConsumePendingEdit()
    } else if (pendingEdit) {
      setEditingEntry(pendingEdit)
      setPrefill({})
      setDialogOpen(true)
      onConsumePendingEdit()
    }
  }, [pendingEdit, onConsumePendingEdit])

  /** weekly 条目网格数据：时段（唯一 startTime-endTime，升序）× 星期 */
  const weeklyPlans = useMemo(() => plans.filter((p) => p.repeat === 'weekly'), [plans])
  const oncePlans = useMemo(
    () =>
      plans
        .filter((p) => p.repeat === 'once')
        .sort((a, b) => (a.specificDate ?? '').localeCompare(b.specificDate ?? '')),
    [plans]
  )

  const slots: TimeSlot[] = useMemo(() => {
    const seen = new Map<string, TimeSlot>()
    for (const p of weeklyPlans) {
      const key = `${p.startTime}|${p.endTime}`
      if (!seen.has(key)) seen.set(key, { startTime: p.startTime, endTime: p.endTime })
    }
    return Array.from(seen.values()).sort(
      (a, b) => (hmToMinutes(a.startTime) ?? 0) - (hmToMinutes(b.startTime) ?? 0)
    )
  }, [weeklyPlans])

  const plansAt = (slot: TimeSlot, weekday: Weekday): PlanEntry[] =>
    weeklyPlans.filter((p) => p.weekday === weekday && p.startTime === slot.startTime && p.endTime === slot.endTime)

  const openNew = (weekday?: Weekday, slot?: TimeSlot): void => {
    setEditingEntry(null)
    setPrefill({
      weekday,
      startTime: slot?.startTime,
      endTime: slot?.endTime
    })
    setDialogOpen(true)
  }

  const openEdit = (entry: PlanEntry): void => {
    setEditingEntry(entry)
    setPrefill({})
    setDialogOpen(true)
  }

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget) return
    try {
      await planDelete(deleteTarget.id)
      onSnackbar(`已删除「${deleteTarget.title}」`, 'success')
      setDeleteTarget(null)
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  return (
    <Box sx={{ p: 2.5, maxWidth: 1180, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          时间表编辑（学习计划）· 共 {plans.length} 条
        </Typography>
        <Button startIcon={<TableChartIcon />} sx={{ mr: 1 }} onClick={() => setGoScheduleHint(true)}>
          导入课表
        </Button>
        <Button startIcon={<AddIcon />} variant="contained" onClick={() => openNew()}>
          新条目
        </Button>
      </Box>

      {/* ===== 周网格 ===== */}
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={{ tableLayout: 'fixed' }}>
          <TableHead>
            <TableRow>
              <TableCell align="center" sx={{ width: 130, fontWeight: 700 }}>
                时段\星期
              </TableCell>
              {WEEKDAYS.map((w) => (
                <TableCell key={w} align="center" sx={{ fontWeight: 700 }}>
                  {weekdayName(w)}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {slots.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} sx={{ py: 6, textAlign: 'center', color: 'text.secondary' }}>
                  暂无每周重复条目 —— 点击「新条目」或各导入入口开始编排周时间表
                </TableCell>
              </TableRow>
            )}
            {slots.map((slot) => (
              <TableRow key={`${slot.startTime}-${slot.endTime}`} sx={{ height: 72 }}>
                <TableCell align="center" sx={{ fontSize: 12, color: 'text.secondary', whiteSpace: 'pre-line' }}>
                  {slot.startTime}
                  {'\n'}
                  {slot.endTime}
                </TableCell>
                {WEEKDAYS.map((w) => {
                  const cellPlans = plansAt(slot, w)
                  return (
                    <TableCell
                      key={w}
                      onClick={() => {
                        if (cellPlans.length > 0) openEdit(cellPlans[0])
                        else openNew(w, slot)
                      }}
                      sx={{
                        cursor: 'pointer',
                        p: 0.5,
                        verticalAlign: 'top',
                        '&:hover': { bgcolor: 'action.hover' }
                      }}
                    >
                      {cellPlans.map((p) => (
                        <Box
                          key={p.id}
                          sx={{
                            mb: 0.5,
                            p: 0.5,
                            borderRadius: 0.75,
                            bgcolor: `${TYPE_COLOR[p.type] ?? 'default'}.light`,
                            border: 1,
                            borderColor: `${TYPE_COLOR[p.type] ?? 'default'}.main`
                          }}
                        >
                          <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }} noWrap>
                            {p.title}
                          </Typography>
                          {p.location && (
                            <Typography variant="caption" sx={{ display: 'block' }} noWrap>
                              {p.location}
                            </Typography>
                          )}
                        </Box>
                      ))}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="caption" color="text.secondary" sx={{ mt: 0.75, display: 'block' }}>
        点击空白格新建该时段条目；点击已有条目编辑/删除
      </Typography>

      {/* ===== 全部条目列表 ===== */}
      <Typography variant="subtitle1" sx={{ mt: 3, mb: 1 }}>
        每周重复（{weeklyPlans.length}）
      </Typography>
      <AllEntryList entries={weeklyPlans} onEdit={openEdit} onDelete={setDeleteTarget} showWeekday />

      <Typography variant="subtitle1" sx={{ mt: 3, mb: 1 }}>
        单次（{oncePlans.length}）
      </Typography>
      <AllEntryList entries={oncePlans} onEdit={openEdit} onDelete={setDeleteTarget} showDate />

      {/* ===== 条目弹窗 ===== */}
      <EntryDialog
        open={dialogOpen}
        initial={editingEntry}
        settings={settings}
        prefill={prefill}
        onClose={() => setDialogOpen(false)}
        onSaved={onRefresh}
        onSnackbar={onSnackbar}
      />

      {/* ===== 删除确认 ===== */}
      <Dialog open={deleteTarget !== null} onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>确认删除</DialogTitle>
        <DialogContent>
          <Typography>
            将删除条目「{deleteTarget?.title}」（
            {deleteTarget?.repeat === 'weekly'
              ? `${weekdayName(deleteTarget?.weekday ?? 1)} ${deleteTarget?.startTime}-${deleteTarget?.endTime}`
              : `${deleteTarget?.specificDate} ${deleteTarget?.startTime}-${deleteTarget?.endTime}`}
            ）。此操作不可撤销。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)}>取消</Button>
          <Button color="error" variant="contained" onClick={() => void handleDelete()}>
            删除
          </Button>
        </DialogActions>
      </Dialog>

      {/* ===== 导入课表提示（引导到周课表视图）===== */}
      <Dialog open={goScheduleHint} onClose={() => setGoScheduleHint(false)} maxWidth="xs" fullWidth>
        <DialogTitle>导入课表</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            课表导入请在顶部切换到「周课表」视图，点击「导入课表」按钮完成结构化解析；导入后可在周课表视图一键转为定时提醒。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGoScheduleHint(false)}>知道了</Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

/** 全部条目列表（编辑/删除） */
const AllEntryList: React.FC<{
  entries: PlanEntry[]
  onEdit: (e: PlanEntry) => void
  onDelete: (e: PlanEntry) => void
  showWeekday?: boolean
  showDate?: boolean
}> = ({ entries, onEdit, onDelete, showWeekday, showDate }) => {
  if (entries.length === 0) {
    return (
      <Card variant="outlined" className="glass-card" sx={{ p: 2, color: 'text.secondary', fontSize: 14 }}>
        暂无条目
      </Card>
    )
  }
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ fontWeight: 700 }}>时间</TableCell>
            {showWeekday && <TableCell sx={{ fontWeight: 700 }}>星期</TableCell>}
            {showDate && <TableCell sx={{ fontWeight: 700 }}>日期</TableCell>}
            <TableCell sx={{ fontWeight: 700 }}>标题</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>地点</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>类型</TableCell>
            <TableCell sx={{ fontWeight: 700 }}>来源</TableCell>
            <TableCell sx={{ fontWeight: 700 }} align="right">
              操作
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {entries.map((p) => (
            <TableRow key={p.id} hover>
              <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {p.startTime}-{p.endTime}
              </TableCell>
              {showWeekday && <TableCell>{weekdayName(p.weekday ?? 1)}</TableCell>}
              {showDate && <TableCell>{p.specificDate}</TableCell>}
              <TableCell>{p.title}</TableCell>
              <TableCell>{p.location ?? '—'}</TableCell>
              <TableCell>
                <Chip size="small" label={p.type} color={TYPE_COLOR[p.type] ?? 'default'} variant="outlined" />
              </TableCell>
              <TableCell>
                <Chip
                  size="small"
                  label={p.source === 'manual' ? '手动' : p.source === 'doc-import' ? '文档导入' : '课表转入'}
                  variant="outlined"
                />
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                <Tooltip title="编辑">
                  <IconButton size="small" onClick={() => onEdit(p)}>
                    <EditIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title="删除">
                  <IconButton size="small" onClick={() => onDelete(p)}>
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

export default PlanEditor
