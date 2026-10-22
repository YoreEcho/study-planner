; 学习计划助手 · NSIS 自定义安装脚本（electron-builder nsis.include）
;
; V4.27 打赏弹窗的触发源：每次安装结束在 $INSTDIR 落一个 .fresh-install 空标记，
; 应用首次启动时消费（读后即删）并弹出打赏对话框。
;
; ★ 用户决策（2026-10-22）：**每次安装（含覆盖升级）都弹** —— customInstall 在
;   覆盖安装时同样会执行，无需区分全新/升级，天然满足。
; ★ electron-builder 的 NSIS 脚本会在安装段末尾调用 customInstall 宏、
;   卸载段调用 customUnInstall 宏（include 机制，无需改主脚本）。
; ★ 标记文件名与 electron/installMarker.ts 的 INSTALL_MARKER_NAME 必须一致
;   （两侧都改才安全，QA 有源码护栏钉这个名字）。
; ★ perMachine:false → $INSTDIR 在用户目录（%LOCALAPPDATA%\Programs\…），
;   无需管理员即可写文件。

!macro customInstall
  FileOpen $R9 "$INSTDIR\.fresh-install" w
  FileClose $R9
!macroend

!macro customUnInstall
  ; 卸载清掉残留标记（若用户装完从未启动过应用，标记会留着 —— 卸载时收尾）
  Delete "$INSTDIR\.fresh-install"
!macroend
