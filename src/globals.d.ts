/**
 * 编译期注入的全局常量（由 vite.config.ts 的 `define` 提供值）。
 *
 * ⚠️ `__APP_VERSION__` 不是运行时变量：它在 vite 构建时把 package.json 的 `version`
 * 做**文本替换**，因此
 *   ① 不存在于 `globalThis` 上（`typeof __APP_VERSION__` 在裸 Node 里是 undefined）；
 *   ② vitest 也读同一份 vite 配置，所以测试环境下同样可读 —— 护栏据此断言它。
 *
 * 唯一真源是 `package.json`；electron-builder 打包读的也是它，故安装包版本与界面
 * 显示版本不可能分叉。**任何地方都不应再出现硬编码的版本字符串。**
 */
declare const __APP_VERSION__: string

declare module 'virtual:frontier-latest' {
  const dataset: import('./types').FrontierUpdateDataset
  export default dataset
}
