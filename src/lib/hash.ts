/**
 * FNV-1a 32 位哈希（V3 §T01：主进程 / 渲染层 / 测试三方共享的唯一权威实现）
 * 与 V2 格言选取（quoteOfDay）完全同款：同一输入字符串必定得到同一非负整数。
 * src/data/quotes.ts 仅做 re-export，保持既有 import 路径有效。
 */

/**
 * FNV-1a 32 位哈希（确定性，返回非负整数）
 * 标准向量：'' → 2166136261，'a' → 0xe40c292c，'foobar' → 0xbf9cf968
 */
export function fnv1a(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * 按字符串确定性取模（院校每日轮换 / 课表格子档位共用）
 * size 非法（非数字 / <= 0）时返回 0，绝不返回负索引或 NaN。
 */
export function hashIndex(str: string, size: number): number {
  if (!Number.isFinite(size) || size <= 0) return 0
  return fnv1a(str) % Math.floor(size)
}
