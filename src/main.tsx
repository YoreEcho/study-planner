/**
 * React 挂载 + MUI 主题（zhCN 本地化）
 */
import React from 'react'
import ReactDOM from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { zhCN } from '@mui/material/locale'
import CssBaseline from '@mui/material/CssBaseline'
import App from './App'
import './theme/glass.css'
import './theme/v3.css'

const theme = createTheme(
  {
    palette: {
      // 首帧兜底：北京交通大学蓝 #003690 系（与 src/lib/brand.ts FALLBACK_BRAND 一致）
      // secondary 用「主色同源深色」而非砖红 —— 大面积用色不撞色，避免首帧红蓝对撞
      primary: { main: '#003690' },
      secondary: { main: '#00225C' },
      background: { default: '#f6f8fc' }
    },
    typography: {
      fontFamily: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", -apple-system, "Segoe UI", sans-serif'
    }
  },
  zhCN
)

const rootEl = document.getElementById('root')
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <App />
      </ThemeProvider>
    </React.StrictMode>
  )
}
