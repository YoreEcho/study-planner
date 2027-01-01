const assert = require('node:assert/strict')
const { UUID } = require('builder-util-runtime')

// Match the NSIS namespace used by the locked electron-builder version.
// A change to the installed identity needs an explicit migration review.
function identity(config) {
  const { appId, productName, nsis, win } = config
  assert.equal(appId, 'com.foreecho.studyplanner')
  assert.equal(productName, '循光序')
  assert.equal(nsis.shortcutName, productName)
  assert.equal(win.executableName, undefined)
  assert.equal(config.executableName, '学习计划助手')
  assert.equal(nsis.perMachine, false)
  assert.equal(nsis.allowElevation, false)
  assert.equal(nsis.deleteAppDataOnUninstall, false)
  assert.equal(nsis.artifactName, 'study-planner-setup-${version}.${ext}')
  const guid = nsis.guid ?? UUID.v5(appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'))
  assert.equal(guid, '819062ef-3fa2-5ca9-b3f5-803d365a1b7e')
  return { host: config.executableName + '.exe', guid }
}
module.exports = { identity }

