import type { University, UniversityBrandOverrides } from '../types';

/**
 * 套用单校手填配色：只替换 primary / secondary，其余品牌色与整个院校对象
 * 不被原地修改；没有有效覆盖时返回同一引用。
 */
export function applyBrandOverride(
  university: University,
  overrides: UniversityBrandOverrides | null | undefined,
): University {
  if (!university || !overrides || typeof overrides !== 'object') return university;
  const override = typeof university.id === 'string' ? overrides[university.id] : undefined;
  if (!override) return university;
  const primary = override.primary ?? university.brand?.primary ?? null;
  const secondary = override.secondary ?? university.brand?.secondary ?? null;
  const nextBrand = {
    ...(university.brand ?? { primary: null, secondary: null, tint: null, deep: null }),
    primary,
    secondary,
  };
  return { ...university, brand: nextBrand };
}

/** 套用全部手填覆盖层；空对象/无效输入保持仓库数据的原引用。 */
export function applyBrandOverrides(
  list: University[],
  overrides: UniversityBrandOverrides,
): University[] {
  if (!Array.isArray(list)) return [];
  if (!overrides || typeof overrides !== 'object') return list;
  if (Object.keys(overrides).length === 0) return list;
  return list.map((university) => applyBrandOverride(university, overrides));
}
