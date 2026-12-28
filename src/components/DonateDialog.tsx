/**
 * 打赏对话框（V4.27）
 *
 * 两个入口、同一个组件：
 *  1. 安装完成后首次启动（NSIS 落 `.fresh-install` 标记 → 主进程 consume → App.tsx 弹出）；
 *  2. 设置页「关于」页签的「支持作者」卡片（随时可再打开）。
 *
 * ★ 图片走 vite 静态导入打进产物（src/assets/donate-qr.jpg）——
 *   与院校图 / 主题图（userData + IPC 读取）不同，它是应用自带资源。
 *   微信收款码随应用打包，离线也能显示。
 * ★ C1 无涉：不新增 Settings 数据字段；「是否已弹」由安装器标记文件驱动，
 *   不落 ui-prefs.json。
 */
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import qrUrl from '../assets/donate-qr.jpg'

export interface DonateDialogProps {
  open: boolean
  /** 关闭回调（首启场景与设置页场景共用） */
  onClose: () => void
  /**
   * 是否为「安装完成首启」场景：true 时标题带一句更明确的感谢，
   * 并提示可从「设置 → 关于 → 支持作者」再次打开。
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
      slotProps={{ paper: { sx: { borderRadius: 2 } } }}
    >
      <DialogTitle sx={{ pb: 1 }}>
        {fromInstall ? '感谢安装 学习计划助手 🎉' : '支持作者'}
      </DialogTitle>
      <DialogContent sx={{ pb: 0 }}>
        <Box sx={{ fontSize: 13.5, color: 'text.secondary', mb: 1.5 }}>
          {fromInstall
            ? '如果学习计划助手对你有帮助，欢迎用微信扫码请作者喝一杯。以后也可以从「设置 → 关于 → 支持作者」打开收款码。'
            : '如果这个应用帮到了你，欢迎用微信扫码请作者喝一杯。也欢迎给 GitHub 仓库点 Star 或提交反馈。'}
        </Box>
        <Box
          component="img"
          src={qrUrl}
          alt="学习计划助手作者的微信收款码"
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
          打赏完全自愿，金额随意，不影响任何功能。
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
