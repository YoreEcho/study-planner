import React, { useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import type { University } from '../../types';
import {
  aggregateFieldStatus,
  evaluateRecordFieldStatus,
  FIELD_STATES,
  FIELD_STATE_LABELS,
  type FieldState,
} from '../../lib/universityFieldStatus';

interface UniversityFieldStatusPanelProps {
  universities: University[];
  /** 测试或嵌入场景可直接展开逐校明细。 */
  defaultOpen?: boolean;
  /** 测试或嵌入场景可直接展示指定院校字段的核验证据。 */
  initialSelected?: { uniId: string; field: string } | null;
}

const DETAILS_ID = 'uni-field-status-details';

function stateColor(state: FieldState): string {
  if (state === 'verified') return 'var(--ok)';
  if (state === 'officially_absent') return 'var(--brand)';
  return 'var(--warn-fg)';
}

function badgeSx(state: FieldState): Record<string, unknown> {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 0.5,
    px: 0.7,
    py: 0.2,
    borderRadius: '999px',
    border: '1px solid',
    borderColor: stateColor(state),
    color: stateColor(state),
    bgcolor: 'transparent',
    fontSize: 11,
    lineHeight: 1.45,
    fontFamily: 'inherit',
    boxSizing: 'border-box',
  };
}

/**
 * 院校字段核验面板：摘要常驻一行，逐校逐字段明细按需展开。
 * 三态始终同时展示文字、颜色与数量，不只靠颜色区分；点击字段可查看
 * 证据链接、核查日期、备注与声明异常，不打断设置页原有的表格布局。
 */
const UniversityFieldStatusPanel: React.FC<UniversityFieldStatusPanelProps> = ({
  universities,
  defaultOpen = false,
  initialSelected = null,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [selected, setSelected] = useState<{ uniId: string; field: string } | null>(initialSelected);
  const { records, aggregate } = useMemo(() => {
    const evaluations = universities.map((university) => evaluateRecordFieldStatus(university));
    return { records: evaluations, aggregate: aggregateFieldStatus(evaluations) };
  }, [universities]);

  return (
    <Box
      className="uni-field-status"
      sx={{ mb: 1.5, border: '1px solid var(--line)', borderRadius: '6px', bgcolor: 'var(--bg-2)' }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75, px: 1.25, py: 0.9 }}>
        <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)' }}>
          字段核验
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75 }}>
          {FIELD_STATES.map((state) => (
            <Box component="span" key={state} sx={badgeSx(state)}>
              <Box
                component="span"
                aria-hidden="true"
                sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: stateColor(state) }}
              />
              {FIELD_STATE_LABELS[state]} {aggregate.byState[state]}
            </Box>
          ))}
        </Box>
        <Box component="span" sx={{ fontSize: 11, color: 'var(--muted)' }}>
          {aggregate.universityCount} 所 × 13 项 = {aggregate.totalSlots} 项
        </Box>
        {aggregate.integrityIssueCount > 0 && (
          <Box component="span" sx={{ fontSize: 11, color: 'var(--warn-fg)' }}>
            声明异常 {aggregate.integrityIssueCount} 处
          </Box>
        )}
        <Button
          size="small"
          variant="text"
          endIcon={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          aria-expanded={open}
          aria-controls={DETAILS_ID}
          onClick={() => setOpen((value) => !value)}
          sx={{ ml: 'auto', minWidth: 0, px: 0.75, py: 0.25, fontSize: 12, color: 'var(--brand)' }}
        >
          逐校明细
        </Button>
      </Box>

      {open && (
        <Box id={DETAILS_ID} sx={{ borderTop: '1px solid var(--line)', px: 1.25, pt: 1, pb: 1.25 }}>
          <Box sx={{ mb: 0.75, fontSize: 11, lineHeight: 1.5, color: 'var(--muted)' }}>
            每所院校 13 个受核验字段；点任一字段查看来源、核查日期与备注。
          </Box>
          <Box sx={{ maxHeight: 420, overflowY: 'auto', display: 'grid', gap: 1, pr: 0.5 }}>
            {records.map((record, index) => {
              const university = universities[index];
              const selectedField = selected?.uniId === university.id
                ? record.fields.find((field) => field.field === selected.field)
                : undefined;
              return (
                <Box key={`${university.id}-${index}`} sx={{ minWidth: 0 }}>
                  <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 0.75, mb: 0.4 }}>
                    <Box component="span" sx={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-2)' }}>
                      {university.name}
                    </Box>
                    <Box component="span" sx={{ fontSize: 11, color: 'var(--muted)' }}>
                      已核实 {record.counts.verified} · 官方未公布或不适用 {record.counts.officially_absent} · 未核实{' '}
                      {record.counts.unchecked}
                    </Box>
                  </Box>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                    {record.fields.map((field) => {
                      const isSelected = selectedField?.field === field.field;
                      return (
                        <Box
                          component="button"
                          type="button"
                          key={field.field}
                          aria-pressed={isSelected}
                          aria-label={`${university.name} ${field.label} ${FIELD_STATE_LABELS[field.state]}`}
                          onClick={() =>
                            setSelected(isSelected ? null : { uniId: university.id, field: field.field })
                          }
                          sx={{
                            ...badgeSx(field.state),
                            cursor: 'pointer',
                            appearance: 'none',
                            backgroundColor: isSelected ? 'var(--bg)' : 'transparent',
                            '&:hover': { textDecoration: 'underline' },
                            '&:focus-visible': { outline: '2px solid var(--brand)', outlineOffset: '1px' },
                          }}
                        >
                          {field.label} · {FIELD_STATE_LABELS[field.state]}
                        </Box>
                      );
                    })}
                  </Box>
                  {selectedField && (
                    <Box
                      role="region"
                      aria-label={`${university.name} 字段核验详情`}
                      aria-live="polite"
                      sx={{
                        mt: 0.75,
                        px: 1,
                        py: 0.75,
                        borderLeft: '2px solid var(--brand)',
                        bgcolor: 'var(--bg)',
                        fontSize: 12,
                        color: 'var(--ink-2)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 0.75,
                        wordBreak: 'break-word',
                      }}
                    >
                      <Box component="span" sx={{ fontWeight: 600, color: stateColor(selectedField.state) }}>
                        {selectedField.label} · {FIELD_STATE_LABELS[selectedField.state]}
                      </Box>
                      {selectedField.checkedAt && <Box component="span">核查日期 {selectedField.checkedAt}</Box>}
                      {selectedField.sourceUrl && (
                        <Box component="span">
                          来源{' '}
                          <a
                            href={selectedField.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: 'var(--brand)', wordBreak: 'break-all' }}
                          >
                            {selectedField.sourceUrl}
                          </a>
                        </Box>
                      )}
                      {selectedField.note && <Box component="span">备注：{selectedField.note}</Box>}
                      {selectedField.issues.length > 0 && (
                        <Box component="span" sx={{ color: 'var(--warn-fg)' }}>
                          声明异常：{selectedField.issues.map((issue) => issue.message).join('；')}
                        </Box>
                      )}
                      {selectedField.state === 'unchecked' &&
                        !selectedField.checkedAt &&
                        !selectedField.note &&
                        selectedField.issues.length === 0 && (
                          <Box component="span" sx={{ color: 'var(--muted)' }}>
                            尚无核验声明
                          </Box>
                        )}
                    </Box>
                  )}
                </Box>
              );
            })}
          </Box>
        </Box>
      )}
    </Box>
  );
};

export default UniversityFieldStatusPanel;
