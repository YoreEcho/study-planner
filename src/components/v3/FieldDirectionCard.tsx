/**
 * 通信领域前沿方向卡片（V3 T04 / §A3 / §3.1 N07；T06 迁入底部说明）
 * - .field-item 列表：左边框 3px var(--brand)，序号徽标，标题点击 → uniOpenLink(url)
 * - 数据来自 src/data/fieldDirections.ts（6 个跨校通用方向，不随院校轮换变化）
 * - T06：原 .nx-note 说明归入列表底部 .field-note（取消分段切换后常驻展示）
 */
import React from 'react'
import Box from '@mui/material/Box'
import type { FieldDirection } from '../../types'
import { fieldDirections as defaultFields } from '../../data/fieldDirections'
import { uniOpenLink } from '../../ipc'

interface FieldDirectionCardProps {
  fields?: FieldDirection[]
  /** 列表底部说明文案；传空串则不渲染 */
  note?: string
}

/** 底部说明默认文案（由原「明日院校」卡片 .nx-note 迁移而来） */
const DEFAULT_NOTE = '以上为通信/信息与通信工程跨校通用前沿方向，不随今日院校轮换。'

const FieldDirectionCard: React.FC<FieldDirectionCardProps> = ({
  fields = defaultFields,
  note = DEFAULT_NOTE
}) => {
  return (
    <Box className="field-list">
      {fields.map((f) => (
        <Box className="field-item" key={f.id}>
          <Box className="fi-name">
            <span className="idx">{String(f.index).padStart(2, '0')}</span>
            <button type="button" className="fi-title" onClick={() => void uniOpenLink(f.url)}>
              {f.name}
            </button>
            <span className="src">{f.sourceLabel}</span>
          </Box>
          <Box className="fi-desc">{f.desc}</Box>
        </Box>
      ))}
      {note.trim() ? <Box className="field-note">{note}</Box> : null}
    </Box>
  )
}

export default FieldDirectionCard
