/**
 * 内置渐变主题（V2 F21 / 架构 v2 §2.2）
 * 6 套纯 CSS 渐变（无图片资源）：4 浅——g1 晨雾蓝 / g2 暖杏 / g3 青竹 / g4 樱花粉；2 深——g5 子夜蓝 / g6 墨绿
 * dark 标记供毛玻璃层选择浅/深参数（App.tsx 统一下发，组件内不自行判断）
 */
import type { GradientDef } from '../types'

export const GRADIENTS: GradientDef[] = [
  {
    id: 'g1',
    name: '晨雾蓝',
    css: 'linear-gradient(160deg, #dbeafe 0%, #e0f2fe 45%, #ede9fe 100%)',
    dark: false
  },
  {
    id: 'g2',
    name: '暖杏',
    css: 'linear-gradient(160deg, #ffedd5 0%, #fef3c7 50%, #fee2e2 100%)',
    dark: false
  },
  {
    id: 'g3',
    name: '青竹',
    css: 'linear-gradient(160deg, #d1fae5 0%, #ccfbf1 50%, #ecfdf5 100%)',
    dark: false
  },
  {
    id: 'g4',
    name: '樱花粉',
    css: 'linear-gradient(160deg, #fce7f3 0%, #fdf2f8 50%, #fae8ff 100%)',
    dark: false
  },
  {
    id: 'g5',
    name: '子夜蓝',
    css: 'linear-gradient(160deg, #0f172a 0%, #1e293b 55%, #312e81 100%)',
    dark: true
  },
  {
    id: 'g6',
    name: '墨绿',
    css: 'linear-gradient(160deg, #052e16 0%, #14532d 55%, #064e3b 100%)',
    dark: true
  }
]

/** 按 id 取渐变定义（未知 id 回落 g1，防脏数据） */
export function getGradient(id: string | undefined): GradientDef {
  return GRADIENTS.find((g) => g.id === id) ?? GRADIENTS[0]
}
