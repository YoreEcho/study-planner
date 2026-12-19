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
    <div className="term-settings">
      <div className="set-row">
        <span className="lb">
          <span className="t">开学日期</span>
          <span className="d">填写本学期第一周的开始日期（默认 2026-09-07）；用于计算当前教学周。</span>
        </span>
        <span className="ctl">
          <input
            className="inp"
            type="date"
            style={{ width: 146, textAlign: 'left' }}
            value={startDate}
            aria-label="开学日期"
            max="2999-12-31"
            onChange={(e) => setStartDate(e.target.value)}
          />
        </span>
      </div>

      <div className="set-row">
        <span className="lb">
          <span className="t">学期周数</span>
          <span className="d">本学期共多少周（1–30 周）；保存后课表的可切换周次范围随之更新。</span>
        </span>
        <span className="ctl">
          <select
            className="sel"
            value={String(weeks)}
            aria-label="学期周数"
            onChange={(e) => setWeeks(Number(e.target.value))}
          >
            {WEEK_OPTIONS.map((w) => (
              <option key={w} value={w}>
                {w} 周
              </option>
            ))}
          </select>
        </span>
      </div>

      <div className="set-row">
        <span className="lb">
          <span className="t">当前周次预览</span>
          <span className="d">按今天的日期与上述设置实时计算；保存后应用到主界面。</span>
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
