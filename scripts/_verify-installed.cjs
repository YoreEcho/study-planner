// 验证「已安装目录」里的 app.asar 是目标版本且含预期改动
const asar = require('@electron/asar')
const p = process.argv[2]
const norm = (x) => x.replace(/^[/\\]+/, '').replace(/\\/g, '/')

const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString())
console.log('version              =', pkg.version)

const main = asar.extractFile(p, 'dist-electron/main.js').toString()
const count = (re) => (main.match(re) || []).length
console.log('sandbox:true  次数   =', count(/sandbox:\s*true/g))
console.log('sandbox:false 次数   =', count(/sandbox:\s*false/g))
console.log('V4.30 expiry ctrl   =', main.includes('ReminderExpiryController'))
console.log('V4.30 noSound        =', main.includes('noSound'))

const preload = asar.extractFile(p, 'dist-electron/preload.js').toString()
console.log('preload 是 CJS       =', !/^\s*import\s/m.test(preload))
console.log('preload require 清单 =', JSON.stringify([...new Set(preload.match(/require\(["']([^"']+)["']\)/g) || [])]))
