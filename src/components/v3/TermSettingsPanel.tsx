/**
 * 设置页 · 学期设置（V3 T05）
 * - 开学日期（默认 2026-09-07）+ 学期周数（1–30，默认 18）+ 保存 → termSet
 * - 当前周次预览三态文案（「第 7 周 / 共 18 周」·「距开学 12 天」·「学期已结束」）
 *
 * 纯函数 currentTermWeek / termWeekText 来自 src/lib/termWeek，铁律：一切日期为 'YYYY-MM-DD' 字符串。
 *
 * 2026-12 视觉调整：改为与设置页其他条目一致的 `.set-row` 分组行
 * （左侧标题 + 说明，右侧控件，预览单独一行，保存按钮放在分组底部），
 * 不再使用内嵌的 MUI Card 表单。
 */
import React, { useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import type { TermSettings } from '../../types'
import { ipcErrorMessage, termSet } from '../../ipc'
import { currentTermWeek, termWeekText, DEFAULT_TERM_START, DEFAULT_TERM_WEEKS } from '../../lib/termWeek'
import { todayStr } from '../../lib/dateUtils'
import { WheelPickerField, WheelSelectField } from '../WheelPicker'

interface TermSettingsPanelProps {
  /** 初始学期设置（来自 term:get）；为空时回退默认 2026-09-07 / 18 周 */
  defaultTerm?: TermSettings | null
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
  /** 保存成功后回调（用于触发主界面重新拉取 term） */
  onSave?: () => void
}

const WEEK_OPTIONS: number[] = Array.from({ length: 30 }, (_, i) => i + 1)
const WEEK_SELECT_OPTIONS = WEEK_OPTIONS.map((w) => ({ value: String(w), label: `${w} 周` }))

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
    <div className="term-settings">
      <div className="set-row">
        <span className="lb">
          <span className="t">开学日期</span>
        </span>
        <span className="ctl">
          <WheelPickerField
            mode="date"
            className="wheel-field--settings"
            style={{ width: 146 }}
            value={startDate}
            onChange={setStartDate}
            ariaLabel="开学日期"
            fallbackValue={today}
          />
        </span>
      </div>

      <div className="set-row">
        <span className="lb">
          <span className="t">学期周数</span>
        </span>
        <span className="ctl">
          <WheelSelectField
            className="wheel-field--settings"
            style={{ width: 114 }}
            value={String(weeks)}
            options={WEEK_SELECT_OPTIONS}
            ariaLabel="学期周数"
            title="选择学期周数"
            onChange={(next) => setWeeks(Number(next))}
          />
        </span>
      </div>

      <div className="set-row">
        <span className="lb">
          <span className="t">当前周次预览</span>
        </span>
        <span className="ctl">
          <span className="term-preview" aria-live="polite">
            {preview}
          </span>
        </span>
      </div>

      <div className="term-actions">
        <Button variant="contained" size="small" onClick={() => void handleSave()} disabled={saving}>
          {saving ? '保存中…' : '保存'}
        </Button>
      </div>
    </div>
  )
}

export default TermSettingsPanel
