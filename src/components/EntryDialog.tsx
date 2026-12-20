/**
 * 条目新增/编辑弹窗（PRD 界面 2）
 * - weekly/once 二选一联动校验（weekly 必填星期；once 必填日期）
 * - 分钟粒度时间（HH:mm）
 * - 提醒开关 + 单条提前分钟数（缺省用全局值）
 * - 编辑态（initial 非空）提供「删除」入口（带确认），承接原时间表编辑的删除能力
 */
import React, { useEffect, useState } from 'react'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Button from '@mui/material/Button'
import TextField from '@mui/material/TextField'
import FormControlLabel from '@mui/material/FormControlLabel'
import Switch from '@mui/material/Switch'
import FormControl from '@mui/material/FormControl'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import FormLabel from '@mui/material/FormLabel'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import type { EntryType, PlanEntry, PlanInput, Settings, Weekday } from '../types'
import { isValidDateStr, isValidHM, todayStr, weekdayName } from '../lib/dateUtils'
import { WheelPickerField, WheelSelectField } from './WheelPicker'
import { planCreate, planUpdate, planDelete, ipcErrorMessage } from '../ipc'

interface EntryDialogProps {
  open: boolean
  initial: PlanEntry | null // null = 新建
  settings: Settings | null
  prefill?: { weekday?: Weekday; startTime?: string; endTime?: string } // 新建时的预填（网格空白格点击）
  onClose: () => void
  onSaved: () => Promise<void>
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
}

interface FormState {
  title: string
  repeat: 'weekly' | 'once'
  weekday: Weekday | ''
  specificDate: string
  startTime: string
  endTime: string
  location: string
  teacher: string
  weeksRaw: string
  type: EntryType
  remindEnabled: boolean
  useCustomAdvance: boolean
  advanceMinutes: string
}

/** 提前量规整：四舍五入 snap 到 5 的倍数，钳 0..120（防御脏数据） */
function snapAdvanceMinutes(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.round(Math.min(120, Math.max(0, v)) / 5) * 5
}

function toForm(initial: PlanEntry | null, settings: Settings | null, prefill?: { weekday?: Weekday; startTime?: string; endTime?: string }): FormState {
  const defaultAdvance = settings?.remindAdvanceMinutes ?? 10
  if (initial) {
    const custom = initial.remind.advanceMinutes != null && initial.remind.advanceMinutes !== defaultAdvance
    return {
      title: initial.title,
      repeat: initial.repeat,
      weekday: initial.weekday ?? '',
      specificDate: initial.specificDate ?? '',
      startTime: initial.startTime,
      endTime: initial.endTime,
      location: initial.location ?? '',
      teacher: initial.teacher ?? '',
      weeksRaw: initial.weeksRaw ?? '',
      type: initial.type,
      remindEnabled: initial.remind.enabled,
      useCustomAdvance: custom,
      advanceMinutes: String(initial.remind.advanceMinutes ?? defaultAdvance)
    }
  }
  return {
    title: '',
    repeat: 'weekly',
    weekday: prefill?.weekday ?? 1,
    specificDate: '',
    startTime: prefill?.startTime ?? '',
    endTime: prefill?.endTime ?? '',
    location: '',
    teacher: '',
    weeksRaw: '',
    type: 'study',
    remindEnabled: true,
    useCustomAdvance: false,
    advanceMinutes: String(defaultAdvance)
  }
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

const EntryDialog: React.FC<EntryDialogProps> = ({ open, initial, settings, prefill, onClose, onSaved, onSnackbar }) => {
  const [form, setForm] = useState<FormState>(() => toForm(initial, settings, prefill))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  useEffect(() => {
    if (open) {
      setForm(toForm(initial, settings, prefill))
      setErrors({})
      setConfirmDeleteOpen(false)
    }
  }, [open, initial, settings, prefill])

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]): void => {
    setForm((f) => ({ ...f, [key]: value }))
  }

  /** 联动校验：weekly↔weekday 必填；once↔specificDate 必填 */
  const validate = (): boolean => {
    const e: Record<string, string> = {}
    if (!form.title.trim()) e.title = '请填写标题'
    if (!isValidHM(form.startTime)) e.startTime = '开始时间须为 HH:mm'
    if (!isValidHM(form.endTime)) e.endTime = '结束时间须为 HH:mm'
    else if (form.endTime === form.startTime) e.endTime = '结束时间不能等于开始时间'
    if (form.repeat === 'weekly' && form.weekday === '') e.weekday = '每周重复必须选择星期'
    if (form.repeat === 'once' && !isValidDateStr(form.specificDate)) e.specificDate = '请填写合法日期（YYYY-MM-DD）'
    if (form.useCustomAdvance) {
      const n = Number(form.advanceMinutes)
      if (!Number.isFinite(n) || n < 0 || n > 120) e.advanceMinutes = '提前分钟数须为 0-120'
    }
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const handleSave = async (): Promise<void> => {
    if (!validate()) return
    const input: PlanInput = {
      title: form.title.trim(),
      type: form.type,
      repeat: form.repeat,
      weekday: form.repeat === 'weekly' ? (form.weekday as Weekday) : undefined,
      specificDate: form.repeat === 'once' ? form.specificDate : undefined,
      startTime: form.startTime,
      endTime: form.endTime,
      location: form.location.trim() || undefined,
      teacher: form.teacher.trim() || undefined,
      weeksRaw: form.weeksRaw.trim() || undefined,
      source: initial?.source ?? 'manual',
      remind: {
        enabled: form.remindEnabled,
        advanceMinutes: form.useCustomAdvance ? snapAdvanceMinutes(Number(form.advanceMinutes)) : undefined
      }
    }
    try {
      if (initial) {
        await planUpdate({ ...initial, ...input })
        onSnackbar('已保存修改', 'success')
      } else {
        await planCreate(input)
        onSnackbar('已创建条目', 'success')
      }
      onClose()
      await onSaved()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  /** 删除当前编辑中的条目（仅编辑态可用）：确认后删除 → 提示 → 刷新 → 关闭 */
  const handleDelete = async (): Promise<void> => {
    if (!initial) return
    try {
      await planDelete(initial.id)
      onSnackbar(`已删除「${initial.title}」`, 'success')
      setConfirmDeleteOpen(false)
      await onSaved()
      onClose()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  const defaultAdvance = settings?.remindAdvanceMinutes ?? 10

  return (
    <>
      {/* ★★ 表单包裹：Enter 提交（2026-10-06 新增）。
          原实现整个对话框没有一个 <form>，Enter 键无任何作用 ——
          用户在「标题」里打完字、按习惯按 Enter，什么都不会发生。
          这是表单可用性的基本预期，不是增强功能。
          用原生 form + onSubmit 而非给每个 TextField 挂 onKeyDown：
            ① 一次绑定对所有输入框生效，新增字段时不会漏；
            ② 顺带修好「浏览器原生的表单提交语义」（例如 autofill 后按 Enter）。
          ⚠️ 副作用：表单内<button> 默认 type=submit，
            所以「取消」「删除」两个按钮都必须显式写 type="button"（见下）。
            当前表单内无 multiline 字段，故不需要「Enter 在多行框内换行」的额外豁免；
            若日后加入备注/详情类多行框，须在那个 TextField 上单独处理。 */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void handleSave()
        }}
      >
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle>{initial ? '编辑条目' : '新建条目'}</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ display: 'grid', gap: 2, pt: 0.5 }}>
          <TextField
            label="标题"
            value={form.title}
            onChange={(e) => setField('title', e.target.value)}
            fullWidth
            autoFocus
            error={Boolean(errors.title)}
            helperText={errors.title}
            placeholder="如：高等数学复习"
          />

          {/* 重复方式：weekly / once 二选一 */}
          <FormControl>
            <FormLabel>重复方式</FormLabel>
            <RadioGroup
              row
              value={form.repeat}
              onChange={(e) => setField('repeat', e.target.value as 'weekly' | 'once')}
            >
              <FormControlLabel value="weekly" control={<Radio />} label="每周重复" />
              <FormControlLabel value="once" control={<Radio />} label="仅一次" />
            </RadioGroup>
          </FormControl>

          {/* weekly → 星期；once → 日期（联动切换） */}
          {form.repeat === 'weekly' ? (
            <WheelSelectField
              label="星期"
              value={form.weekday === '' ? '' : String(form.weekday)}
              options={WEEKDAY_SELECT_OPTIONS}
              onChange={(next) => setField('weekday', Number(next) as Weekday)}
              error={Boolean(errors.weekday)}
              helperText={errors.weekday || undefined}
              style={{ width: '100%' }}
            />
          ) : (
            <WheelPickerField
              mode="date"
              label="日期"
              value={form.specificDate}
              onChange={(next) => setField('specificDate', next)}
              placeholder={todayStr()}
              error={Boolean(errors.specificDate)}
              helperText={errors.specificDate || undefined}
              fallbackValue={todayStr()}
              style={{ width: '100%' }}
            />
          )}

          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <WheelPickerField
              mode="time"
              label="开始时间"
              value={form.startTime}
              onChange={(next) => setField('startTime', next)}
              placeholder="14:00"
              fallbackValue="14:00"
              error={Boolean(errors.startTime)}
              helperText={errors.startTime || undefined}
              style={{ width: '100%' }}
            />
            <WheelPickerField
              mode="time"
              label="结束时间"
              value={form.endTime}
              onChange={(next) => setField('endTime', next)}
              placeholder="16:00"
              fallbackValue="16:00"
              error={Boolean(errors.endTime)}
              helperText={errors.endTime || '结束时间早于开始时间视为跨零点条目（归属开始日）'}
              style={{ width: '100%' }}
            />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField
              label="地点（可选）"
              value={form.location}
              onChange={(e) => setField('location', e.target.value)}
              placeholder="思源302 / 自习"
            />
            <WheelSelectField
              label="类型"
              value={form.type}
              options={TYPE_SELECT_OPTIONS}
              onChange={(next) => setField('type', next as EntryType)}
              style={{ width: '100%' }}
            />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField
              label="教师（可选，课表导入时解析）"
              value={form.teacher}
              onChange={(e) => setField('teacher', e.target.value)}
            />
            <TextField
              label="周次原文（可选，存档不生效）"
              value={form.weeksRaw}
              onChange={(e) => setField('weeksRaw', e.target.value)}
              placeholder="1-16周 单周"
            />
          </Box>

          {/* 提醒开关 + 单条提前分钟 */}
          <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
            <FormControlLabel
              control={<Switch checked={form.remindEnabled} onChange={(e) => setField('remindEnabled', e.target.checked)} />}
              label="启用提醒"
            />
            {form.remindEnabled && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 1 }}>
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={form.useCustomAdvance}
                      onChange={(e) => setField('useCustomAdvance', e.target.checked)}
                    />
                  }
                  label="单条覆盖提前量"
                />
                {form.useCustomAdvance ? (
                  <TextField
                    size="small"
                    label="提前分钟"
                    value={form.advanceMinutes}
                    onChange={(e) => setField('advanceMinutes', e.target.value)}
                    onBlur={() => {
                      const raw = Number(form.advanceMinutes)
                      setField('advanceMinutes', String(snapAdvanceMinutes(Number.isFinite(raw) ? raw : 0)))
                    }}
                    sx={{ width: 130 }}
                    error={Boolean(errors.advanceMinutes)}
                    helperText={errors.advanceMinutes}
                  />
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    提前 {defaultAdvance} 分钟（全局默认，可在设置中修改）
                  </Typography>
                )}
              </Box>
            )}
          </Box>
        </Box>
      </DialogContent>
      <DialogActions>
        {initial && (
          <Button
            color="error"
            sx={{ mr: 'auto' }}
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
          >
            删除
          </Button>
        )}
        {/* ⚠️ 取消必须显式 type="button"：<button> 在 form 内的默认 type 是 submit，
            不写就会变成「点取消反而保存并关闭」。这类 bug 在
            「聚焦标题框→点取消」的路径下才会暴露，测试很容易漏。 */}
        <Button type="button" onClick={onClose}>取消</Button>
        {/* ★ type="submit" 让 Enter 与点击走同一条 handleSave 路径 ——
            两者若各写一份onClick/onSubmit，日后加校验时极易只改一处。
            MUI Button 渲染原生 <button>，type 属性直通，无需额外配置。 */}
        <Button variant="contained" type="submit">
          保存
        </Button>
      </DialogActions>
      </Dialog>
      </form>

      {/* ===== 删除确认（仅编辑态可见的「删除」按钮触发）===== */}
      <Dialog open={confirmDeleteOpen} onClose={() => setConfirmDeleteOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>确认删除</DialogTitle>
        <DialogContent>
          <Typography>
            将删除条目「{initial?.title}」（
            {initial?.repeat === 'weekly'
              ? `${weekdayName(initial?.weekday ?? 1)} ${initial?.startTime}-${initial?.endTime}`
              : `${initial?.specificDate} ${initial?.startTime}-${initial?.endTime}`}
            ）。此操作不可撤销。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDeleteOpen(false)}>取消</Button>
          <Button color="error" variant="contained" onClick={() => void handleDelete()}>
            删除
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

export default EntryDialog
