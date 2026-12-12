/**
 * React 挂载 + MUI 主题（zhCN 本地化）
 */
import React from 'react'
import ReactDOM from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { zhCN } from '@mui/material/locale'
import CssBaseline from '@mui/material/CssBaseline'
import App from './App'
import './theme/tokens.css'
import './theme/glass.css'
import './theme/v3.css'
import './theme/apple.css'

const theme = createTheme(
  {
    palette: {
      // 首帧兜底：中性兜底蓝 #2e5aac 系（与 src/lib/brand.ts FALLBACK_BRAND 一致）
      // secondary 用「主色同源深色」—— 大面积用色不撞色
      primary: { main: '#2e5aac' },
      secondary: { main: '#19315F' },
      background: { default: '#f6f8fc' }
    },
    typography: {
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
      // 与 src/theme/tokens.css 的字号刻度保持一致（MUI 组件不走 v3.css，需在此对齐）
      fontSize: 13
    },
    shape: {
      // 与 tokens.css --r-md 对齐
      borderRadius: 10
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
