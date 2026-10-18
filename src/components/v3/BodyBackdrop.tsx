/**
 * 主体区毛玻璃底衬（V3 T04 补链）
 * ---------------------------------------------------------------
 * 存在理由：「毛玻璃模糊强度」滑块写的是 `--glass-blur`，但**改造前没有任何
 * 真正模糊内容的图层**——`.main-body` 是不透明纯色 `var(--bg)`，卡片背后什么都没有。
 * `backdrop-filter` 模糊的是元素背后的像素，模糊一块纯色在数学上等于原地不动，
 * 故该滑块在任何取值下都看不出差别（第一层原因：`.card` 当时也不消费 `--glass-blur`）。
 *
 * 本组件提供「可被模糊的内容」：把背景图铺到主体区最底层，卡片浮于其上。
 * 背景图来源优先级与 hero 通栏严格一致（复用同一套口径，避免两处观感分裂）：
 *   自定义背景图 customBgPath（不受 bgImageEnabled 开关约束）
 *     > 今日院校校园图 today.image（需 bgImageEnabled 开启）
 *     > 无图（退化为纯 --bg，此时模糊滑块不可见，属预期）
 *
 * 裂图处理：onError 置failed 并隐藏 <img>，退回纯色底衬，不弹错误提示
 * （与 hero 的处理口径一致—— 图片是装饰层，缺失不该打断用户）。
 */
import React, { useEffect, useState } from 'react'
import Box from '@mui/material/Box'

interface BodyBackdropProps {
  /** 已解析好的图片 URL（themeimg:// 或空串 = 无图）；优先级判定由调用方负责 */
  src: string
}

const BodyBackdrop: React.FC<BodyBackdropProps> = ({ src }) => {
  const [failed, setFailed] = useState(false)

  // 换图 / 切院校时重置失败态，避免旧裂图态带入新图
  useEffect(() => {
    setFailed(false)
  }, [src])

  const showImage = src !== '' && !failed

  return (
    <Box className="body-bg" aria-hidden>
      {showImage && (
        <img className="body-bg-img" src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      )}
      {/* 可读性蒙版：无蒙版时正文压在图片上对比度不足；压得太实则卡片背后又趋于纯色 */}
      <Box className="body-bg-veil" />
    </Box>
  )
}

export default BodyBackdrop