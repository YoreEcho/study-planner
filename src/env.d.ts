/**
 * 静态资源模块声明（vite 资产导入的类型面）。
 *
 * ★ 项目此前零图片打包（院校图 / 主题图全走 userData + IPC 读取），
 *   打赏二维码（src/assets/donate-qr.jpg）是第一个走 vite 静态导入的图片。
 *   tsconfig 没引 vite/client，所以这里手动补最小声明，不引入整套 ambient 类型。
 */
declare module '*.png' {
  const src: string
  export default src
}

declare module '*.jpg' {
  const src: string
  export default src
}

/**
 * 样式表模块声明。
 *
 * ★ TS 7 起对纯副作用导入（import './theme/tokens.css'）也要求能解析到模块声明，
 *   否则报 TS2882「Cannot find module or type declarations for side-effect import」。
 *   本项目不引 vite/client，故在这里补最小 css 声明；vite 构建侧仍按原样内联。
 */
declare module '*.css' {
  const css: string
  export default css
}
