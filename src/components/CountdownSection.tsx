/**
 * 倒计日卡片列表（增量 v1.1 / F19 · V3.2 F4 重写 · V5.6 方案 C · V5.7 自适应全量）
 * - 主卡展示全部未过期条目（按剩余天数升序、今天置顶），不截断、不收起、随内容自适应高度
 * - 两列小卡铺满：偶数条正好两列，奇数条最后一张跨满整行
 * - 「管理重要日子」弹窗承载全量列表（含已过期、不可计算日期）与删除/编辑入口
 * - 添加/编辑在独立表单完成：名称、日期、每年重复、类别（任务 / 日子）
 * - 旧数据没有 kind 字段时按名称自动归类（纯函数见 lib/countdownUrgency.ts）
 * - V5.7 分档：任务 余 1~3 天红（紧急）/ 4~7 天橙（临近）/ >7 天品牌色（充裕）/
 *   当天品牌；日子（寒假、生日等）走蓝灰 event 档，不红不黄；已过灰显
 */
import React, { useEffect, useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import TextField from '@mui/material/TextField'
import WheelPickerField from './WheelPicker'
import FormControlLabel from '@mui/material/FormControlLabel'
import Switch from '@mui/material/Switch'
import DeleteIcon from '@mui/icons-material/Delete'
import AddIcon from '@mui/icons-material/Add'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import type { ImportantDay, ImportantDayKind } from '../types'
import { diffDays, formatChineseDate, isValidDateStr, todayStr } from '../lib/dateUtils'
import {
  buildCountdownItems,
  countdownTierLabel,
  inferImportantDayKind,
  resolveCountdownTier,
  resolveImportantDayKind,
} from '../lib/countdownUrgency'
import { daysCreate, daysDelete, daysUpdate, ipcErrorMessage } from '../ipc'

interface CountdownSectionProps {
  days: ImportantDay[]
  onRefresh: () => Promise<void>
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
  /** 标题栏的「添加」按钮递增此值；倒计日区块收到后打开新增表单。 */
  addRequest?: number
}

interface DayForm {
  name: string
  date: string
  repeatYearly: boolean
  kind: ImportantDayKind
}

const emptyForm: DayForm = { name: '', date: '', repeatYearly: false, kind: 'task' }

type DialogMode = 'manage' | 'form' | null

const KIND_OPTIONS: ReadonlyArray<{ value: ImportantDayKind; label: string; desc: string }> = [
  { value: 'task', label: '任务', desc: '考试、截止、提交等，临近会提醒' },
  { value: 'event', label: '日子', desc: '寒假、生日、纪念日等，不红不黄' },
]

const CountdownSection: React.FC<CountdownSectionProps> = ({ days, onRefresh, onSnackbar, addRequest = 0 }) => {
  const today = todayStr()
  const [dialogMode, setDialogMode] = useState<DialogMode>(null)
  const [fromManage, setFromManage] = useState(false)
  const [editing, setEditing] = useState<ImportantDay | null>(null)
  const [kindTouched, setKindTouched] = useState(false)
  const [form, setForm] = useState<DayForm>(emptyForm)
  const [formError, setFormError] = useState<string>('')
  /** 管理弹窗里「已过期 N 项」区的展开态（默认收起，不占列表） */
  const [pastOpen, setPastOpen] = useState<boolean>(false)
  /** 待确认删除的目标；null = 未打开确认框 */
  const [pendingDelete, setPendingDelete] = useState<ImportantDay | null>(null)

  /** 主卡：全部未过期条目，今天置顶 → 剩余天数升序，无上限（V5.7）。 */
  const upcoming = useMemo(() => buildCountdownItems(days, today), [days, today])

  const openAdd = (source: 'header' | 'manage'): void => {
    setEditing(null)
    setForm(emptyForm)
    setFormError('')
    setKindTouched(false)
    setPastOpen(false)
    setFromManage(source === 'manage')
    setDialogMode('form')
  }

  const openEdit = (day: ImportantDay, source: 'card' | 'manage'): void => {
    setEditing(day)
    setForm({
      name: day.name,
      date: day.date,
      repeatYearly: day.repeatYearly,
      kind: resolveImportantDayKind(day),
    })
    setFormError('')
    setKindTouched(false)
    setPastOpen(false)
    setFromManage(source === 'manage')
    setDialogMode('form')
  }

  const openManage = (): void => {
    setEditing(null)
    setPastOpen(false)
    setDialogMode('manage')
  }

  useEffect(() => {
    if (!addRequest) return
    setEditing(null)
    setForm(emptyForm)
    setFormError('')
    setKindTouched(false)
    setPastOpen(false)
    setFromManage(false)
    setDialogMode('form')
  }, [addRequest])

  const validateForm = (): boolean => {
    if (!form.name.trim()) {
      setFormError('请填写名称')
      return false
    }
    if (!isValidDateStr(form.date)) {
      setFormError('请填写合法日期（YYYY-MM-DD）')
      return false
    }
    setFormError('')
    return true
  }

  const handleSave = async (): Promise<void> => {
    if (!validateForm()) return
    try {
      if (editing) {
        await daysUpdate({
          ...editing,
          name: form.name.trim(),
          date: form.date,
          repeatYearly: form.repeatYearly,
          kind: form.kind,
        })
        onSnackbar('已更新重要日子', 'success')
      } else {
        await daysCreate({
          name: form.name.trim(),
          date: form.date,
          repeatYearly: form.repeatYearly,
          kind: form.kind,
        })
        onSnackbar('已添加重要日子', 'success')
      }
      setEditing(null)
      setDialogMode(fromManage ? 'manage' : null)
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  /**
   * 名称变化时自动归类（用户手动点过类别后不再覆盖）。
   * 每年重复默认归为「日子」；如果用户主动改回任务，则尊重手动选择。
   */
  const handleNameChange = (name: string): void => {
    setForm((f) => ({
      ...f,
      name,
      kind: kindTouched || f.repeatYearly ? f.kind : inferImportantDayKind(name, false),
    }))
  }

  const handleRepeatChange = (checked: boolean): void => {
    setForm((f) => ({
      ...f,
      repeatYearly: checked,
      kind: checked ? 'event' : f.kind,
    }))
    if (checked) setKindTouched(true)
  }

  const handleDelete = async (): Promise<void> => {
    if (pendingDelete === null) return
    const target = pendingDelete
    try {
      await daysDelete(target.id)
      onSnackbar(`已删除「${target.name}」`, 'success')
      setPendingDelete(null)
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  /** 单条日期剩余天数（不含年度重复滚动 / 非法日期），仅用于管理弹窗分组 */
  const remainOf = (d: ImportantDay): number => {
    const t = d.repeatYearly ? null : d.date
    if (!t || !isValidDateStr(t)) return Number.NaN
    return diffDays(t, today)
  }

  /** 未过期条目按主卡同顺序排列；紧接着附上不可计算日期（若有）。
   *  已过期条目单独一组，按最近过期在前排序。 */
  const invalidDays = days.filter((d) => !isValidDateStr(d.date))
  const activeDays: ImportantDay[] = [...upcoming.map((item) => item.day), ...invalidDays]
  const pastDays: ImportantDay[] = days
    .filter((d) => {
      const r = remainOf(d)
      return Number.isFinite(r) && r < 0
    })
    .sort((a, b) => remainOf(b) - remainOf(a))

  const renderDayRow = (d: ImportantDay): React.ReactElement => {
    const remain = remainOf(d)
    const kind = resolveImportantDayKind(d)
    const tier = Number.isFinite(remain) ? resolveCountdownTier(remain, kind) : null
    const dateLabel = isValidDateStr(d.date) ? formatChineseDate(d.date) : '日期不可计算'
    return (
      <li key={d.id} className="cd-manage-row">
        <button
          type="button"
          className="cd-row-main"
          onClick={() => openEdit(d, 'manage')}
          aria-label={`编辑${d.name}`}
        >
          <span className="cd-row-name">
            <span className="cd-row-title">{d.name}</span>
            <span className={`cd-kind-pill ${kind}`}>{kind === 'event' ? '日子' : '任务'}</span>
            {tier === 'past' && <span className="cd-badge past">已过</span>}
            {kind === 'task' && tier !== null && tier !== 'past' && (
              <span className={`cd-badge ${tier}`}>{countdownTierLabel(tier)}</span>
            )}
          </span>
          <span className="cd-row-meta">
            {d.repeatYearly ? '每年重复 · ' : ''}
            {dateLabel}
          </span>
        </button>
        <button
          type="button"
          className="cd-row-delete"
          onClick={() => setPendingDelete(d)}
          aria-label={`删除${d.name}`}
          title="删除"
        >
          <DeleteIcon fontSize="small" aria-hidden="true" />
        </button>
      </li>
    )
  }

  const daysTotal = days.length

  return (
    <Box className="cd-root">
      <Box className="cd-wrap">
        {upcoming.map(({ day, target, remain, tier, kind }) => {
          const isToday = remain === 0
          const dateText = formatChineseDate(target)
          const dayText = isToday ? '今天' : `还有 ${remain} 天`
          const stateText = kind === 'event' ? '日子' : countdownTierLabel(tier)
          // 今天且是任务时不渲染状态，保持 V3.2 的「今天整块品牌色」极简；日子与其它情况显示类别/档位
          const showState = !(isToday && kind === 'task')
          return (
            <Box
              key={day.id}
              className={`cd-card ${tier}`}
              role="button"
              tabIndex={0}
              title="点击编辑"
              aria-label={`${day.name}${day.repeatYearly ? '，每年重复' : ''}，${kind === 'event' ? '日子' : '任务'}，${dayText}，${dateText}，点击编辑`}
              onClick={() => openEdit(day, 'card')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  openEdit(day, 'card')
                }
              }}
            >
              <Box className="cd-card-head">
                <Box className="cd-card-name">
                  <span className="cd-card-title" title={day.name}>{day.name}</span>
                  {day.repeatYearly && <span className="cd-year">每年</span>}
                </Box>
                {showState && (
                  <Box component="span" className="cd-card-state">
                    <span className="cd-state-dot" aria-hidden="true" />
                    {stateText}
                  </Box>
                )}
              </Box>
              <Box className="cd-card-count">
                <span className={isToday ? 'cd-card-n is-today' : 'cd-card-n'}>
                  {isToday ? '今天' : remain}
                </span>
                {!isToday && <span className="cd-card-u">天后</span>}
              </Box>
              <Box className="cd-card-date">{dateText}</Box>
            </Box>
          )
        })}

        {upcoming.length === 0 && (
          <Box className="cd-empty">
            <div className="cd-empty-title">还没有倒计日</div>
            <div className="cd-empty-desc">添加考试、假期或截止日期，剩余天数会自动计算。</div>
          </Box>
        )}
      </Box>

      {daysTotal > 0 && (
        <button type="button" className="cd-view-all" onClick={openManage} aria-haspopup="dialog">
          <span>
            管理重要日子 <span className="cd-view-count">{daysTotal}</span>
          </span>
          <ChevronRightIcon fontSize="inherit" aria-hidden="true" />
        </button>
      )}

      {/* 管理弹窗：全量条目 + 过期折叠区 + 添加/编辑/删除入口 */}
      <Dialog
        open={dialogMode === 'manage'}
        onClose={() => setDialogMode(null)}
        maxWidth="sm"
        fullWidth
        aria-labelledby="cd-manage-title"
        slotProps={{ paper: { className: 'cd-dialog' } }}
      >
        <DialogTitle id="cd-manage-title" className="cd-dialog-title">
          管理重要日子 <span className="cd-dialog-count">{daysTotal}</span>
        </DialogTitle>
        <DialogContent dividers className="cd-dialog-content">
          {daysTotal === 0 ? (
            <Box className="cd-manage-empty">
              <div className="cd-manage-empty-title">还没有重要日子</div>
              <div className="cd-manage-empty-desc">点下方「添加日子」，记下考试、假期或值得期待的一天。</div>
            </Box>
          ) : (
            <>
              {activeDays.length > 0 && (
                <section aria-label="即将到来">
                  <div className="cd-manage-title">
                    即将到来 <span className="cd-manage-count">{activeDays.length}</span>
                  </div>
                  <ul className="cd-manage-list">{activeDays.map(renderDayRow)}</ul>
                </section>
              )}
              {pastDays.length > 0 && (
                <section aria-label="已过期" className={activeDays.length > 0 ? 'cd-manage-section' : ''}>
                  <button
                    type="button"
                    className="cd-past-toggle"
                    aria-expanded={pastOpen}
                    onClick={() => setPastOpen((v) => !v)}
                  >
                    <span className="cd-past-chevron" aria-hidden="true">{pastOpen ? '▾' : '▸'}</span>
                    <span>
                      已过期 <span className="cd-manage-count">{pastDays.length}</span> 项
                    </span>
                    <span className="cd-past-toggle-hint">{pastOpen ? '点击收起' : '点击展开'}</span>
                  </button>
                  {pastOpen && <ul className="cd-manage-list">{pastDays.map(renderDayRow)}</ul>}
                </section>
              )}
            </>
          )}
        </DialogContent>
        <DialogActions className="cd-dialog-actions">
          <Button onClick={() => openAdd('manage')} startIcon={<AddIcon />} className="cd-btn-soft">
            添加日子
          </Button>
          <Button onClick={() => setDialogMode(null)} className="cd-btn-ghost">
            完成
          </Button>
        </DialogActions>
      </Dialog>

      {/* 添加 / 编辑表单：独立于管理列表，返回时回到列表 */}
      <Dialog
        open={dialogMode === 'form'}
        onClose={() => setDialogMode(null)}
        maxWidth="sm"
        fullWidth
        aria-labelledby="cd-form-title"
        slotProps={{ paper: { className: 'cd-dialog cd-form-dialog' } }}
      >
        <DialogTitle id="cd-form-title" className="cd-dialog-title">
          {editing ? '编辑重要日子' : '添加重要日子'}
        </DialogTitle>
        <DialogContent dividers className="cd-dialog-content">
          <Box className="cd-form-grid">
            <TextField
              label="名称"
              placeholder="如：高等数学期末考试、寒假"
              value={form.name}
              onChange={(e) => handleNameChange(e.target.value)}
              helperText="会按名称自动归类，也可以手动改"
              fullWidth
              autoFocus
            />
            <div className="cd-form-field">
              <div className="cd-form-label" id="cd-kind-label">类别</div>
              <div className="cd-kind-picker" role="radiogroup" aria-labelledby="cd-kind-label">
                {KIND_OPTIONS.map((opt) => {
                  const active = form.kind === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`cd-kind-opt ${opt.value}${active ? ' is-active' : ''}`}
                      onClick={() => {
                        setForm((f) => ({ ...f, kind: opt.value }))
                        setKindTouched(true)
                      }}
                    >
                      <span className="cd-kind-opt-head">
                        <span className="cd-kind-mark" aria-hidden="true" />
                        <span className="cd-kind-opt-name">{opt.label}</span>
                      </span>
                      <span className="cd-kind-opt-desc">{opt.desc}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            <WheelPickerField
              mode="date"
              label="日期"
              value={form.date}
              onChange={(next) => setForm((f) => ({ ...f, date: next }))}
              placeholder="2027-01-12"
              fallbackValue={todayStr()}
              error={formError !== '' && !isValidDateStr(form.date)}
              helperText={formError || undefined}
              style={{ width: '100%' }}
            />
            <FormControlLabel
              control={
                <Switch
                  checked={form.repeatYearly}
                  onChange={(e) => handleRepeatChange(e.target.checked)}
                />
              }
              label="每年重复（生日、纪念日等，自动滚到下一次）"
            />
          </Box>
        </DialogContent>
        <DialogActions className="cd-dialog-actions">
          <Button
            onClick={() => setDialogMode(fromManage ? 'manage' : null)}
            className="cd-btn-ghost"
          >
            {fromManage ? '返回' : '取消'}
          </Button>
          <Button variant="contained" onClick={() => void handleSave()} className="cd-btn-primary">
            保存
          </Button>
        </DialogActions>
      </Dialog>

      {/* 删除二次确认：回显名称+日期；确认按钮用危险红，不用主按钮蓝 */}
      <Dialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        maxWidth="xs"
        fullWidth
        aria-labelledby="cd-delete-title"
        slotProps={{ paper: { className: 'cd-dialog cd-delete-dialog' } }}
      >
        <DialogTitle id="cd-delete-title" className="cd-dialog-title">删除重要日子？</DialogTitle>
        <DialogContent dividers className="cd-dialog-content">
          <Box sx={{ mt: 0.5 }}>
            <Box sx={{ fontWeight: 700, color: 'var(--ink)' }}>
              {pendingDelete?.name}
            </Box>
            <Box sx={{ mt: 0.5, color: 'var(--muted)' }}>
              {pendingDelete ? formatChineseDate(pendingDelete.date) : ''}
              {pendingDelete?.repeatYearly ? '（每年重复）' : ''}
            </Box>
            <Box sx={{ mt: 1.5, color: 'var(--danger)' }}>删除后不可恢复。</Box>
          </Box>
        </DialogContent>
        <DialogActions className="cd-dialog-actions">
          <Button onClick={() => setPendingDelete(null)} className="cd-btn-ghost">取消</Button>
          <Button variant="contained" color="error" onClick={() => void handleDelete()}>
            删除
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

export default CountdownSection
