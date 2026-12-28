const fs = require('node:fs')
const path = require('node:path')

// D 盘构建保留历史文件，只在打包阶段过滤已失效的 Vite 资源。
module.exports = async ({ packager }) => {
  const dist = path.join(packager.projectDir, 'dist')
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'))
  const current = new Set()
  for (const entry of Object.values(manifest)) {
    current.add(entry.file)
    for (const file of [...(entry.css ?? []), ...(entry.assets ?? [])]) current.add(file)
  }
  for (const page of ['index.html', 'widget.html', 'reminder.html']) {
    if (!manifest[page]?.isEntry) throw new Error('Missing Vite entry: ' + page)
  }
  const filters = packager.config.files[0].filter
  filters.push('!dist/.vite/**')
  for (const name of fs.readdirSync(path.join(dist, 'assets'))) {
    if (/^[\w.-]+-[\w-]{8}\.(js|css)$/.test(name) && !current.has('assets/' + name)) {
      filters.push('!dist/assets/' + name)
    }
  }
}
