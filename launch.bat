@echo off
rem ============================================================
rem  学习计划助手 —— 开发态启动脚本（不打包，直接跑 Electron）
rem ============================================================
rem  用法：双击本文件，或在本目录执行 launch.bat
rem
rem  注意 set ELECTRON_RUN_AS_NODE= 这一行不能删：
rem  若环境里存在 ELECTRON_RUN_AS_NODE=1（某些终端/IDE 会注入），
rem  electron.exe 会退化成纯 Node 运行，主进程 require('electron')
rem  拿不到 app，直接抛 "Cannot read properties of undefined
rem  (reading 'isPackaged')"。这里显式清空即可免疫。
rem ============================================================

cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
start "" "node_modules\electron\dist\electron.exe" .
