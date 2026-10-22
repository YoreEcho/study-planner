/**
 * 打赏对话框（V4.27）
 *
 * 两个入口、同一个组件：
 *  1. 安装完成后首次启动（NSIS 落 `.fresh-install` 标记 → 主进程 consume → App.tsx 弹出）；
 *  2. 设置页「常规」页签的「支持作者」卡片（随时可再打开）。
 *
 * ★ 二维码走 vite 静态导入打进产物（src/assets/donate-qr.png）——
 *   与院校图 / 主题图（userData + IPC 读取）不同，它是应用自带资源，
 *   不依赖任何用户数据，放进 asar 才是正确归属。
 * ★ C1 无涉：不新增 Settings 数据字段；「是否已弹」由安装器标记文件驱动，
 *   不落 ui-prefs.json。
 */
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import qrUrl from '../assets/donate-qr.png'

export interface DonateDialogProps {
  open: boolean
  /** 关闭回调（首启场景与设置页场景共用） */
  onClose: () => void
  /**
   * 是否为「安装完成首启」场景：true 时标题带一句更明确的感谢，
   * 并提示「可在 设置 → 常规 → 支持作者 随时再打开」。
   */
  fromInstall?: boolean
}

export default function DonateDialog({ open, onClose, fromInstall = false }: DonateDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="xs"
      fullWidth
      // 与 App.tsx 设置弹窗同款：不点遮罩误关（首启弹窗尤其不该一碰就没）
      PaperProps={{ sx: { borderRadius: 2 } }}
    >
      <DialogTitle sx={{ pb: 1 }}>
        {fromInstall ? '感谢安装 学习计划助手 🎉' : '支持作者'}
      </DialogTitle>
      <DialogContent sx={{ pb: 0 }}>
        <Box sx={{ fontSize: 13.5, color: 'text.secondary', mb: 1.5 }}>
          {fromInstall
            ? '如果这个应用对你的学习规划有帮助，欢迎请作者喝一杯 —— 二维码见下，微信扫一扫即可。'
            : '如果这个应用帮到了你，欢迎请作者喝一杯 —— 微信扫一扫即可，金额随意，心意最重要。'}
        </Box>
        <Box
          component="img"
          src={qrUrl}
          alt="微信赞赏码"
          sx={{
            display: 'block',
            width: '100%',
            maxWidth: 320,
            mx: 'auto',
            borderRadius: 1.5,
            border: '0.5px solid',
            borderColor: 'divider'
          }}
        />
        <Box sx={{ fontSize: 12, color: 'text.disabled', mt: 1, textAlign: 'center' }}>
          微信扫一扫 · 打赏完全自愿，不影响任何功能
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} variant="contained" size="small">
          {fromInstall ? '开始使用' : '关闭'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
