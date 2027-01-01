// Keep launchers ASCII with CRLF for all Windows console code pages.
const start=['@echo off','setlocal DisableDelayedExpansion','set "SP_DIR=%~dp0"']
function installerBat(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a stable version')
  const exe='%SP_DIR%study-planner-setup-'+version+'.exe'
  return [...start,'if not exist "'+exe+'" exit /b 2','start "" "'+exe+'"','exit /b %errorlevel%',''].join('\r\n')
}
function portableBat() {
  const chars=Array.from('学习计划助手',c=>'[char]0x'+c.charCodeAt(0).toString(16)).join('+')
  const command=[
    "$ErrorActionPreference='Stop'",
    "$name = [string]"+chars,
    "$target = Join-Path $env:SP_DIR ($name+'.exe')",
    "if (!(Test-Path -LiteralPath $target -PathType Leaf)) { Write-Host 'Missing application executable.'; exit 2 }",
    "if (Get-Process -Name $name -ErrorAction SilentlyContinue) { Write-Host 'Close the running instance before opening the portable edition.'; exit 3 }",
    "Start-Process -FilePath $target -WorkingDirectory $env:SP_DIR"
  ].join('; ')
  return [...start,'"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -Command "'+command+'"','set "RC=%errorlevel%"','if not "%RC%"=="0" pause','exit /b %RC%',''].join('\r\n')
}
module.exports={installerBat,portableBat}
