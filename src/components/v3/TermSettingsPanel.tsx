/**
 * 设置页 · 学期设置（V3 T05）
 * - 开学日期 TextField(type="date")（默认 2026-09-07）+ 学期周数 Select（1–30，默认 18）+ 保存 → termSet
 * - 下方实时预览 currentTermWeek 三态文案（「第 7 周 / 共 18 周」·「距开学 12 天」·「学期已结束」）
 *
 * 纯函数 currentTermWeek / termWeekText 来自 src/lib/termWeek，铁律：一切日期为 'YYYY-MM-DD' 字符串。
 */
import React, { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import TextField from '@mui/material/TextField'
import MenuItem from '@mui/material/MenuItem'
import type { TermSettings } from '../../types'
import { ipcErrorMessage, termSet } from '../../ipc'
import { currentTermWeek, termWeekText, DEFAULT_TERM_START, DEFAULT_TERM_WEEKS } from '../../lib/termWeek'
import { todayStr } from '../../lib/dateUtils'

interface TermSettingsPanelProps {
  /** 初始学期设置（来自 term:get）；为空时回退默认 2026-09-07 / 18 周 */
  defaultTerm?: TermSettings | null
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
  /** 保存成功后回调（用于触发主界面重新拉取 term） */
  onSave?: () => void
}

const WEEK_OPTIONS: number[] = Array.from({ length: 30 }, (_, i) => i + 1)

const TermSettingsPanel: React.FC<TermSettingsPanelProps> = ({ defaultTerm, onSnackbar, onSave }) => {
  const [startDate, setStartDate] = useState<string>(defaultTerm?.startDate ?? DEFAULT_TERM_START)
  const [weeks, setWeeks] = useState<number>(defaultTerm?.weeks ?? DEFAULT_TERM_WEEKS)
  const [saving, setSaving] = useState(false)

  // 设置对话框重新打开 / term 数据就绪后同步本地编辑态
  useEffect(() => {
    if (defaultTerm) {
      setStartDate(defaultTerm.startDate)
      setWeeks(defaultTerm.weeks)
    }
  }, [defaultTerm])

  const today = todayStr()
  const info = currentTermWeek(startDate, today, weeks)
  const preview = termWeekText(info, today)

  const handleSave = async (): Promise<void> => {
    setSaving(true)
    try {
      const saved = await termSet(startDate, weeks)
      setStartDate(saved.startDate)
      setWeeks(saved.weeks)
      onSnackbar('学期设置已保存', 'success')
      onSave?.()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card variant="outlined" sx={{ mt: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 0.5, fontWeight: 700 }}>
          学期设置
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          设置开学日期与学期周数；下方实时预览当前教学周次
        </Typography>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <TextField
            label="开学日期"
            type="date"
            size="small"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            InputLabelProps={{ shrink: true }}
            inputProps={{ max: '2999-12-31' }}
          />
          <TextField
            select
            label="学期周数"
            size="small"
            value={weeks}
            onChange={(e) => setWeeks(Number(e.target.value))}
            sx={{ width: 120 }}
          >
            {WEEK_OPTIONS.map((w) => (
              <MenuItem key={w} value={w}>
                {w} 周
              </MenuItem>
            ))}
          </TextField>
          <Button variant="contained" onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </Button>
        </Box>

        <Box
          sx={{
            mt: 2,
            p: 1.5,
            borderRadius: 1.5,
            bgcolor: 'var(--brand-tint)',
            color: 'var(--brand-deep)',
            fontWeight: 600
          }}
        >
          当前周次预览：{preview}
        </Box>
      </CardContent>
    </Card>
  )
}

export default TermSettingsPanel
