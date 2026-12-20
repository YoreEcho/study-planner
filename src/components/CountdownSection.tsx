/**
 * 倒计日卡片列表（增量 v1.1 / F19 · V3.2 F4 重写）
 * - 按剩余天数升序展示最近 5 条；当天显示"今天"并置顶
 * - repeatYearly=true 取未来最近周年日（今年已过取明年，2/29 退化取 3/1）
 * - 管理弹窗增删改（+ 添加日子入口）
 *
 * V3.2 F4 终审决策：
 * - **删除进度条**（原 remain/365 装饰性进度条）与一切进度类文案
 *   （「还有 N 天」「已度过 X 天 / 全程 Y 天」），改为极简左右分栏数字卡
 * - 紧急度用**颜色三重编码**：左侧 4px 色条 + 数字色 + 名称旁小徽章
 *   ≤7 天红 / 8~30 天橙 / >30 天品牌色 / 今天品牌实底 / 已过灰显
 * - 「每年」徽章保留；行高收紧到 ~60px
 * - 分档逻辑抽到 lib/countdownUrgency.ts（纯函数，可单测）
 */
import React, { useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import TextField from '@mui/material/TextField'
import WheelPickerField from './WheelPicker'
import FormControlLabel from '@mui/material/FormControlLabel'
import Switch from '@mui/material/Switch'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import ListItemSecondaryAction from '@mui/material/ListItemSecondaryAction'
import EditIcon from '@mui/icons-material/Edit'
import DeleteIcon from '@mui/icons-material/DeleteOutlined'
import AddIcon from '@mui/icons-material/Add'
import type { ImportantDay } from '../types'
import { diffDays, formatChineseDate, isValidDateStr, todayStr } from '../lib/dateUtils'
import { buildCountdownItems, countdownTierLabel, resolveCountdownTier } from '../lib/countdownUrgency'
import { daysCreate, daysDelete, daysUpdate, ipcErrorMessage } from '../ipc'

interface CountdownSectionProps {
  days: ImportantDay[]
  onRefresh: () => Promise<void>
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
}

interface DayForm {
  name: string
  date: string
  repeatYearly: boolean
}

const emptyForm: DayForm = { name: '', date: '', repeatYearly: false }

const CountdownSection: React.FC<CountdownSectionProps> = ({ days, onRefresh, onSnackbar }) => {
  const today = todayStr()
  const [manageOpen, setManageOpen] = useState(false)
  const [editing, setEditing] = useState<ImportantDay | null>(null)
  const [form, setForm] = useState<DayForm>(emptyForm)
  const [formError, setFormError] = useState<string>('')
  /** 管理弹窗里「已过期 N 项」区的展开态。**默认 false = 收起**：
      已过条目不应默认占据列表，但也绝不能彻底消失（见下方 pastDays 注释）。 */
  const [pastOpen, setPastOpen] = useState<boolean>(false)

  /** 排序 + 分档：今天置顶 → 剩余天数升序（已过期排最后）→ 取前 5 */
  const upcoming = useMemo(() => buildCountdownItems(days, today, 5), [days, today])

  const openAdd = (): void => {
    setEditing(null)
    setForm(emptyForm)
    setFormError('')
    setPastOpen(false)
    setManageOpen(true)
  }

  const openEdit = (day: ImportantDay): void => {
    setEditing(day)
    setForm({ name: day.name, date: day.date, repeatYearly: day.repeatYearly })
    setFormError('')
    setPastOpen(false)
    setManageOpen(true)
  }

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
        await daysUpdate({ ...editing, name: form.name.trim(), date: form.date, repeatYearly: form.repeatYearly })
        onSnackbar('已更新重要日子', 'success')
      } else {
        await daysCreate({ name: form.name.trim(), date: form.date, repeatYearly: form.repeatYearly })
        onSnackbar('已添加重要日子', 'success')
      }
      setManageOpen(false)
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  /** ★ 待确认删除的目标；null = 未打开确认框。
 *  原实现点删除图标直接 daysDelete，无任何二次确认 —— 而倒计日是用户手写的
 *  「高考 / 复试 / 报名截止」类不可再生信息，误点一次数据就没了，
 *  且删除后 snackbar 只说「已删除」，用户连删的是哪条都来不及看清。
 *  改为显式确认，并在文案里回显「名称 + 日期」，让用户能确认删的是哪条。 */
const [pendingDelete, setPendingDelete] = useState<ImportantDay | null>(null)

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

  /** ★ 管理弹窗列表的 remain 计算 —— **已收敛到 lib 层**：
   *   直接复用 `lib/dateUtils` 的 `diffDays(a, b)`（a - b 的天数差，按本地零点计算），
   *   与 `lib/countdownUrgency` 里的用法同源；此处不再内联重算天数公式。
   *   抽成函数只为让「未过期 / 已过期」两个列表复用同一判据，不改语义。
   *
   *   ⚠️ repeatYearly 条目的 t 取 null → remain 为 NaN → 按下面的判据**永远不会
   *      被判为已过**，会一直留在未过期列表里。这是刻意保留的正确行为：年度重复
   *      条目过期后会自动滚到未来最近的周年日，不存在"已过"一说。不要"顺手修"它。
   *
   *   ⚠️ 非法的 date 字符串同样得 NaN，同样不算已过 —— 与上同源。 */
  const remainOf = (d: ImportantDay): number => {
    const t = d.repeatYearly ? null : d.date
    if (!t || !isValidDateStr(t)) return Number.NaN
    return diffDays(t, today)
  }

  /** 未过期 / 已过期拆分，保持 days 原顺序（push 天然保序，与原先直接 map days 一致）。
   *  已过 = remain 为有限数且 < 0；NaN（repeatYearly / 非法日期）归入未过期侧。 */
  const activeDays: ImportantDay[] = []
  const pastDays: ImportantDay[] = []
  for (const d of days) {
    const r = remainOf(d)
    if (Number.isFinite(r) && r < 0) pastDays.push(d)
    else activeDays.push(d)
  }

  /** 单行渲染（未过期 / 已过期两个列表共用，样式与原先完全一致：徽章 + 编辑/删除照旧）。 */
  const renderDayRow = (d: ImportantDay): React.ReactElement => {
    const remain = remainOf(d)
    const tier = resolveCountdownTier(remain)
    return (
      <ListItem key={d.id} divider sx={{ pr: 10 }}>
        <ListItemText
          primary={
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
              {d.name}
              {Number.isFinite(remain) && (
                <span className={`cd-badge ${tier}`}>{countdownTierLabel(tier)}</span>
              )}
            </Box>
          }
          secondary={`${d.date}${d.repeatYearly ? ' · 每年重复' : ''}`}
        />
        <ListItemSecondaryAction>
          <Tooltip title="编辑">
            <IconButton size="small" onClick={() => openEdit(d)}>
              <EditIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="删除">
            {/* ★ 图标改危险色：删除按钮与其余「编辑」并排同色时，
                用户的直觉是「两个同级操作」，手滑的概率显著高于
                按钮本身有破坏性暗示时。color="error" 是最低成本的区分。 */}
            <IconButton
              size="small"
              color="error"
              aria-label={`删除${d.name}`}
              onClick={() => setPendingDelete(d)}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </ListItemSecondaryAction>
      </ListItem>
    )
  }

  return (
    // .cd-root 是「卡片可视高度 → 列表」的高度链中间层：
    // 没有它，.cd-wrap 的 100% 会落到一个高度为 auto 的匿名 Box 上而失效，
    // 结果就是「添加日子」贴不到卡片底部（实测卡片高 425，按钮停在 549，下方留白 91px）。
    <Box className="cd-root">
      <Box className="cd-wrap">
        {upcoming.map(({ day, target, remain, tier }) => {
          // 今天：整块品牌渐变实底，不渲染徽章（卡片本身已足够表意）
          const showBadge = tier !== 'today'
          return (
            <Box
              key={day.id}
              className={`cd-card ${tier}`}
              role="button"
              tabIndex={0}
              title={tier === 'past' ? '已过期，点击可编辑或删除' : '点击编辑'}
              onClick={() => openEdit(day)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  openEdit(day)
                }
              }}
            >
              <Box className="cd-num">
                <Box className="n">
                  {remain === 0 ? '今天' : remain > 0 ? remain : Math.abs(remain)}
                </Box>
                {/* 今天态：文字已删；保留不可见单位节点供 CSS 定位，等高由 .cd-num 的
                    min-height 兜住，aria-hidden 让读屏不读出这个空节点。 */}
                <Box className="u" aria-hidden="true">{remain === 0 ? '\u00A0' : remain > 0 ? '天后' : '天前'}</Box>
              </Box>
              <Box className="cd-info">
                <Box className="nm">
                  <span className="nm-text">{day.name}</span>
                  {day.repeatYearly && <span className="yr">每年</span>}
                  {showBadge && <span className={`cd-badge ${tier}`}>{countdownTierLabel(tier)}</span>}
                </Box>
                <Box className="dt">{formatChineseDate(target)}</Box>
              </Box>
            </Box>
          )
        })}

        {/* 空态：说明这个区域是做什么的，再给出添加入口；不用装饰图填满 */}
        {upcoming.length === 0 && (
          <Box className="cd-empty">
            <div className="cd-empty-title">还没有倒计日</div>
            <div className="cd-empty-desc">添加考试、假期或截止日期，剩余天数会自动计算。</div>
          </Box>
        )}

        {/* 全部条目管理入口 */}
        <Box
          className="cd-add"
          role="button"
          tabIndex={0}
          onClick={openAdd}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              openAdd()
            }
          }}
        >
          <AddIcon fontSize="small" aria-hidden="true" />
          {/* 图标已表意，文案不再重复「＋」（原写法渲染成「＋ ＋ 添加日子」） */}
          添加日子
        </Box>
      </Box>

      {/* 管理弹窗（全部条目 + 增删改表单） */}
      <Dialog open={manageOpen} onClose={() => setManageOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editing ? '编辑重要日子' : '添加重要日子'}</DialogTitle>
        <DialogContent dividers>
          <Box sx={{ display: 'grid', gap: 2, pt: 0.5 }}>
            <TextField
              label="名称（如：高等数学期末考试）"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              fullWidth
              autoFocus
            />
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
                  onChange={(e) => setForm((f) => ({ ...f, repeatYearly: e.target.checked }))}
                />
              }
              label="每年重复（生日、纪念日类，过期后自动滚动到下一年）"
            />
            {days.length > 0 && (
              <Box>
                {activeDays.length > 0 && (
                  <>
                    <Box className="cd-manage-title">全部重要日子（{activeDays.length}）</Box>
                    <List dense disablePadding sx={{ maxHeight: 240, overflow: 'auto' }}>
                      {activeDays.map(renderDayRow)}
                    </List>
                  </>
                )}

                {/* ★★ 已过期条目默认收起，而非彻底消失 ━━━━━━━━━━━━━━━━━━━━━━━━━━━
                    这个弹窗是删除/编辑倒计日的**唯一入口**。若直接把已过条目过滤掉、
                    不给任何查看途径，用户将再也无法删除它们，且它们会随每个过去的
                    考试/生日无限累积、永久不可见。所以「不显示」必须做成默认收起。

                    ★ 行内文案用「已过期 N 项」而不是「已过 N 项」：与卡片徽章的
                      「已过」保持口径差，避免用户以为这里是另一个过滤条件。 */}
                {pastDays.length > 0 && (
                  <Box sx={{ mt: activeDays.length > 0 ? 1 : 0 }}>
                    <Button
                      size="small"
                      color="inherit"
                      aria-expanded={pastOpen}
                      onClick={() => setPastOpen((v) => !v)}
                      sx={{
                        textTransform: 'none',
                        color: 'var(--muted)',
                        fontSize: 'var(--fs-sm)',
                        fontWeight: 500,
                        pl: 0,
                        minWidth: 0
                      }}
                    >
                      {pastOpen ? '▾' : '▸'} 已过期 {pastDays.length} 项 ·{' '}
                      {pastOpen ? '点击收起' : '点击查看'}
                    </Button>
                    {pastOpen && (
                      <List dense disablePadding sx={{ maxHeight: 240, overflow: 'auto' }}>
                        {pastDays.map(renderDayRow)}
                      </List>
                    )}
                  </Box>
                )}
              </Box>
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setManageOpen(false)}>取消</Button>
          <Button variant="contained" onClick={() => void handleSave()}>
            保存
          </Button>
        </DialogActions>
      </Dialog>

      {/* ★ 删除二次确认（2026-10-06 新增）。
          文案必须回显「名称 + 日期」：倒计日列表里同名条目可能有多条
          （如「报名截止」每年一条），只说「确定删除吗」用户无法判断删的是哪条。
          错误按钮：MUI 约定破坏性操作的确认按钮用 color="error"，
          不用 contained 蓝色主按钮 —— 蓝色在中文语境里读作「确定/进行」，
          与「不可撤销」这个语义相反。 */}
      <Dialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        maxWidth="xs"
        fullWidth
        aria-labelledby="cd-delete-title"
      >
        <DialogTitle id="cd-delete-title">删除倒计日？</DialogTitle>
        <DialogContent>
          <Box sx={{ mt: 1 }}>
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
        <DialogActions>
          <Button onClick={() => setPendingDelete(null)}>取消</Button>
          <Button variant="contained" color="error" onClick={() => void handleDelete()}>
            删除
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

export default CountdownSection
