import type { University } from '../types';
import {
  TRACKED_FIELDS,
  type FieldStatusDeclaration,
  type FieldStatusMap,
  type TrackedFieldKey,
} from './universityFieldStatus';

/**
 * 人工改写院校字段后，旧核验结论不再对应当前值。这里只处理由字段值变化
 * 导致的失效；官方种子升级、用户显式填写核验声明仍走各自的入口。
 */
export const FIELD_INVALIDATED_NOTE = '字段值已变更，原核验声明已失效，待重新核实';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 对象键的书写顺序不影响结果；数组顺序是字段值的一部分，必须保留。 */
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (isRecord(value)) {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) result[key] = canonicalValue(value[key]);
    }
    return result;
  }
  return value === undefined ? null : value;
}

function canonicalFieldValue(university: University, key: TrackedFieldKey): unknown {
  switch (key) {
    case 'qsRank':
      // 名次与所在分档共同构成 QS 展示值，任一变化都应使旧声明失效。
      return canonicalValue([university.qsRank ?? null, university.qsRankBand ?? null]);
    case 'brand':
      return canonicalValue(university.brand ?? null);
    case 'links':
      return canonicalValue(university.links ?? []);
    case 'strengths':
      return canonicalValue(university.strengths ?? []);
    default:
      return canonicalValue(university[key] ?? null);
  }
}

/** 比较一个受核验字段的实际值；不比较 fieldStatus 本身。 */
export function trackedFieldValuesEqual(
  a: University,
  b: University,
  key: TrackedFieldKey,
): boolean {
  return JSON.stringify(canonicalFieldValue(a, key)) === JSON.stringify(canonicalFieldValue(b, key));
}

function cloneDeclarations(status: FieldStatusMap): Record<string, FieldStatusDeclaration> {
  return { ...status } as Record<string, FieldStatusDeclaration>;
}

/**
 * 写院校列表前对账 fieldStatus：按院校 id 找上一版记录，同值字段的原声明
 * 原样保留；发生值变化的字段，原有或新传入的声明都降为 unchecked；
 * 新记录带入的 verified / officially_absent 声明不可信，直接剥离。
 */
export function reconcileFieldStatusOnWrite(
  previous: University | undefined,
  next: University,
): University {
  if (previous === undefined) {
    if (!('fieldStatus' in next)) return next;
    const { fieldStatus: _ignored, ...withoutStatus } = next;
    return withoutStatus as University;
  }

  const resultStatus = isRecord(previous.fieldStatus)
    ? cloneDeclarations(previous.fieldStatus as FieldStatusMap)
    : {};
  let changed = false;
  for (const { key } of TRACKED_FIELDS) {
    if (trackedFieldValuesEqual(previous, next, key)) continue;
    const hadDeclaration = Object.prototype.hasOwnProperty.call(resultStatus, key);
    const suppliesDeclaration = isRecord(next.fieldStatus)
      && Object.prototype.hasOwnProperty.call(next.fieldStatus, key);
    if (hadDeclaration || suppliesDeclaration) {
      resultStatus[key] = { state: 'unchecked', note: FIELD_INVALIDATED_NOTE };
      changed = true;
    }
  }

  const hasDeclarations = Object.keys(resultStatus).length > 0;
  if (!hasDeclarations) {
    if (!('fieldStatus' in next)) return next;
    const { fieldStatus: _ignored, ...withoutStatus } = next;
    return withoutStatus as University;
  }

  // 即使没有值变化，也以旧声明为准，避免调用方通过列表写入伪造新声明。
  // 有变化时 changed 仅用于文档化该分支，输出始终由 resultStatus 决定。
  void changed;
  return { ...next, fieldStatus: resultStatus };
}

/**
 * 明确让若干字段的声明失效（例如品牌配色覆盖改变了展示值）。
 * 即使原来没有声明，也写入 unchecked，向用户说明需要重新核实。
 */
export function invalidateFieldDeclarations(
  university: University,
  fields: readonly TrackedFieldKey[],
  note = FIELD_INVALIDATED_NOTE,
): University {
  const status = isRecord(university.fieldStatus)
    ? cloneDeclarations(university.fieldStatus as FieldStatusMap)
    : {};
  for (const field of fields) status[field] = { state: 'unchecked', note };
  return { ...university, fieldStatus: status as FieldStatusMap };
}
