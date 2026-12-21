/**
 * React 挂载 + MUI 主题（zhCN 本地化）
 */
import React from 'react'
import ReactDOM from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { zhCN } from '@mui/material/locale'
import CssBaseline from '@mui/material/CssBaseline'
import App from './App'
import { OnlineUpdatesProvider } from './online/OnlineUpdatesContext'
import { APP_TYPOGRAPHY } from './theme/brand'
import './theme/tokens.css'
import './theme/glass.css'
import './theme/v3.css'
import './theme/apple.css'
import './theme/online.css'
import './theme/modes.css'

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
      // 与 src/theme/tokens.css 的字号刻度保持一致（MUI 组件不走 v3.css，需在此对齐）
      // 审查 P2-4：这里原来只写了一个 13px 级别的字号，而 App 挂载后生效的是 createAppTheme。
      // 现在两边共用 src/theme/brand.ts 的 APP_TYPOGRAPHY（body1 14 / body2 12 /
      // button 13 / caption 11），避免「首帧 13、运行期 16」那样两套基准并存。
      ...APP_TYPOGRAPHY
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
        <OnlineUpdatesProvider>
          <App />
        </OnlineUpdatesProvider>
      </ThemeProvider>
    </React.StrictMode>
  )
}
