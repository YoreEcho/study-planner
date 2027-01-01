const {app}=require('electron')
const path=require('node:path')
const {profile}=require('./shared-policy.cjs')
try {
  const root=path.resolve(process.resourcesPath,'../..')
  const {dir,tool,home}=profile(root,process.env,process.argv.slice(1))
  require('./shared-policy.cjs').checkStorage(home)
  app.setPath('appData',home)
  app.setPath('userData',dir)
  app.setPath('sessionData',dir)
  app.setPath('crashDumps',dir)
  if(tool)require('./shared-cropper/main.js')
  else require('./shared-build/main.js')
} catch(error) {
  console.error(error.message)
  app.exit(71)
}
