// 从 NSIS 安装包提取卸载器 exe（复用 electron-builder 的 UninstallerReader）
const path = require('path');
const { UninstallerReader } = require('app-builder-lib/out/targets/nsis/nsisUtil');
(async () => {
  const installer = process.argv[2];
  const out = process.argv[3];
  await UninstallerReader.exec(installer, out);
  console.log('OK ->', out, require('fs').statSync(out).size, 'bytes');
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
