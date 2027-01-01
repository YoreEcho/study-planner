/**
 * QA · V4 多专业 IPC 契约（三方一致性静态校验）
 *
 * 1. `electron/preload.ts` 的 INVOKE_CHANNELS(25) / EVENT_CHANNELS(3) 是**冻结契约**，
 *    若实测不是这两个数，说明有人破坏了契约 —— 这里如实断言，绝不改数迁就。
 * 2. V3_INVOKE_CHANNELS 是无冻结的可追加清单，现为 52 项：
 *    disc:* 3 + uni:addUniversity 1 + cropper:* 3（V3.4 院校库联动与一键打开裁切工具）
 *    + uni:setRotation / uni:removeUniversity 2（V4.1 院校库管理，见 preload.ts 同款注释）
 *    + widget:* 10（V4.1 桌面挂件：阶段 1 的 show/hide/toggle + 阶段 2~4 的
 *      saveBounds / setCollapsed / setInputMode / openSettings / resetPos / notifyRefresh / autoFit）。
 *    + uni:listAllNames1（V4.3「所在学校」下拉要覆盖四专业全部院校，
 *      而 uni:list 硬编码当前专业 → 单独开只读通道）。
 *    + focus:* 2（V4.16 专注时长统计：挂件计时 session 落盘 / 主界面拉全表）。
 *    + ranking:* 2（V4.18 第 2 期软科三榜同步：ranking:sync 触发 / ranking:status 查询）。
 *    + V3_EVENT_CHANNELS 6 项（阶段 3 的 widget:refresh + 阶段 4 的 app:openSettings
 *      + V4.3 的 app:openHome + V4.14 的 data:updated）。
 *      ★ data:updated 与 widget:refresh 是**相反方向**的一对：前者挂件→主，
 *        后者主→挂件。缺了前者，挂件快捷添加后主窗口 state 停在旧数据。
 * 3. 硬约束 C2：disc:* 三个通道**必须**在 V3_INVOKE_CHANNELS 里，**不能**进冻结的 INVOKE_CHANNELS。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import { REPO_ROOT } from '../paths'
const read = (rel: string): string => fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')
const preloadSrc = read('electron/preload.ts')
const rendererSrc = read('src/ipc.ts')
const mainSrc = read('electron/ipc.ts')
/** electron/main.ts 源（注意：上面的 mainSrc 命名有历史包袱，指的是 ipc.ts） */
const mainProcessSrc = read('electron/main.ts')
const typesSrc = read('src/types.ts')

const DISC_CHANNELS = ['disc:list', 'disc:get', 'disc:switch'] as const

/**
 * 读取 CSS 源并**剥掉所有注释**后再交给正则。
 *
 * ★★★ 这条 helper 是本文件被踩坑两次换来的（V4.3 踩「`[^}]*` 把注释里的 `}`
 * 当规则结束」，V4.3.3 踩「先匹配到注释里写的 `.wg-wheel {` 示例」）。
 *   根因同一个：**正则不区分代码与注释**。注释写得越详细（带示例代码块），
 *   越容易被当成真实声明命中。
 *   正确姿势：剥注释一次 → 之后所有断言都在干净文本上跑，不再逐条绕。
 */
function readCss (rel: string): string {
  return read(rel).replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 在已剥注释的 CSS 上抓一条规则的声明体；缺失直接失败并报出选择器 */
function cssRuleBody (css: string, selector: string): string {
  const esc = selector.replace(/[.[\]'"]/g, '\\$&')
  const m = css.match(new RegExp(esc + ' \\{([^}]*)\\}'))
  expect(m, `CSS 应含规则 ${selector}`).toBeTruthy()
  return m![1]!
}

/** 从 preload.ts 源码中解析指定常量数组的字符串字面量列表 */
function extractPreloadList(varName: string): string[] {
  const m = preloadSrc.match(new RegExp(`const ${varName} = \\[([^\\]]*)\\]`))
  expect(m, `preload.ts 应包含 ${varName} 数组`).toBeTruthy()
  // ★ 必须先剥掉 `//` 行注释再数引号：V3_INVOKE_CHANNELS 里存在
  //   「V4.3 起带参：'settings' …，'main' …」这类**注释里带引号**的说明，
  //   朴素 /'([^']+)'/g 会把 'settings' / 'main' 当成两个通道 → 数出 48（真实 46）。
  //   已核验：四个数组体内所有字符串字面量均不含 `/`，故按行剥注释不会误伤通道名。
  const body = m![1]!.replace(/\/\/[^\n]*/g, '')
  return Array.from(body.matchAll(/'([^']+)'/g)).map((x) => x[1]!)
}

describe('QA-V4-ipc 冻结契约（V2 已冻结，禁止增删）', () => {
  it('INVOKE_CHANNELS 恒 25 项', () => {
    expect(extractPreloadList('INVOKE_CHANNELS')).toHaveLength(25)
  })

  it('EVENT_CHANNELS 恒 3 项（reminder:show / app:activateEntry / ocr:progress）', () => {
    expect(extractPreloadList('EVENT_CHANNELS').sort()).toEqual([
      'app:activateEntry',
      'ocr:progress',
      'reminder:show'
    ])
  })
})

describe('QA-V4-ipc V3 可追加清单', () => {
  it('V3_INVOKE_CHANNELS 现为 63 项（增加主窗口可见性查询）', () => {
    expect(extractPreloadList('V3_INVOKE_CHANNELS')).toHaveLength(63)
    expect(extractPreloadList('V3_INVOKE_CHANNELS')).toContain('win:isVisible')
    expect(extractPreloadList('V3_INVOKE_CHANNELS')).toContain('online:cancelAppUpdate')
  })

  it('★ app:consumeInstallDonateFlag 在可追加清单里，且**不在**冻结的 INVOKE_CHANNELS 中（V4.27 打赏）', () => {
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    expect(v3).toContain('app:consumeInstallDonateFlag')
    expect(frozen).not.toContain('app:consumeInstallDonateFlag')
    // 冻结契约必须仍是 25 项 —— 加通道只能走 V3 清单
    expect(frozen).toHaveLength(25)
  })

  it('★ ranking:sync / ranking:status 在可追加清单里，且**不在**冻结的 INVOKE_CHANNELS 中', () => {
    // V4.18 第 2 期：软科三榜同步是主进程唯一出网点，两条通道只进可追加清单
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    expect(v3).toContain('ranking:sync')
    expect(v3).toContain('ranking:status')
    expect(frozen, 'ranking:* 不应进入冻结契约').not.toContain('ranking:sync')
    expect(frozen, 'ranking:* 不应进入冻结契约').not.toContain('ranking:status')
  })

  it('★ uni:listAllNames 在可追加清单里，且**不在**冻结的 INVOKE_CHANNELS 中', () => {
    // 「所在学校」下拉要覆盖四专业全部院校，uni:list 硬编码当前专业拿不到其余三个专业
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    expect(v3).toContain('uni:listAllNames')
    expect(frozen, 'uni:listAllNames 不应进入冻结契约').not.toContain('uni:listAllNames')
    // 冻结的两个数组长度不受本次改动影响
    expect(frozen).toHaveLength(25)
    expect(extractPreloadList('EVENT_CHANNELS')).toHaveLength(3)
  })

  it('uni:listAllNames 主进程注册了 handle(…)', () => {
    expect(mainSrc).toContain("handle('uni:listAllNames'")
  })

  it('V3_EVENT_CHANNELS 现为 9 项（含主窗口可见性通知）', () => {
    const list = extractPreloadList('V3_EVENT_CHANNELS')
    expect(list).toHaveLength(9)
    for (const ch of [
      'uni:updated',
      'win:maximizedChanged',
      'win:visibilityChanged',
      'widget:refresh',
      'app:openSettings',
      'app:openHome',
      // V4.14：挂件→主 方向的数据变更通知（补上原本缺失的一半，详见 preload.ts 注释）
      'data:updated',
      'online:updated',
      'theme:changed'
    ]) {
      expect(list).toContain(ch)
    }
    // 阶段 3/4/14 的新事件不得污染冻结的 3 项 EVENT_CHANNELS
    for (const ch of ['widget:refresh', 'app:openSettings', 'app:openHome', 'data:updated']) {
      expect(extractPreloadList('EVENT_CHANNELS')).not.toContain(ch)
    }
  })

  /* =============================================================
   * ★★ V4.14 data:updated 三侧一致性护栏 ━━━━━━━━━━━━━━━━━━━━━━━━━
   * 补的是「挂件→主」这一侧：主→挂件早通（widget:refresh），反方向原本缺失，
   * 7 个写入 handler 只落盘不通知 → 挂件快捷添加后主窗口 state 停在旧数据。
   *
   * ★ 为什么值得单独立护栏：本文件上面 V4.12 那一节的结论是「三条 bug 全是
   *   **写了但没人用**」—— 静态 QA 此前全绿，因为它只断言「值被读到了」。
   *   data:updated 是同一族：通道加了、订阅加了，但只要有一个 handler 漏调
   *   sendDataUpdated，界面就重新坏掉，而所有既有断言依然全绿。
   *   所以这里必须把「7 个 handler 全都调了」钉死。
   * ============================================================= */
  it('★★ data:updated 三侧齐全：preload 白名单 + 主进程发送 + 渲染层订阅（V4.14）', () => {
    // ① preload 白名单（上面已断言长度，这里盯「真的在数组里」）
    expect(extractPreloadList('V3_EVENT_CHANNELS')).toContain('data:updated')

    // ② 主进程：发送函数存在，且只发主窗口（不发挂件，否则挂件 double load）
    expect(mainSrc).toContain("win.webContents.send('data:updated')")
    // sendDataUpdated 函数体内不应出现 peekWidgetWindow —— 那是「发给挂件」的写法
    const fnStart = mainSrc.indexOf('function sendDataUpdated')
    expect(fnStart, 'electron/ipc.ts 应定义 sendDataUpdated').toBeGreaterThan(-1)
    const fnBody = mainSrc.slice(fnStart, mainSrc.indexOf('}', mainSrc.indexOf('send(', fnStart)) + 1)
    expect(fnBody, 'sendDataUpdated 只应发主窗口，不得发给挂件').not.toContain('peekWidgetWindow')
    expect(fnBody, 'sendDataUpdated 不应发 payload（主窗口无脑重拉即可）').not.toMatch(/send\(['"]data:updated['"],\s*[^)]/)

    // ③ 渲染层：src/ipc.ts 有 onDataUpdated 封装，App.tsx 真的订阅了
    expect(rendererSrc).toContain('export function onDataUpdated')
    expect(rendererSrc).toMatch(/api\(\)\.on\(['"]data:updated['"]/)
    const appTsx = read('src/App.tsx')
    expect(appTsx, 'App.tsx 应订阅 onDataUpdated 并重拉').toMatch(/onDataUpdated\(\(\) => \{\s*void refreshAll\(\)\s*\}\)/)
  })

  it('★★ 8 个写入 handler 全部落盘后广播 data:updated（漏一个就复现不同步 bug）', () => {
    // ★ 判据用「handler 名 → 其后 900 字符内必须有 sendDataUpdated()」，
    //   而不是全文 count：全文计数无法发现「同一个 handler 调了两次、另一个没调」，
    //   而那正是历史上出过的漏法。
    // ⚠️ V4.16 focus:add 入列：挂件记专注后主界面图表要跟着刷新。
    //   同时它把「course:* 不得广播」的反向窗口推得更远（focus 组在 days:* 之后）。
    const required = [
      'plan:create',
      'plan:update',
      'plan:delete',
      // ★ plan:bulkCreate 是最容易漏的一个：它的 store.writePlans 在 for 循环
      //   **之后**，与另三个 plan handler 的形状不同，照着抄就会漏。
      'plan:bulkCreate',
      'days:create',
      'days:update',
      'days:delete',
      'focus:add'
    ]
    for (const ch of required) {
      const at = mainSrc.indexOf(`handle('${ch}'`)
      expect(at, `electron/ipc.ts 应有 handler ${ch}`).toBeGreaterThan(-1)
      const seg = mainSrc.slice(at, at + 900)
      expect(seg, `${ch} 落盘后必须调 sendDataUpdated()`).toContain('sendDataUpdated()')
    }
    // course:* 不得被广播：挂件不写课程，主界面写课程时自己 refreshAll，无不同步问题。
    // （若将来挂件真能改课程了，这条会失败 —— 那是故意的信号，届时再议。）
    for (const ch of ['course:replaceAll', 'course:delete']) {
      const at = mainSrc.indexOf(`handle('${ch}'`)
      expect(at, `electron/ipc.ts 应有 handler ${ch}`).toBeGreaterThan(-1)
      const seg = mainSrc.slice(at, at + 900)
      expect(seg, `${ch} 不应广播 data:updated（主界面写课程自己会刷新）`).not.toContain('sendDataUpdated()')
    }
  })

  it('V3_INVOKE_CHANNELS 包含 disc:list / disc:get / disc:switch', () => {
    const list = extractPreloadList('V3_INVOKE_CHANNELS')
    for (const ch of DISC_CHANNELS) expect(list).toContain(ch)
  })

  it('V3.4 / V4.1 新增的 6 项都在可追加清单里，且**不在**冻结的 INVOKE_CHANNELS 中', () => {
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    for (const ch of [
      'uni:addUniversity',
      'cropper:getPath',
      'cropper:pickPath',
      'cropper:launch',
      'uni:setRotation',
      'uni:removeUniversity'
    ]) {
      expect(v3, ch).toContain(ch)
      expect(frozen, `${ch} 不应进入冻结契约`).not.toContain(ch)
    }
  })

  it('V4.1 阶段 1 桌面挂件 widget:* 3 项在可追加清单里，且**不在**冻结的 INVOKE_CHANNELS 中', () => {
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    for (const ch of ['widget:show', 'widget:hide', 'widget:toggle']) {
      expect(v3, ch).toContain(ch)
      expect(frozen, `${ch} 不应进入冻结契约`).not.toContain(ch)
    }
  })

  it('V4.1 阶段 2~4 新增的 widget:* 7 项都在可追加清单里，且不在冻结契约中', () => {
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    for (const ch of [
      'widget:saveBounds',
      'widget:setCollapsed',
      'widget:setInputMode',
      'widget:openSettings',
      'widget:resetPos',
      'widget:notifyRefresh',
      'widget:autoFit'
    ]) {
      expect(v3, ch).toContain(ch)
      expect(frozen, `${ch} 不应进入冻结契约`).not.toContain(ch)
    }
  })

  it('★ 冲突②：widget:setInputMode 必须在 preload 白名单里（否则快捷添加打不出字）', () => {
    expect(extractPreloadList('V3_INVOKE_CHANNELS')).toContain('widget:setInputMode')
  })
})

describe('QA-V4-ipc 桌面挂件窗口（V4.1 阶段 2~4）', () => {
  it('主进程 widget:* 通道都注册了 handle(…)', () => {
    for (const ch of [
      'widget:show',
      'widget:hide',
      'widget:toggle',
      'widget:saveBounds',
      'widget:setCollapsed',
      'widget:setInputMode',
      'widget:openSettings',
      'widget:resetPos',
      'widget:notifyRefresh',
      'widget:autoFit'
    ]) {
      expect(mainSrc, ch).toContain(`handle('${ch}'`)
    }
  })

  it('★ 冲突①：窗口尺寸已按视觉稿改为 320×420 / 最小 260×180（不再是 300×220 / 200×140）', () => {
    const start = mainProcessSrc.indexOf('function createWidgetWindow()')
    const body = mainProcessSrc.slice(start, mainProcessSrc.indexOf('function ensureWidgetWindow('))
    expect(body).toContain('width: WIDGET_DEFAULT_W')
    expect(body).toContain('height: WIDGET_DEFAULT_H')
    expect(body).toContain('minWidth: WIDGET_MIN_W')
    expect(body).toContain('minHeight: WIDGET_MIN_H')
    //旧值必须已消失
    expect(body).not.toContain('width: 300')
    expect(body).not.toContain('minWidth: 200')
  })

  it('★ 用户决策①：恢复位置必须经resolveWidgetBounds（内含 workArea 越界回落）', () => {
    expect(mainProcessSrc).toContain('resolveWidgetBounds(')
    // 定位统一收敛在 applyWidgetBounds()：读持久化坐标 → 取 workArea → 交给 resolveWidgetBounds
    const start = mainProcessSrc.indexOf('function applyWidgetBounds(')
    expect(start).toBeGreaterThan(-1)
    const end = mainProcessSrc.indexOf('function persistWidgetBounds(')
    const body = mainProcessSrc.slice(start, end > start ? end : start + 800)
    expect(body).toContain('prefs.widgetPos')
    expect(body).toContain('workArea')
    // ★ 只匹配调用形态的前缀：N1 起该调用多了第4 个参数（实测内容高 widgetContentH），
    //   意图（定位统一收敛到 resolveWidgetBounds，含 workArea 越界回落）不变，
    //   故不能把断言写死成完整参数列表，否则任何加参数都会假红。
    expect(body).toMatch(/resolveWidgetBounds\(\s*prefs\.widgetPos,\s*workArea,\s*prefs\.widgetCollapsed/)
  })

  it('★ 用户决策①：定位在「首次创建」与「隐藏后重开」两条路径上都生效', () => {
    // 首次创建：ready-to-show 里定位（否则透明窗会先按屏幕居中闪一下）
    const rdy = mainProcessSrc.indexOf("win.once('ready-to-show'")
    expect(rdy).toBeGreaterThan(-1)
    expect(mainProcessSrc.slice(rdy, rdy + 300)).toContain('applyWidgetBounds(win)')
    // 隐藏后重开：ensureWidgetWindow 里定位
    const ens = mainProcessSrc.indexOf('function ensureWidgetWindow(')
    expect(mainProcessSrc.slice(ens, ens + 700)).toContain('applyWidgetBounds(win)')
  })

  it('★ 用户决策①：拖动结束(moved)要落盘，且**不再**监听 resized（V4.2 锁死尺寸）', () => {
    expect(mainProcessSrc).toContain("win.on('moved'")
    expect(mainProcessSrc).toContain('persistWidgetBounds')
    //★ resizable:false 之后用户无法缩放，而 Windows 上程序性 setContentSize
    //   是会触发 resized 的 —— 留着它只会让每次 autoFit 都回调进落盘，形成回环。
    expect(mainProcessSrc).not.toContain("win.on('resized'")
  })

  it('★ 冲突②：setInputMode 实现里setFocusable(true) + focus() 成对出现，收起复原 false', () => {
    // ★ 必须锚在**实现**而不是 WidgetOps 接口里的同名签名 ——
    //   接口声明排在前面，indexOf 会命中它，slice 出来只有签名没有函数体。
    const start = mainProcessSrc.indexOf('setInputMode: (enabled: boolean) => {')
    expect(start, 'main.ts 应有 setInputMode 实现').toBeGreaterThan(-1)
    const end = mainProcessSrc.indexOf('resetPos: () => {', start)
    const body = mainProcessSrc.slice(start, end > start ? end : start + 600)
    expect(body).toContain('win.setFocusable(true)')
    expect(body).toContain('win.focus()')
    expect(body).toContain('win.setFocusable(false)')
  })

  it('★ 折叠态必须先放开 minHeight，否则 setBounds 到 56px 会被 180夹住', () => {
    expect(mainProcessSrc).toContain('setMinimumSize')
  })

  it('★ 阶段 4：托盘菜单含「打开桌面挂件」（兑现 SettingsView 的文案承诺）', () => {
    const start = mainProcessSrc.indexOf('function buildTrayMenu()')
    const body = mainProcessSrc.slice(start, mainProcessSrc.indexOf('function createTray('))
    expect(body).toContain('打开桌面挂件')
    expect(body).toContain('ensureWidgetWindow(true)')
  })

  it('硬约束 C1：挂件偏好只落 ui-prefs.json，Settings 仍恒 6 字段', () => {
    // UiPrefs 新增 4 个挂件字段
    for (const f of ['widgetPos', 'widgetCollapsed', 'widgetEnabled', 'widgetSections']) {
      expect(typesSrc, f).toContain(f)
    }
    // Settings 接口仍是那6 个字段
    const m = typesSrc.match(/export interface Settings \{([\s\S]*?)\n\}/)
    expect(m, 'types.ts 应含 Settings 接口').toBeTruthy()
    // ★ 同 extractPreloadList：先剥 `//` 行注释再匹配字段。
    //   行首锚定 + 恰好 2 空格缩进会把「缩进 2 空格的注释」误当字段 ——
    //   现有 `// 节次-时间映射（…）` 因首token 是 `//`（非 \w）才侥幸没中，
    //   一旦有人写成 `// TODO: xxx` 就会凭空多出一个叫TODO 的字段而假红。
    const settingsBody = m![1]!.replace(/\/\/[^\n]*/g, '')
    const fields = Array.from(settingsBody.matchAll(/^\s{2}(\w+)\??:/gm)).map((x) => x[1]!)
    expect(fields.sort()).toEqual(
      ['periodTimes', 'remindAdvanceMinutes', 'soundEnabled', 'soundId', 'theme', 'trayEnabled'].sort()
    )
  })
})

describe('QA-V4-ipc 桌面挂件窗口（V4.1 阶段 1）', () => {
  it('主进程 widget:* 通道都注册了 handle(…)', () => {
    for (const ch of ['widget:show', 'widget:hide', 'widget:toggle']) {
      expect(mainSrc).toContain(`handle('${ch}'`)
    }
  })

  it('main.ts 挂件窗口为单例懒建（ensureWidgetWindow），不在 app 启动路径里无条件建窗', () => {
    // 单例复用：ensureWidgetWindow 内部判空后建窗，调用方只拿引用不重复 create
    expect(mainProcessSrc).toContain('function createWidgetWindow()')
    expect(mainProcessSrc).toContain('function ensureWidgetWindow(')
    // 阶段 1 刻意不在 whenReady 里 createWidgetWindow()，以免提前改变 window-all-closed 语义
    const whenReadyIdx = mainProcessSrc.indexOf('app.whenReady()')
    const readyTail = mainProcessSrc.slice(whenReadyIdx)
    expect(readyTail).not.toContain('createWidgetWindow()')
  })

  it('挂件窗口使用 transparent:true + resizable:false + frame:false（V4.2 已锁死尺寸）', () => {
    const start = mainProcessSrc.indexOf('function createWidgetWindow()')
    expect(start).toBeGreaterThan(-1)
    const body = mainProcessSrc.slice(start, mainProcessSrc.indexOf('function ensureWidgetWindow('))
    expect(body).toContain('transparent: true')
    // ★ resizable 必须为 false：用户实测反馈「折叠态被拖成巨大白框」「展开后显示不全」，
    //   两者都源于「用户能改尺寸」这一前提。锁死后该前提不成立。
    expect(body).toContain('resizable: false')
    expect(body).not.toContain('resizable: true')
    expect(body).toContain('frame: false')
    expect(body).toContain('skipTaskbar: true')
    expect(body).toContain('focusable: false')
    expect(body).toContain('alwaysOnTop: true')
  })

  it('★ V4.2：persistWidgetBounds 不再反推折叠态、也不再污染 widgetContentH', () => {
    const start = mainProcessSrc.indexOf('function persistWidgetBounds(')
    expect(start).toBeGreaterThan(-1)
    const end = mainProcessSrc.indexOf('function ensureWidgetWindow(', start)
    const body = mainProcessSrc.slice(start, end > start ? end : start + 900)
    // ①不得写 widgetCollapsed：旧代码用 h<=64 反推，用户在折叠态拖一下窗口
    //   就会被误判成「展开」，下次启动渲染层按展开渲染却只有折叠内容 → 巨大白框。
    //   折叠态是显式用户动作，只由 setCollapsed 一个地方写。
    expect(body).not.toContain('widgetCollapsed')
    // ② 不得写 widgetContentH = h：这里的 h 是**窗口高**，而该变量语义是
    //   **渲染层实测的内容自然高**。混用会让展开目标高度算错、底部被裁。
    expect(body).not.toContain('widgetContentH =')
    // ③ 宽度必须写死常量，不再采信任何回读/落盘宽度
    expect(body).toContain('w: WIDGET_DEFAULT_W')
  })

  it('★ V4.2：setCollapsed 与 autoFit 的高度上限统一走 widgetMaxHeight', () => {
    // 三处各写一遍 `屏幕高 - 48` 一定会漂移；收敛到纯函数后才有一处权威
    expect(mainProcessSrc).toContain('widgetMaxHeight')
    const scStart = mainProcessSrc.indexOf('setCollapsed: (collapsed: boolean) => {')
    const scEnd = mainProcessSrc.indexOf('setInputMode: (enabled: boolean) => {', scStart)
    const scBody = mainProcessSrc.slice(scStart, scEnd > scStart ? scEnd : scStart + 800)
    // zoom 口径必须与 autoFit 一致：曾硬编码 1，150% 缩放下展开高度会偏低
    expect(scBody).toContain('getZoomFactor()')
    expect(scBody).toContain('widgetMaxHeight(workArea)')
    const afStart = mainProcessSrc.indexOf('autoFit: (contentH?: number) => {')
    expect(afStart).toBeGreaterThan(-1)
    // autoFit 是 createWidgetOps 的最后一项，函数体一直延伸到该函数末尾
    const afEnd = mainProcessSrc.indexOf('function buildTrayMenu(', afStart)
    const afBody = mainProcessSrc.slice(afStart, afEnd > afStart ? afEnd : afStart + 1600)
    expect(afBody).toContain('widgetMaxHeight(workArea)')
  })

  it('★ V4.2：setCollapsed / autoFit 的 y 必须夹住屏幕上沿', () => {
    //保持底边不动（向上长高）符合直觉，但折叠态贴在屏幕顶端时
    // curY + (curH - nextH) 会是负数 → 窗口被顶出屏幕、用户再也够不到。
    const scStart = mainProcessSrc.indexOf('setCollapsed: (collapsed: boolean) => {')
    const scEnd = mainProcessSrc.indexOf('setInputMode: (enabled: boolean) => {', scStart)
    const scBody = mainProcessSrc.slice(scStart, scEnd > scStart ? scEnd : scStart + 800)
    expect(scBody).toContain('Math.max(workArea.y,')
    const afStart = mainProcessSrc.indexOf('autoFit: (contentH?: number) => {')
    const afEnd = mainProcessSrc.indexOf('function buildTrayMenu(', afStart)
    const afBody = mainProcessSrc.slice(afStart, afEnd > afStart ? afEnd : afStart + 1600)
    expect(afBody).toContain('Math.max(workArea.y,')
  })

  it('★ V4.3：折叠锚点必须是「保持顶边」，即 y 直接取 curY夹紧（向上折叠）', () => {
    // 用户原话「折叠向上折叠」。两种锚点：
    //   保持底边 = curY + (curH - nextH) → 窗口从下往上收，像往屏幕里滑进去
    //   保持顶边 = curY                 → 内容向上折叠，底边上升
    // 离屏探针实测：pos=[692,274] → 折叠后 pos=[692,274]（y 不变）、
    // 高度 468→200、底边上移 268px，即「向上折叠」成立。
    // 旧式 `curH` 已被删除（顶边锚定算 nextY 只需 curY 与 nextH），
    // tsconfig的 noUnusedLocals 会抓到残留，这里再加一道静态断言双保险。
    const scStart = mainProcessSrc.indexOf('setCollapsed: (collapsed: boolean) => {')
    const scEnd = mainProcessSrc.indexOf('setInputMode: (enabled: boolean) => {', scStart)
    const scBody = mainProcessSrc.slice(scStart, scEnd > scStart ? scEnd : scStart + 900)
    expect(scBody).toMatch(/Math\.min\(curY, maxY\)/)
    // ★ 断言前先剥注释：代码里已无 curH，但**注释里**写着
    //   「原 curY + (curH - nextH) 是保持底边」——不剥就会命中自己写的说明文字。
    const scCode = scBody.replace(/\/\/[^\n]*/g, '')
    expect(scCode).not.toContain('curH')
    expect(scCode).not.toMatch(/curY \+ \(curH/)

    const afStart = mainProcessSrc.indexOf('autoFit: (contentH?: number) => {')
    const afEnd = mainProcessSrc.indexOf('function buildTrayMenu(', afStart)
    const afBody = mainProcessSrc.slice(afStart, afEnd > afStart ? afEnd : afStart + 1800)
    expect(afBody).toMatch(/Math\.min\(curY, maxY\)/)
    // 同上：autoFit 的注释里也留了旧公式作对照，断言前先剥注释
    expect(afBody.replace(/\/\/[^\n]*/g, '')).not.toMatch(/curY \+ \(curH/)
  })

  it('★ V4.2：applyWidgetBounds 不再有从不生效的 persist 死参数', () => {
    const start = mainProcessSrc.indexOf('function applyWidgetBounds(')
    expect(start).toBeGreaterThan(-1)
    const end = mainProcessSrc.indexOf('function applyWidgetRect(', start)
    const body = mainProcessSrc.slice(start, end > start ? end : start + 700)
    expect(body).not.toContain('persist')
    expect(body).not.toContain('persist = false')
  })

  it('透明窗必须显式声明全透明 backgroundColor（否则 Windows 上残留不透明底）', () => {
    expect(mainProcessSrc).toContain("backgroundColor: '#00000000'")
  })
})

describe('QA-V4-ipc 渲染层封装（src/ipc.ts）', () => {
  it('导出 discList / discGet / discSwitch 三个包装函数', () => {
    expect(rendererSrc).toContain('export const discList')
    expect(rendererSrc).toContain('export const discGet')
    expect(rendererSrc).toContain('export const discSwitch')
  })

  it('三个包装函数分别 invoke 对应通道', () => {
    expect(rendererSrc).toContain("invokeTyped<DisciplineCatalog>('disc:list')")
    expect(rendererSrc).toContain("invokeTyped<DisciplineSnapshot>('disc:get'")
    expect(rendererSrc).toContain("invokeTyped<DisciplineSwitchResult>('disc:switch'")
  })
})

describe('QA-V4-ipc 主进程注册（electron/ipc.ts）', () => {
  it("三个 disc:* 通道都注册了 handle('…')", () => {
    for (const ch of DISC_CHANNELS) {
      expect(mainSrc).toContain(`handle('${ch}'`)
    }
  })
})

describe('QA-V4-ipc 硬约束 C2 与事件契约', () => {
  it('disc:* 三个通道不在冻结的 INVOKE_CHANNELS 里（否则违反 C2）', () => {
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    for (const ch of DISC_CHANNELS) expect(frozen).not.toContain(ch)
  })

  it("onUniUpdated 的 reason 联合类型包含 'discipline'", () => {
    const m = rendererSrc.match(/export function onUniUpdated\([\s\S]*?\n\)/)
    expect(m, 'src/ipc.ts 应含 onUniUpdated').toBeTruthy()
    const sig = m![0]!
    expect(sig).toContain("'library'")
    expect(sig).toContain("'discipline'")
    // 切专业后走的是 uni:updated 广播
    expect(rendererSrc).toContain("api().on('uni:updated'")
  })
})
/* =============================================================
 * QA-V4.3.3 挂件常驻三行轮盘 · TSX 与 CSS 的几何必须同步
 * ---------------------------------------------------------------
 * 形态第三次变更（务必先读这段历史，否则会照着过期注释改错）：
 *   V4.3   就地替换：点数字 → 该位置换成三行轮盘（可视高 72px）
 *   V4.3.2 浮层覆盖：改成absolute 迷你轮盘（可视高 = 行高28px），
 *           对外承诺「点击后数字位置、大小均不变」
 *   V4.3.3 **常驻三行**（当前形态）：不再需要点击，轮盘一直躺在专注卡片里；
 *           滚轮/拖动改草稿值，点 ✓ 或点空白处才落盘
 *
 * V4.3.2 为什么被否掉（这一条比任何代码都重要）：
 *   浮层保住了 .tm 的**元素盒**（探针量getBoundingClientRect 两态都是 x=92），
 *   但用户看到的是**文字墨迹** —— 离屏探针改用 Range 量墨迹后实测：
 *     空闲「25:00」ink 起点 x=92，浮层轮盘「25」ink 起点 x=181.23 → **右移 89.23px**
 *   根因是 .tm 是 text-align:start（贴左）而 .wg-wheel-row 曾是 center。
 *   更本质的问题：「点开 → 收起」这组状态与「位置不变」本质上互斥 ——
 *   内容从「25:00」变成「25」本身就是替换，观感上不可能「不变」。
 *   改成常驻后没有开合态，也就不再需要这条承诺。
 *
 * ★ 断言的是「同一事实的两份字面量必须一致」：TSX 的 WHEEL_ROW_H /
 *   WHEEL_VIS_H / WHEEL_VIS_TOP 与 CSS 的 .wg-wheel height /
 *   .wg-wheel-row height / .wg-wheel-band top —— 五处必须同步。
 *   任一处单独改动都会让 band 停留位与裁切线错位（数字浮在 band外/被裁一半），
 *   而tsc 与纯函数测试**一个都不会红**（V4.2踩过的坑）。
 * ============================================================= */
describe('QA-V4.3.3 挂件常驻三行轮盘 · TSX 与 CSS 几何必须同步', () => {
  const widgetTsx = read('src/widget.tsx')
  const widgetCss = readCss('src/widget.css')

  const rowH = Number(widgetTsx.match(/const WHEEL_ROW_H = (\d+)/)?.[1])
  /** V4.4：可视高84 = 行高 × 3，真正装下三整行（邻行不再被裁） */
  const visH = Number(widgetTsx.match(/const WHEEL_VIS_H = (\d+)/)?.[1])
  const visTop = (visH - rowH) / 2

  it('TSX 的 WHEEL_VIS_H / WHEEL_VIS_TOP 语义正确，且与 CSS 完全对齐', () => {
    expect(Number.isFinite(rowH)).toBe(true)
    // ★★ V4.4 契约演进：可视高**必须是行高的整数倍**（84 = 28 × 3） ━━━━━━━
    // 旧契约是「字面量 72，且必须**不是**行高整数倍」—— 那是在保护「上下露出的
    // 部分必然是一部分，靠渐隐压住切口」这个设计。但实测证明该设计有致命缺陷：
    // 72px 装不下 3×28=84，每行上下各被裁 6px，探针量到邻行墨迹
    // 上 -5→21 / 下 51→77，即各缺 5px，表现为「20」「30」各缺一头。
    // 而这个缺口**无法用阈值绕开** —— 隔离带(40px)要活在渐隐透明区里，
    // 渐隐要用不透明段盖住切口(0–21 / 51–72)，两者在 72px 下数学上互斥。
    // 所以正解是把可视高提到装得下三行，切口从源头消失。
    expect(widgetTsx).toContain('const WHEEL_VIS_H = 84')
    expect(visH).toBe(84)
    // 核心不变量：可视高 = 行高 × 3（三整行），邻行墨迹完整落在窗口内
    expect(visH % rowH).toBe(0)
    expect(visH / rowH).toBe(3)
    expect(widgetTsx).toContain('const WHEEL_VIS_TOP = (WHEEL_VIS_H - WHEEL_ROW_H) / 2')
    expect(visTop).toBe(28)
  })

  it('★★ 可视高必须是行高整数倍 —— 否则邻行墨迹必被窗口裁切（V4.4 根因护栏）', () => {
    // 这条是**几何不变量**，不是风格偏好：
    // 行高写死 28px、28px 字体的墨迹盒实测 37px（比行盒高 9px，上下各溢出约 4px）。
    // 若可视高不是行高整数倍，则 (VIS_H - ROW_H)/2 的居中偏移会让
    // 上下邻行的行盒边界落在窗口边界之内 → 墨迹被 overflow:hidden 裁掉。
    // V4.3.3 的 72px 正是踩了这个坑：邻行各缺 5px，肉眼表现为「半截数字」。
    expect(visH % rowH, '可视高必须是行高整数倍，否则邻行墨迹被裁').toBe(0)
    // 反向确认：旧值 72 确实不满足（护栏的有效性证明，防止有人把断言改成恒真）
    expect(72 % rowH).not.toBe(0)
  })

  it('★ CSS .wg-wheel 高度 = TSX 的 WHEEL_VIS_H，且必须 position:relative（常驻要真实占位）', () => {
    // 关键：断言的是**两份字面量相等**，不是「等于某个魔数」。
    // 之前写成 `visH = rowH * 3` 就等于把「TSX 写错」也定义成了正确，
    // 护栏反而成了错值的帮凶（V4.3.3 实际踩过：TSX 84/28 vs CSS 72/22，差 6px）。
    const body = cssRuleBody(widgetCss, '.wg-wheel')
    const m = body.match(/height: (\d+)px/)
    expect(m, '.wg-wheel 应有 height').toBeTruthy()
    expect(Number(m![1])).toBe(visH)
    // relative/in-flow 才是常驻；absolute 会退回V4.3.2 浮层，与 .tm 叠在一起
    expect(body).toContain('position: relative')
    // 上下渐隐/裁切依赖 overflow:hidden，缺了就会看到全部 24 行
    expect(body).toContain('overflow: hidden')
    // ★ 常驻后 .tm 与轮盘互斥渲染，.wg-focus-mid 不再需要当定位上下文
    expect(widgetCss).not.toContain('.wg-focus-mid.picking .tm')
  })

  it('★ 隔离带：band 是 .sel 的子元素（定位天然跟随选中行，不再依赖像素 top）', () => {
    // 【契约演进，2026-10-05 方案 B】旧契约是「band 是 .wg-wheel 的独立绝对定位
    // 兄弟，top=22px(=WHEEL_VIS_TOP)、height=28px(=行高)」。
    // 该设计有结构性缺陷（离屏探针实测三轮失败，见 widget.tsx 注释）：
    //   ① band 在 .wg-wheel-list 之外，而 list 带 inline transform
    //      → transform 创建层叠上下文 → sel 行的 z-index 压不住 band
    //      → hitTest="wg-wheel-band"，蓝条把自己的数字盖住（空蓝条）。
    //   ② 移入 list 内但保持 sibling + top:0 → band 永远落在内容第 0 行，
    //      而选中行是第 index 行（25 分钟 = index 4）→ bandVsSelTop = -107px。
    // 现契约：band 渲染在 .sel 行**内部**，「压在正中行」由 DOM 层级保证，
    // 像素 top 偏移不再是正确性来源。
    // band 必须与 {v} 数字同处 .wg-wheel-row 的 children
    expect(widgetTsx).toContain('<span className="wg-wheel-band" />')
    // ★ 精确判据：band 由 `i === index ? ... : null` 条件渲染，
    //   即它**只存在于选中行内部**。若哪天被挪回 list 直属或改成无条件渲染，
    //   这条会立刻失败——那正是三轮失败里的 ①/② 两种形态。
    expect(widgetTsx).toMatch(
      /\{i === index \? <span className="wg-wheel-band" \/> : null\}/
    )
  })

  it('★ 隔离带高度 > 选中行墨迹盒（40 > 37），否则盖不住邻行侵入', () => {
    // 为什么需要加高：行高写死 28px(WHEEL_ROW_H)，而 28px 字号在 28px 行盒里
    // 墨迹盒实测高 37px（溢出约 4px/侧）；邻行 20px 字号墨迹盒仍侵入 4px/3px。
    // 「邻行缩小」只能把侵入从 5px 降到 3px，**无法归零**。
    // 唯一能归零的办法是给选中行一条不透明色带把侵入部分盖住，
    // 因此 band 必须比墨迹盒高。
    const body = cssRuleBody(widgetCss, '.wg-wheel-band')
    const h = body.match(/height: (\d+)px/)
    expect(h, '.wg-wheel-band 应有 height').toBeTruthy()
    // 37 = 28px 字号在 28px 行盒里的实测墨迹盒高；留 3px 余量 → 40
    expect(Number(h![1]), '隔离带必须高于 37px 墨迹盒').toBeGreaterThan(37)
    // 用 top:50% + translateY(-50%) 相对行盒垂直居中，不写死像素 top
    expect(body).toContain('top: 50%')
    expect(body).toContain('translateY(-50%)')
  })

  it('★ 数字浮在隔离带之上（.wg-wheel-num z-index 高于 band 的0）', () => {
    // band 铺满整行形成完整色带 → 它成了行内最宽的盒子，会盖住同行的裸文本。
    // 因此数字必须用 <b class="wg-wheel-num"> 包裹并提升层级。
    const band = cssRuleBody(widgetCss, '.wg-wheel-band')
    const num = cssRuleBody(widgetCss, '.wg-wheel-num')
    const bandZ = Number(band.match(/z-index: (-?\d+)/)?.[1] ?? 99)
    const numZ = Number(num.match(/z-index: (-?\d+)/)?.[1] ?? -1)
    expect(numZ, '数字 z-index 必须高于隔离带').toBeGreaterThan(bandZ)
    // <b> 的浏览器默认粗体/外边距会破坏「28px + 左对齐 + padding-left:2px」硬契约
    expect(num).toContain('font-weight: inherit')
    expect(num).toContain('margin: 0')
  })

  it('CSS .wg-wheel-row 行高/line-height 与 TSX 一致（否则 band 与文字不同高）', () => {
    const m = widgetCss.match(/\.wg-wheel-row \{[\s\S]*?height: (\d+)px;[\s\S]*?line-height: (\d+)px/)
    expect(m, '.wg-wheel-row 应有 height/line-height').toBeTruthy()
    expect(Number(m![1])).toBe(rowH)
    expect(Number(m![2])).toBe(rowH)
  })

  it('★ 轮盘字号 = --fs-2xl；倒计时 .tm 在 V4.5-C 后改为 --fs-4xl（层级差，刻意不同号）', () => {
    // 【契约演进，2026-10-05 方案 C】原断言是「两者必须同号（都是 --fs-2xl）」。
    // 现在 .tm 提到 --fs-4xl(40px)，因为 28px 数字悬在 84px 恒高盒里上下各空 28px、显空。
    // 不同号是**刻意的层级设计**：空闲=设置值(28px)、计时=剩余值(40px)，不是同一类信息。
    // 真正不能丢的契约是「两态数字水平位置一致」，由下面那条居中 + tabular-nums 守住。
    const m = widgetCss.match(/\.wg-wheel-row \{[\s\S]*?font-size: ([^;]+);/)
    expect(m, '.wg-wheel-row 应有 font-size').toBeTruthy()
    expect(m![1]!.trim()).toBe('var(--fs-2xl)')
    const tm = widgetCss.match(/\.wg-focus-mid \.tm \{[^}]*?font-size: ([^;]+);/)
    expect(tm![1]!.trim()).toBe('var(--fs-4xl)')
  })

  it('★★ 数字在色带内居中，且必须配 tabular-nums（V4.5 契约演进）', () => {
    // 【契约演进，2026-10-05】旧契约是「必须 text-align:left，禁止 center」，
    // 依据是探针实测：center 时「5」ink x=189.61、「120」ink x=172.84，每滚一格左右跳。
    //
    // 为什么现在可以推翻——不是「探针错了」，而是**前提变了**：
    //   ① left 契约是为 V4.3.2「浮层轮盘整块替换 .tm」设计的，
    //      那时的问题是两个元素的对齐方式不同（.tm 贴左 / 轮盘居中）导致跳位；
    //   ② V4.3.3 起轮盘**常驻**，.tm 与轮盘互斥渲染、同一时刻只存在一个，
    //      「两态对齐不一致」的原始场景已消失，left 只剩下副作用：
    //      隔离带铺满 212px 而数字缩在左角（用户实拍：「不在视觉中心」）。
    //
    // ★ 残余抖动如实记录在案：居中 + tabular-nums 后，**同位数档位逐像素稳定**
    //   （10–95 两位、100–120 三位）；只有跨位数边界的两档（9→10、95→100）
    //   会位移约半个数字宽。23 档里 2 个边界，换整卡视觉居中，划算。
    //   若哪天要求「任何滚动都零横向位移」，把这两条改回 left 并删掉 tabular-nums 即可。
    const row = widgetCss.match(/\.wg-wheel-row \{([\s\S]*?)\}/)![1]!.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(row).toContain('text-align: center')
    expect(row).not.toContain('text-align: left')
    // 居中能成立的前提是等宽数字，否则同位数档位宽度不同 → 每滚一格照样跳
    expect(row).toContain('font-variant-numeric: tabular-nums')
    // ★ .tm 必须成对改：V4.3.3 那个「数字位置还是改变了」的根因就是两态对齐不一致。
    //   只改轮盘不改 .tm，等于把同一个 bug 换个方向重犯。
    const tm = cssRuleBody(widgetCss, '.wg-focus-mid .tm')
    expect(tm, '.tm 必须与轮盘同为居中').toContain('text-align: center')
    expect(tm, '.tm 必须与轮盘同为等宽数字').toContain('font-variant-numeric: tabular-nums')
  })

  it('★ 环心不得再回显分钟数（数字唯一由色带承载，避免两个 25 抢焦点）', () => {
    // 方案 B 让空闲环显示「25 分钟」，而色带里也是「25」——同一张 320px 卡片
    // 两个 25，视觉重心分裂。V4.5 起环心空闲态为空，只保留时长弧长。
    expect(widgetTsx).not.toContain('txt dur')
    expect(widgetCss).not.toContain('.wg-ring .txt.dur')
  })

  /* =============================================================
   * ★★ V4.8「点暂停却是结束」回归护栏 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   * 用户实拍「点暂停却是结束」。真机 CDP 每秒采样拿到铁证：
   *   运行中  tm="24:56"  按钮=["暂停","结束"]
   *   点暂停  tm=null      按钮=["继续","重置"]← 轮盘回来了
   *   再等 8 秒 仍是 tm=null / ["继续","重置"]（冻结了，没在偷偷跑）
   * 内部状态其实**完全正确**：focusLeft 仍是 24:56，「继续」也确实能接着跑。
   * 坏的是**渲染条件** `focusActive ?倒计时 : 轮盘`：暂停把 focusActive
   * 打成 false → 立刻回退到轮盘，而轮盘显示**满档「25」**（pickingMinutes 初值）
   * → 用户看到「满格 25:00 + 按钮变「重置」」，视觉上就是一个被结束的计时器。
   *
   * ★ 为什么这类 bug 静态 QA 抓不到、却必须加这条护栏：
   *   原来的写法 `focusActive ? ... : ...` **完全合法**，tsc 与任何纯函数测试都不会红；
   *   它错在「语义」——把「是否运行」当成了「是否已��始」，
   *   而这两个状态在「暂停」这一档上**恰好分叉**（已开始但没运行）。
   *   凡是「二值判据选错分叉点」型bug，静态断言只能靠**把这个分叉写进断言**来防。
   * ============================================================= */
  it('★★ 倒计时渲染条件必须是「运行中 OR 已开始」，不能只看 focusActive', () => {
    // 精确匹配 V4.8 的写法：{focusActive || started ? (
    expect(widgetTsx).toMatch(/\{focusActive \|\| started \? \(/)
    // 反向护栏：裸的 {focusActive ? ( 会让暂停态回退到轮盘 → 复现「暂停变结束」
    expect(widgetTsx).not.toMatch(/\{\s*focusActive \s*\?\s*\(/)
    // started 必须是 focusLeft < focusTotalSec（与 JSX、focusLabel、结束按钮同源）
    expect(widgetTsx).toMatch(/const started = focusLeft < focusTotalSec/)
    // ★ TDZ 护栏：started 必须在用到它的两处（focusLabel / 倒计时渲染）**之前**声明。
    //   const 有暂死区，写在表达式之后是 ReferenceError 硬错误（运行时白屏，不是编译错）。
    //   【契约演进，2026-10-06V4.11】原第三处「结束按钮文案」已移除：
    //   按钮区重做后空闲态不渲染次按钮，运行/暂停态的次按钮恒为「重置」，
    //   不再有「started ? '结束' : '重置'」这种随判据变文案的写法。
    const iStarted = widgetTsx.indexOf('const started = focusLeft < focusTotalSec')
    expect(iStarted, '应能找到 started 的声明').toBeGreaterThan(-1)
    for (const [what, anchor] of [
      ['focusLabel', "focusActive ? '专注中' : started ?"],
      ['倒计时渲染', '{focusActive || started ? ('],
      ['scheduleBlock 前的focusDegrade', 'const focusDegrade = focusActive || started'],
    ] as const) {
      expect(iStarted, `${what} 必须在 started 声明之后`).toBeLessThan(
        widgetTsx.indexOf(anchor)
      )
      expect(widgetTsx.indexOf(anchor), `${what} 的锚点应存在`).toBeGreaterThan(-1)
    }
  })

  it('★★暂停时标签不得写「滚轮可调」（V4.8）', () => {
    // 暂停态屏幕上**没有轮盘**（V4.8 已改为显示冻住的倒计时），
    // 标签若还写「滚轮可调」就是在撒谎。
    expect(widgetTsx).toContain("focusActive ? '专注中' : started ? '已暂停'")
    // 【契约演进，2026-10-06 V4.11】原断言「第二按钮不得写重置」已失效：
    //   按钮区重做后，空闲态（!focusDegrade）**根本不渲染次按钮**，
    //   运行/暂停态的次按钮恒为「重置」—— 判据从 started 换成了 focusDegrade
    //   （暂停必须也能重置，否则又落回「判据错位」坑）。
    //   现行契约由下面 V4.11 那条断言锁：空闲单按钮 / 运行两按钮 / 次按钮恒为「重置」。
    expect(widgetTsx).not.toContain("{started ? '结束' : '重置'}")
  })

  /* =============================================================
   * ★★ V4.9「开始专注后日程区整块变样」回归护栏 ━━━━━━━━━━━━━━━━━━━━━
   * 用户实拍空态卡（图标 + 「今日暂无安排」+ 引导语），要求「开始专注后不改变」。
   * CDP 实测（真实挂件窗口，量 getBoundingClientRect）：
   *   空闲   .wg-empty空态卡 h=102px  x=16 y=47
   *   运行中 降级单行 .m     飘在 92px 恒高盒正中 ← 图标与两行文案整块消失
   *   暂停   （又弹回空态卡）
   * 根因两处，都要断：
   *   ① 降级分支排在空态分支**之前**，且判据是裸 focusActive ——
   *      今天没安排时也会走降级，拼出「下一节  · 今日暂无安排」（中间那个空档
   *      就是 startHm 为空留下的）。今天没课，「下一节」这个句式本身就不成立。
   *   ② 裸 focusActive 让「暂停」把日程区弹回完整卡片 —— 与 V4.8修掉的
   *      「暂停=结束」是同一类分叉点错误，必须同一个focusDegrade 判据。
   * ============================================================= */
  it('★★ 日程区降级必须「有课 且 专注已开始」，空态永不降级（V4.9）', () => {
    // 判据：focusDegrade && next —— next 为空（今日无安排）时短路，不进降级分支
    expect(widgetTsx).toContain('if (focusDegrade && next) {')
    // 反向护栏：裸 focusActive 的降级分支会把空态卡换成单行小字
    expect(widgetTsx).not.toMatch(/if \(focusActive\) \{\s*\n\s*\/\/ 稿子/)
    // 降级分支必须在空态分支**之前**判空 —— 否则空态也会被降级
    const iSched = widgetTsx.indexOf('const scheduleBlock = useMemo')
    const iDeg = widgetTsx.indexOf('if (focusDegrade && next) {')
    const iEmpty = widgetTsx.indexOf('if (!next) {', iSched)
    expect(iSched).toBeGreaterThan(-1)
    expect(iDeg).toBeGreaterThan(iSched)
    expect(iEmpty, '空态分支应存在').toBeGreaterThan(iDeg)
    // ★ 降级文案不得再出现「今日暂无安排」——空态不该由降级分支来表达
    expect(widgetTsx).not.toContain("· {next?.title ?? '今日暂无安排'}")
    expect(widgetTsx).not.toMatch(/下一节 \{startHm\} · \{next\?\./)
  })

  it('★★ focusDegrade / started 必须是单一声明，且早于全部使用点（V4.9 TDZ）', () => {
    // 同一事实只能有一份声明：V4.8 曾在文件后段声明 started，V4.9 因 scheduleBlock
    // 提前用到而不得不上移 —— 若两份都在，会静默变成两个不同变量。
    expect(
      widgetTsx.match(/const started = focusLeft < focusTotalSec/g)?.length,
      'started 只允许声明一次'
    ).toBe(1)
    expect(
      widgetTsx.match(/const focusDegrade = focusActive \|\| started/g)?.length,
      'focusDegrade 只允许声明一次'
    ).toBe(1)
    const iStarted = widgetTsx.indexOf('const started = focusLeft < focusTotalSec')
    const iDeg = widgetTsx.indexOf('const focusDegrade = focusActive || started')
    expect(iStarted).toBeGreaterThan(-1)
    expect(iDeg).toBeGreaterThan(-1)
    // 声明必须早于使用点（const TDZ 是运行时 ReferenceError，tsc 抓不到）
    for (const [what, anchor] of [
      ['scheduleBlock 降级判据', 'if (focusDegrade && next) {'],
      ['scheduleBlock useMemo 依赖', '}, [focusDegrade, next])'],
      ['focusLabel', "focusActive ? '专注中' : started ?"],
      ['倒计时渲染', '{focusActive || started ? ('],
    ] as const) {
      expect(widgetTsx.indexOf(anchor), `${what} 的锚点应存在`).toBeGreaterThan(-1)
      expect(iStarted, `${what} 必须晚于 started 声明`).toBeLessThan(widgetTsx.indexOf(anchor))
      expect(iDeg, `${what} 必须晚于 focusDegrade 声明`).toBeLessThan(widgetTsx.indexOf(anchor))
    }
  })

  /* =============================================================
   * ★★ V4.10「倒计时颜色要和当前院校一致」回归护栏 ━━━━━━━━━━━━━━━━━━━━━
   * 用户实拍绿色 25:00，要求与当前院校品牌色一致。
   * 病根不是「颜色选错」，而是**挂件是全应用唯一不换肤的窗口**：
   *   它是独立 BrowserWindow + 独立文档，拿不到主界面的 applyBrandTheme；
   *   而 widget.tsx 只调 applyUiPrefs —— 那份只管 --widget-alpha/--glass-*，
   *   follow 模式下**完全不碰品牌变量**（uiPrefs.ts 顶部的正交性硬约束）。
   *   于是挂件恒定中性蓝 + 计时绿（--ok #2E9E6B），与主界面脱节。
   *
   * ★ 为什么这类 bug 静态 QA 也抓不到：颜色本身是纯 CSS，删掉注入后
   *   「数字变绿」在测试里完全合法（没有断言说它该是什么色）。
   *   只能把「注入链路必须存在」和「不得回退到 --ok」写成断言。
   * ============================================================= */
  it('★★挂件必须注入院校品牌色，且不得用 --ok 绿当焦点数字色（V4.10）', () => {
    // ① 注入链路：uniToday → applyBrandTheme，且用主进程算好的 ResolvedBrand
    expect(widgetTsx).toContain('uniToday')
    expect(widgetTsx).toContain('applyBrandTheme(t?.brand ?? DEFAULT_RESOLVED_BRAND)')
    // ② fixed 模式必须让位给色卡，否则与 applyUiPrefs 互相覆盖（正交性硬约束）
    expect(widgetTsx).toContain("if (prefs.colorMode !== 'fixed') {")
    // ③ 焦点数字与进度条用 var(--brand)，不得回退到语义绿 --ok
    const tmRule = cssRuleBody(widgetCss, '.wg-focus-mid.timing .tm')
    expect(tmRule, '.tm.timing 规则应存在').toContain('var(--brand)')
    expect(tmRule, '焦点数字不得再用 --ok 绿').not.toContain('var(--ok)')
    // 进度条与数字是同一信号的两处渲染，必须同色（留一处就是一个未来的分叉）
    const track = widgetCss.match(/\.wg-focus-track i\.run \{[^}]*\}/)?.[0] ?? ''
    expect(track, '进度条运行态应存在').toContain('var(--brand)')
    expect(track, '进度条不得再用 --ok 绿').not.toContain('var(--ok)')
  })

  it('★★ 挂件必须订阅 uni:updated，否则切院校后颜色要等 30s兜底刷新（V4.10）', () => {
    // widget:refresh 只在设置页改动时发；院校切换走 uni:updated
    // （主界面 App.tsx:274正是订阅它换肤）。挂件不订阅就会明显滞后。
    expect(widgetTsx).toContain('onUniUpdated')
    expect(widgetTsx).toMatch(/onUniUpdated\(\(\) => \{\s*void load\(\)\s*\}\)/)
  })

  /* =============================================================
   * ★★ V4.11 三项需求的回归护栏 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   * ① 暂停后数字又变成黑色：timing 类判据是裸 focusActive。
   *    这是「二值判据选错分叉点」在**同一处**的第二次复发（V4.8 已修过一次：
   *    倒计时渲染条件改成 focusActive||started，但 timing 类没跟着改）。
   *    本轮该错位已在三处出现：倒计时渲染(V4.8) / 日程区降级(V4.9) / timing 类(V4.11)。
   *② ⚙ 要求直达设置页的桌面挂件分区。
   * ③ 按钮区：空闲单按钮铺满、开始后两等宽按钮、次按钮院校色。
   * ============================================================= */
  it('★★ timing 类判据必须是 focusDegrade，不能是裸 focusActive（V4.11）', () => {
    // V4.8 修好了「倒计时渲染条件」，却漏了 timing 类 → 暂停态数字退回 var(--text)
    expect(widgetTsx).toMatch(/wg-focus-mid\$\{focusDegrade \? ' timing'/)
    expect(widgetTsx).not.toMatch(/wg-focus-mid\$\{focusActive \? ' timing'/)
  })

  /* ⚠️ 以下断言于 2026-10-06 由「进度条也必须用 focusDegrade」改为相反。
   *
   * 原断言把「进度条判据 === timing 类判据」当成不变量，是**把实现当成了规范**：
   * 那条实现（focusDegrade ? 'run' : 'pause'）里 `.pause` 分支在暂停时永不命中
   *（暂停 → started=true → focusDegrade=true → 走 .run），
   * 于是 widget.css 的 `.pause` 规则从未定义过 —— 不是漏写，是写了也不可达。
   * 后果与 CSS 上方原始注释（「暂停态保持中性灰」）直接冲突：
   * 暂停时进度条是满格品牌色，与运行态**完全同色同亮**，
   * 用户无法分辨「计时还在走」和「已停住」—— 而这是暂停态唯一需要传达的信息。
   *
   * 修正后的不变量是「两处问同一个问题时才用同一个变量」：
   *   timing 类问「这段专注是否进行到需要降级日程」 → focusDegrade（含暂停）✓
   *   进度条问「计时器此刻有没有在走」             → focusActive（不含暂停）✓
   * 不同的问题是不同判据，这里刻意不一致。
   */
  it('★★ 进度条判据必须是裸 focusActive，不能是 focusDegrade（暂停态须可辨）', () => {
    // 暂停 → focusActive=false → .pause 生效 → 灰色定格
    expect(widgetTsx).toMatch(/className=\{focusActive \? 'run' : 'pause'\}/)
    // 防止有人日后「为了与 timing 类保持一致」把进度条改回 focusDegrade ——
    // 那正是本条断言原本拦下的错误方向，但结论恰好相反。
    expect(widgetTsx).not.toMatch(/className=\{focusDegrade \? 'run' : 'pause'\}/)
    // .pause 必须真的有 CSS 规则，否则退回基础规则的 --line-4 仍是灰、
    // 但语义靠「碰巧同色」而非显式声明，下一次重构就会再次丢失
    expect(widgetCss).toMatch(/\.wg-focus-track i\.pause\s*\{[^}]*background/)
  })

  it('★★ 挂件 ⚙ 必须传 section=widget直达挂件分区（V4.11）', () => {
    expect(widgetTsx).toMatch(/widgetOpenSettings\('settings', 'widget'\)/)
    // ★ 底栏「主界面」是 target='main'，方向相反，**绝不能**也传 section
    expect(widgetTsx).toMatch(/widgetOpenSettings\('main'\)/)
    // 分区锚点必须存在，否则 scrollIntoView 静默失败
    const settingsTsx = read('src/components/SettingsView.tsx')
    expect(settingsTsx, '常规页桌面挂件分区应有 id="sec-widget"').toContain('id="sec-widget"')
    expect(settingsTsx, '必须有 scrollIntoView 定位').toContain('scrollIntoView')
    // ★ 滚动必须依赖 [tab, focusSection]：分区是条件渲染的，
    //   挂载同一 tick 内元素还不存在 → getElementById 返回 null → 静默失败。
    expect(settingsTsx).toMatch(/\}, \[tab, focusSection\]\)/)
    // App.tsx 必须把 section 透传给 SettingsView
    const appTsx = read('src/App.tsx')
    expect(appTsx).toContain('focusSection={settingsSection}')
    // 7-pane 重分类后：挂件直达 'widget' pane，其余落在 'general'；
    // 旧断言锁定的是三页签时代的 'gen'/'skin' 字面量，pane 改名后同步更新，
    // 但「section=widget → 直达挂件分区」这一行为契约完全不变。
    expect(appTsx).toMatch(/initialTab=\{settingsSection === 'widget' \? 'widget' : 'general'\}/)
  })

  /* =============================================================
   * ★★ V4.12 三项「行为缺失」回归护栏 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   * 用户实拍三条：① 托盘只能打开挂件、不能关；② 设置里关掉「启用桌面挂件」
   *   挂件仍在；③ 主界面切院校、挂件颜色不变。
   *
   * ★ 三条的共性：**偏好/事件写了，但没有代码让窗口真的动**。
   *   静态 QA 此前全绿，因为它们断言的都是「值被读到了」，
   *   而 bug 是「读到了却没人用」/「订阅了却没人发」。
   *   所以这三条只能把「窗口控制代码必须存在」写进断言。
   * ============================================================= */
  it('★★ 托盘必须同时有「打开」与「关闭」两个入口，且按窗口真实存在性切换（V4.12）', () => {
    const mainTs = read('electron/main.ts')
    expect(mainTs, '托盘应有「关闭桌面挂件」').toContain('关闭桌面挂件')
    expect(mainTs, '托盘应有「打开桌面挂件」').toContain('打开桌面挂件')
    // ★ 判据必须是「窗口此刻是否真的存在」，而不是只看 widgetEnabled ——
    //   只看偏好就会出现「偏好=开但窗口早没了 → 菜单写着『打开桌面挂件』」
    //   却点开一个新窗口，旧的那个还留在屏幕上。
    expect(mainTs, '菜单判据应基于 widgetWindow 是否活着').toMatch(
      /widgetAlive = !!widgetWindow && !widgetWindow\.isDestroyed\(\)/
    )
    // 关闭必须走 destroy（hide 只是不可见，窗口仍在、仍在跑）
    const closeIdx = mainTs.indexOf("label: '关闭桌面挂件'")
    const seg = mainTs.slice(closeIdx, closeIdx + 500)
    expect(seg, '关闭应 destroy 窗口').toContain('win.destroy()')
    expect(seg, '关闭前应先落盘位置').toContain('persistWidgetBounds(win)')
  })

  it('★★ 设置里关掉 widgetEnabled 必须真正销毁挂件窗口（V4.12）', () => {
    const ipcTs = read('electron/ipc.ts')
    // 判据必须是「合并后的结果」而非 partial.widgetEnabled ——
    //   后者在「不传该字段」时是 undefined，会误判成关闭。
    expect(ipcTs).toMatch(/if \(result\.widgetEnabled !== current\.widgetEnabled\)/)
    // 关闭 → close()；打开 → openFromSettings()。两条都要有，
    //   只实现关闭会让用户关掉后再也开不回来。
    const seg = ipcTs.slice(ipcTs.indexOf('ui:setPrefs'), ipcTs.indexOf('ui:setPrefs') + 1400)
    expect(seg, '关闭时应调 widgetOps.close()').toContain('widgetOps.close()')
    expect(seg, '打开时应调 widgetOps.openFromSettings()').toContain('widgetOps.openFromSettings()')
    // ★ close() 必须 destroy 而非 hide
    const mainTs = read('electron/main.ts')
    const closeIdx = mainTs.indexOf('close: () => {')
    const cseg = mainTs.slice(closeIdx, closeIdx + 320)
    expect(cseg, 'widgetOps.close 应 destroy').toContain('win.destroy()')
    expect(cseg, 'widgetOps.close 不应只有 hide').not.toMatch(/win\.hide\(\)/)
  })

  it('★★ uni:updated 必须发给挂件，且 uni:next 必须广播（V4.12）', () => {
    const ipcTs = read('electron/ipc.ts')
    // ① 广播要同时发给主窗口与挂件（挂件是独立 BrowserWindow，拿不到返回值）
    // ★ 切片必须卡在**下一个顶层函数**之前：早先按固定 +1000 字符切，
    //   会把紧跟其后的 ensureWidgetWindow 相关代码一起扫进来 → 假红。
    const fnStart = ipcTs.indexOf('function sendUniUpdated')
    const fnEnd = ipcTs.indexOf('\n  function ', fnStart + 10)
    const rawFn = ipcTs.slice(fnStart, fnEnd > fnStart ? fnEnd : fnStart + 1000)
    // ★★ 扫之前必须**剥注释**：本函数的注释里就写了 ensureWidgetWindow 这个词
    //   （正是在解释「为什么不用它」），不剥会自己骂自己。
    const fn = rawFn.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(fn, '应发给主窗口').toContain("send('uni:updated'")
    expect(fn, '也应发给挂件窗口').toMatch(/peekWidgetWindow\(\)/)
    expect(fn.match(/send\('uni:updated'/g)?.length, 'uni:updated 应发给两个窗口').toBe(2)
    // ★ 绝不能用 ensureWidgetWindow 发事件：它是「确保存在」，
    //   挂件没开时会凭空建一个隐藏窗口 —— 比原bug 更难解释。
    expect(fn, '发事件不得用 ensureWidgetWindow（会凭空建窗）').not.toContain('ensureWidgetWindow')
    // ② uni:next（「院校」按钮走的通道）必须广播：
    //    原注释「返回值已是最新值，不广播」只对主窗口成立，挂件拿不到返回值。
    const nextIdx = ipcTs.indexOf("handle('uni:next'")
    const nseg = ipcTs.slice(nextIdx, nextIdx + 1000)
    expect(nseg, 'uni:next 应广播 uni:updated').toContain('sendUniUpdated(')
  })

  it('★★ 只读访问挂件必须用 peekWidgetWindow，不能用 ensureWidgetWindow（V4.12）', () => {
    // ensureWidgetWindow(false) 的语义是「确保存在」= 凭空创建。
    // 「给挂件发消息 / 查状态」这类只读用途绝不能走它，
    // 否则用户关了挂件，切个院校就被悄悄建出来。
    const mainTs = read('electron/main.ts')
    const pk = mainTs.slice(
      mainTs.indexOf('function peekWidgetWindow'),
      mainTs.indexOf('function peekWidgetWindow') + 400
    )
    expect(pk, 'peekWidgetWindow 应在窗口不存在时返回 null').toMatch(
      /if \(!widgetWindow \|\| widgetWindow\.isDestroyed\(\)\) return null/
    )
    expect(pk, 'peekWidgetWindow 绝不能创建窗口').not.toContain('createWidgetWindow')
    // 必须被注入到 ipc 层，且类型与 ensureWidgetWindow 并列
    const ipcTs = read('electron/ipc.ts')
    expect(ipcTs).toContain('peekWidgetWindow: () => BrowserWindow | null')
  })

  it('★★ 关掉挂件开关后，刷新通知等通道不得把窗口重新懒建出来', () => {
    const ipcTs = read('electron/ipc.ts')
    const sliceHandler = (name: string): string => {
      const start = ipcTs.indexOf(`handle('${name}'`)
      expect(start, `ipc.ts 应有 ${name}`).toBeGreaterThan(-1)
      const next = ipcTs.indexOf('\n  handle(', start + 10)
      return ipcTs.slice(start, next > start ? next : start + 800)
    }
    for (const ch of ['widget:hide', 'widget:toggle', 'widget:notifyRefresh']) {
      const body = sliceHandler(ch).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      // ensureWidgetWindow(false) 会凭空建窗，createWidgetWindow 的 ready-to-show 随后自动显示：
      // 设置页关开关 = close(destroy) + saveUiPrefs 成功后的 notifyRefresh，
      // 之前后者又把挂件建了回来，用户关掉后约 1 秒挂件自己淡入。
      expect(body, `${ch} 不得用 ensureWidgetWindow(false) 凭空建窗`).not.toMatch(
        /ensureWidgetWindow\s*\(\s*false\s*\)/
      )
    }
    expect(sliceHandler('widget:notifyRefresh')).toContain('peekWidgetWindow()')
    expect(sliceHandler('widget:hide')).toContain('peekWidgetWindow()')
    expect(sliceHandler('widget:toggle')).toContain('peekWidgetWindow()')
    // widgetOps 中除显式 openFromSettings 外都是对既有窗口的操作，同样不得隐式建窗
    const mainTs = read('electron/main.ts')
    const opsStart = mainTs.indexOf('function createWidgetOps')
    const opsEnd = mainTs.indexOf('function buildTrayMenu', opsStart)
    const ops = mainTs.slice(opsStart, opsEnd > opsStart ? opsEnd : undefined)
    expect(ops.length, '应能切出 createWidgetOps 函数体').toBeGreaterThan(0)
    expect(ops, 'widgetOps 不得用 ensureWidgetWindow(false) 隐式建窗').not.toMatch(
      /ensureWidgetWindow\s*\(\s*false\s*\)/
    )
  })

  it('★★ WidgetOps.openSettings 的两份接口副本签名必须一致（V4.11）', () => {
    // electron/main.ts 与 electron/ipc.ts 各有一份 WidgetOps 接口声明。
    // 本轮只改了 main.ts 就跑 tsc，报「Expected 0-1 arguments, but got 2」。
    // 这类「接口副本漂移」tsc 能抓到（算真正的价值），但报错信息完全指不到
    // 「你漏改了另一份声明」，所以在这里显式断言两处同步。
    const mainTs = read('electron/main.ts')
    const ipcTs = read('electron/ipc.ts')
    const sig = "openSettings: (target?: 'settings' | 'main', section?: 'widget') => void"
    expect(mainTs, 'main.ts 的 WidgetOps 声明').toContain(sig)
    expect(ipcTs, 'ipc.ts 的 WidgetOps 副本').toContain(sig)
    // ★ handler 形参必须是 (raw) —— handle 包装器已剥掉 event，
    //   写成 (_e, raw) 会让 raw 恒 undefined（V4.6「主界面进设置页」的根因）
    expect(ipcTs, 'widget:openSettings handler 不得用原生 (_e, 签名').not.toMatch(
      /handle\('widget:openSettings', \(_e,/
    )
    expect(ipcTs).toMatch(/handle\('widget:openSettings', \(raw: unknown\)/)
  })

  it('★★ 专注按钮：空闲单按钮铺满、开始后两等宽、次按钮白底描边（V4.25 两级语言）', () => {
    // ① 空闲态（!focusDegrade）只渲染「开始专注」，不渲染重置
    expect(widgetTsx).toMatch(/\) : !focusDegrade \? \(/)
    // ② 运行/暂停态渲染两个按钮：primary + bordered
    expect(widgetTsx).toContain('className="wg-btn bordered"')
    expect(widgetTsx, '重置按钮文案').toContain('重置')
    // ③ CSS：.wg-btn.primary 不得再有 flex:2（那是旧的 2:1 不等宽）
    const primary = cssRuleBody(widgetCss, '.wg-btn.primary')
    expect(primary, '.wg-btn.primary 不应再有 flex: 2').not.toContain('flex: 2')
    // 两个按钮都靠 .wg-btn 的 flex:1 实现「大小相同」
    const base = cssRuleBody(widgetCss, '.wg-btn')
    expect(base, '.wg-btn 应有 flex: 1').toContain('flex: 1')
    // ⚠️ min-height 一个都不能删：挂件窗口窄 + .wg-bd overflow:hidden，
    //   按钮被裁掉就不可点（V4.2 / V4.3.3 都踩过）
    expect(base, '.wg-btn 的 min-height 是可点性底线').toContain('min-height')
    // ④ 次按钮 = 白底 + 1px --line 边 + muted 字（V4.25 两级按钮语言：
    //   主 = brand 渐变底白字 / 次 = 白底描边；原 V4.11 的 tint 底 + brand 边已按改进点⑧废弃）
    const bordered = cssRuleBody(widgetCss, '.wg-btn.bordered')
    expect(bordered, '次按钮应为白底（--card）').toContain('var(--card)')
    expect(bordered, '次按钮文字应为 muted').toContain('var(--muted)')
    expect(bordered, '次按钮描边应为 --line').toContain('border-color: var(--line)')
    // ⚠️ 次按钮不得改尺寸（改了就不再「大小相同」）
    expect(bordered).not.toContain('flex:')
    expect(bordered).not.toContain('min-height')
  })
})

/* =============================================================
 * QA-V4.3.3 常驻三行带来的高度预算（V4.2「展开后显示不全」的同一坑）
 * ---------------------------------------------------------------
 * 可视高 28 → 72（+44px），窗口实测 468 → 512，**超 WIDGET_MAX_H=490 共 22px**。
 * 不回收的话底部被 .wg-bd{overflow:hidden} 静默裁掉「重置/确定」按钮。
 * 回收明细（探针实测 512 → 466）：
 *   ① .wg-focus-btns margin-top 12 → 6省 6px
 *   ② .wg-ring 64 → 56（环是装饰）省 8px
 *   ③ .wg-label margin-bottom 2 → 0、line-height 14 → 12          省 4px
 * ★ 这些值必须写在**基础规则**里，不许用文件末尾的覆盖式补丁 ——
 *   补丁式写法会让人读CSS 时看到两处矛盾值，是 V4.3.2 留下的技术债。
 * ============================================================= */
describe('QA-V4.3.3 高度回收护栏（超 WIDGET_MAX_H 就会被裁底栏）', () => {
  const widgetCss = readCss('src/widget.css')
  const ruleBody = (sel: string): string => cssRuleBody(widgetCss, sel)

  it('★ 高度回收的下调都落在基础规则里（环已于 V4.5 移除，其 8px 回收转为 Permanently 省下）', () => {
    expect(ruleBody('.wg-focus-btns')).toMatch(/margin-top: 6px;/)
    const label = ruleBody('.wg-label')
    expect(label).toMatch(/line-height: 12px;/)
    expect(label).toMatch(/margin-bottom: 0;/)
  })

  it('★★ 进度环必须已从基础 CSS 中彻底移除（V4.5）', () => {
    // 【契约演进，2026-10-05】用户实拍「去掉」：空闲态的环只剩一圈弧、无任何文字，
    // 却占 56px 宽。原高度回收护栏曾断言「环 64 → 56」（8px 回收），
    // 现在环不存在了，那 8px 变成**永久省下**，故本条改为断言「环无规则体」。
    // CSS 里允许保留 .wg-ring 字样作注释（记述移除原因），但不能有规则。
    const rule = widgetCss.match(/^\.wg-ring[^{]*\{/m)
    expect(rule, 'CSS 不应再有 .wg-ring 规则').toBeFalsy()
  })

  it('★ .wg-label 必须钉死 line-height（normal 会让行盒在 14↔16px 间抖动）', () => {
    // 实测 bug：line-height:normal 时行盒高度随兄弟节点数量抖动，
    // 专注模块容器 120→122（+2px），把 .wg-focus 整体下推 2px → 数字 y 从 300 变 302。
    const label = ruleBody('.wg-label')
    expect(label).not.toMatch(/line-height: normal/)
  })

  it('★ 不允许文件末尾出现「覆盖式补丁」重复定义已下调的属性', () => {
    // 覆盖式补丁的害处：读 CSS 时看到两个矛盾值，改错地方不报错。
    // 探针实测正是这类重复定义导致「以为已经回收、实际仍超490」。
    const occurrences = (sel: string, prop: string): number =>
      (widgetCss.match(new RegExp(sel.replace(/[.[\]'"]/g, '\\$&') + ' \\{[^}]*' + prop, 'g')) || []).length
    expect(occurrences('.wg-label', 'line-height:'), '.wg-label 的 line-height 只应出现一处').toBe(1)
    expect(occurrences('.wg-focus-btns', 'margin-top:'), '.wg-focus-btns 的 margin-top 只应出现一处').toBe(1)
    // V4.5：环已移除，原「.wg-ring width 只出现一处」改为断言其 width 声明不存在
    expect(occurrences('.wg-ring', 'width:'), '.wg-ring 已移除，不应有 width 声明').toBe(0)
  })

  it('★ .wg-focus 顶对齐（flex-start），避免 72px 轮盘与 56px 环各自居中错位', () => {
    expect(ruleBody('.wg-focus')).toContain('align-items: flex-start')
  })

  it('★★ 恒高盒：.wg-focus 高度 = 轮盘可视高，且进度条不占流式高度（V4.5-C）', () => {
    // 【契约新增，2026-10-05 方案 C】计时态卡片高度必须与空闲态相等。
    // 背景：挂件窗口是内容自动贴合的（autoFit 求和子元素高度 → setContentSize），
    // 轮盘 84px 换成 .tm 单行 28px 会让整个窗口矮 45px。
    // 恒高盒把「高度」与「内容」解耦：写死 84px 后 autoFit 值两态相同。
    const focus = ruleBody('.wg-focus')
    expect(focus, '.wg-focus 必须写死高度，否则计时态窗口会塌').toMatch(/height: (\d+)px;/)
    // 本块没有 visH 常量，直接从 .wg-wheel 的 height 取同一事实的另一个字面量
    const wheelH = Number(widgetCss.match(/\.wg-wheel \{[^}]*height: (\d+)px;/)![1])
    expect(
      Number(focus.match(/height: (\d+)px;/)![1]),
      '恒高盒高度必须等于轮盘可视高，否则底衬/邻行裁切几何错位'
    ).toBe(wheelH)
    // 恒高盒要有定位上下文，进度条才能贴底而不是撑高盒子
    expect(focus).toContain('position: relative')
    // ★ 进度条必须绝对定位：留在流式里是 3px + 8px 边距 = 11px 额外高度，
    //   即使轮盘→数字被抵消，总高仍差 11px（方案稿标的第二层问题）
    const track = ruleBody('.wg-focus-track')
    expect(track, '进度条必须脱离流式').toContain('position: absolute')
    expect(track, '进度条必须贴底').toContain('bottom: 0')
    expect(track, '贴底后不能再有上边距').not.toContain('margin-top:')
  })

  it('★ .tm 放大到 40px 后仍必须居中 + 等宽数字（V4.5-C）', () => {
    // 字号从 28 提到 40 是层级设计（空闲=设置值 28 / 计时=剩余值 40），
    // 但「两态数字落在同一水平位置」这条老契约不能丢 —— 那是 V4.3.3 的根因修复。
    const tm = ruleBody('.wg-focus-mid .tm')
    expect(tm, '.tm 必须仍居中').toContain('text-align: center')
    expect(tm, '.tm 必须仍等宽数字').toContain('font-variant-numeric: tabular-nums')
    // 数字在恒高盒内垂直居中（父级负责），自身不再需要 28px 行高
    expect(ruleBody('.wg-focus-mid'), '内容层需撑满并居中').toContain('align-items: center')
  })

  it('★ .tm 不得再挂可点态几何样式（常驻轮盘已接管改时长入口）', () => {
    // 这些是V4.3.2 浮层时代的遗产：role 变体 + fit-content + 虚线下划线。
    // 常驻后 .tm 只在计时中出现，不接受点击，留着只会误导后来人以为能点。
    const base = ruleBody('.wg-focus-mid .tm')
    expect(base).not.toContain('width: fit-content')
    expect(base).not.toContain('text-decoration:')
    expect(widgetCss).not.toContain(".wg-focus-mid .tm[role='button']")
  })

  it('★ 渐隐只柔化上下边缘，绝不能盖到隔离带或数字本体', () => {
    // 【契约演进 ②，V4.4】阈值从 22%/78% → 8%/92% ━━━━━━━━━━━━━━━━━━━━━━━━━
    // 演进链（三代契约，都是真实约束，不是风格偏好）：
    //   ① 32%/68%  「透明区须盖住 22px 邻行露出区」—— 当时靠不透明段硬盖切口
    //   ② 22%/78%  「透明区须完整包住 40px 隔离带」—— 为保色带而牺牲遮挡力
    //   ③ 8%/92%   V4.4：可视高 72→84 装下三整行，**切口从源头消失**，
    //               渐隐回归本分——只柔化最外缘、制造纵深。
    // 关键：③ 之所以敢放宽到 8%，正是因为不再需要遮任何东西。
    // 若把可视高改回 72（切口重现），本阈值必须同步回到 22%/78% —— 两处耦合。
    const fade = ruleBody('.wg-wheel-fade')
    // CSS 渐变的写法是「**色值在前，百分比在后**」：`transparent 8%`，
    //   正则必须按这个顺序匹配。写反了（`8%, transparent`）会错位命中，
    //   把纯色停留段当成 transparent 区间端点 -> 断言读到 2 而不是 8。
    // 当前形态的 6 个色标：
    //   var(--card) 0% -> var(--card) 2%（顶部硬边，避免渐变起点 1px 接缝）
    //   -> transparent 8% -> transparent 92% -> var(--card) 98% -> var(--card) 100%
    const parts = [...fade.matchAll(/(var\(--card\)|transparent)\s+([\d.]+)%/g)]
      .map((m) => ({ tok: m[1]!, pct: Number(m[2]) }))
    expect(parts.length, '.wg-wheel-fade 应能解析出 6 个色标').toBe(6)
    const trans = parts.filter((p) => p.tok === 'transparent')
    expect(trans.length, '应有两个 transparent 区间端点').toBe(2)
    // 隔离带 40px 居中于 84px 可视区 -> 占 22-62px
    // （本 describe 只有 widgetCss，可视高从 .wg-wheel 的 height 取）
    const VIS_H = Number(ruleBody('.wg-wheel').match(/height:\s*(\d+)px/)?.[1])
    const BAND_TOP_PCT = (22 / VIS_H) * 100
    const BAND_BOT_PCT = (62 / VIS_H) * 100
    // 透明起点须 <= 隔离带上沿（否则隔离带上沿会被纯色段削掉一截）
    expect(trans[0]!.pct, '上渐隐起点须 <= 隔离带上沿').toBeLessThanOrEqual(BAND_TOP_PCT)
    // 透明终点须 >= 隔离带下沿（否则下沿被削）
    expect(trans[1]!.pct, '下渐隐终点须 >= 隔离带下沿').toBeGreaterThanOrEqual(BAND_BOT_PCT)
    // ★ 反向有效性：旧契约的 22%/78% 必须被本护栏拒掉。
    //   22% 的实心段会盖住 22px，正好吃掉邻行数字本体 → 三行可见退化成只看一行。
    //   上界取 12%：邻行墨迹实测占1–27px（0–27 = 行盒），实心段须远小于 1/7。
    expect(trans[0]!.pct, '上渐隐起点须 > 2%（太窄则看不到纵深）').toBeGreaterThan(2)
    expect(trans[0]!.pct, '实心段须<= 12%（不得吃掉邻行数字本体；22% 会退化）')
      .toBeLessThanOrEqual(12)
    // 旧值 22% 确实超限（护栏有效性证明，防止断言被改成恒真）
    expect(22).toBeGreaterThan(12)
    // 首尾必须是纯色（把上下边缘彻底糊掉）
    expect(parts[0]!.pct).toBe(0)
    expect(parts[parts.length - 1]!.pct).toBe(100)
    expect(parts[0]!.tok).toBe('var(--card)')
    expect(parts[parts.length - 1]!.tok).toBe('var(--card)')
    // 必须用 transparent 而非 rgba(255,255,255,0)：后者是白色半透明，深色主题下会糊白雾
    expect(fade).not.toContain('rgba(255,255,255,0)')
  })

  it('★★ 窗口高度余量：轮盘加高 12px 必须由底栏 padding 回收，不得超 WIDGET_MAX_H', () => {
    // 高度账（探针实测，WIDGET_MAX_H = 490）：
    //   V4.3.3 后 contentH = 490 = 上限，**零余量**
    //   V4.4 轮盘 72 → 84 = +12px，若不回收则 502 > 490
    //   →.wg-bd{overflow:hidden} 会静默裁掉底栏「快速添加/ 主界面」两个按钮
    //     （这正是 V4.2 踩过的「展开后显示不全」，绝不能重演）
    //回收来源：.wg-ft 上下 padding var(--sp-3)=12 → 6，净省 12px。
    const ft = cssRuleBody(widgetCss, '.wg-ft')
    expect(ft, '.wg-ft 应有 padding').toContain('padding:')
    // 纵向 padding 不得超过 6px（6+6=12，正好抵消轮盘增量）
    const pad = ft.match(/padding:\s*([\d.]+)px\s+/)
    expect(pad, '.wg-ft 应能解析出纵向 padding').toBeTruthy()
    expect(Number(pad![1]), '.wg-ft 纵向 padding 须<= 6px，否则轮盘加高会顶穿 490')
      .toBeLessThanOrEqual(6)
    // 反向有效性：旧值 12px（V4.3.3）确实超限
    expect(12).toBeGreaterThan(6)
  })

  it('★ 课程名必须封顶两行（长标题会把底栏顶出WIDGET_MAX_H）', () => {
    // 高度余量核算（探针实测 contentH=466，上限 490，余 24px）：
    //   .wg-next .t 是 16px/1.3 = 20.8px 一行；24 字课程名在 264px 可用宽下折 2 行
    //   → +20.8px（486，仍在限内）；折 3 行就超限 → .wg-bd{overflow:hidden}
    //   静默裁掉底栏「重置 / 主界面」—— 这正是 V4.2 踩过的「展开后显示不全」。
    //   ★ overflow:hidden 单独用**不能**封顶（块高仍按内容增长），
    //     必须配 -webkit-box + line-clamp 才能把行数变成确定高度。
    const t = ruleBody('.wg-next .t')
    expect(t).toContain('-webkit-line-clamp: 2')
    expect(t).toContain('display: -webkit-box')
    expect(t).toContain('-webkit-box-orient: vertical')
    expect(t).toContain('overflow: hidden')
    // 折行的另一半风险：不断行的长串会横向溢出
    expect(t).toContain('overflow-wrap: anywhere')
  })
})

/* =============================================================
 * QA-V4.3.3 草稿态落盘契约（滚轮/拖动不得直接写盘）
 * ---------------------------------------------------------------
 * 确认口径（用户选定）：滚轮/拖动只改草稿值，点 ✓ 或点空白处才落盘。
 * 这条是**交互语义**，但一旦被改坏（滚一下写一次盘），
 * 表现是「连滚十几格 → 十几次同步写 ui-prefs.json」，tsc 与纯函数测试都不会红。
 * ============================================================= */
describe('QA-V4.3.3 轮盘草稿态：picking 的语义是「有未落盘改动」', () => {
  const widgetTsx = read('src/widget.tsx')

  it('picking 初始为 false，且不再有 startPicking（没有「进入选择态」这一步）', () => {
    expect(widgetTsx).toContain('const [picking, setPicking] = useState(false)')
    expect(widgetTsx).not.toContain('startPicking')
  })

  it('★ 落盘只发生在 commitPicking 里，且落盘后用服务端返回值归一化', () => {
    // 用本地 pickingMinutes 回填会在服务端归一化（如 33 → 35）时与显示脱节
    expect(widgetTsx).toContain('const res = await uiSetPrefs({ widgetFocusMinutes: pickingMinutes })')
    expect(widgetTsx).toContain('setFocusMinutes(snapFocusMinutes(res.widgetFocusMinutes))')
  })

  it('★ FocusWheel 必须接上 onCommit（点空白处的确认路径）', () => {
    expect(widgetTsx).toContain('onCommit')
    // 全局 mousedown 判据：点在轮盘内部不能算「点空白」。
    // 实现里先把 ref 存进局部 el 再 contains，断言按实现写法匹配。
    expect(widgetTsx).toContain('el.contains(e.target)')
    expect(widgetTsx).toContain('commitRef.current?.()')
  })

  it('★ 轮盘与倒计时互斥渲染（常驻轮盘 vs 计时中数字）', () => {
    // 【契约演进，2026-10-05 V4.8】原断言：`focusActive ? (<div className="tm">`
    // 它锁的**意图**是「两态互斥、同一时刻只存在一个」，这一点至今成立；
    // 但它把**意图之外的实现细节**（判据必须是裸 focusActive）也一并冻进去了，
    // 而那个实现细节恰恰是「点暂停却是结束」的病根：
    // 暂停把 focusActive 打成 false → 互斥渲染立刻回退到轮盘 → 轮盘显示满档「25」
    // → 用户看到「满格 + 按钮变重置」，视觉上就是被结束了（真机 CDP 实测）。
    // 正确判据是「运行中 **OR 已开始**」（focusActive || started）：
    // 暂停属于「已开始但没运行」这一档，必须继续显示冻住的剩余时间。
    // 互斥本身仍由三元式保证（: 与 FocusWheel 分支），这里只把判据改成V4.8 形态。
    expect(widgetTsx).toMatch(/focusActive \|\| started \? \(\s*<div className="tm">/)
    expect(widgetTsx).toMatch(/\) : \(\s*<FocusWheel/)
  })

  it('★★ 「确定」入口 = 主按钮 + 点空白处落盘（V4.5 环移除后的确认路径）', () => {
    // 【契约演进，2026-10-05】环曾兼任 ✓ 确认按钮；环被用户要求去掉后，
    // 确认入口必须仍然存在且**有且只有两条**，否则草稿时长无法落盘：
    //   ① 主按钮在 picking 时渲染为「确定时长」并调 commitPicking
    //   ② 点轮盘外部空白处落盘（FocusWheel 内部 window mousedown，见 widget.tsx）
    // 标签也必须同步：写成「点✓保存」会指向已被删掉的 ✓（V4.3.3 曾长期如此）。
    expect(widgetTsx, 'picking 时主按钮应为「确定时长」').toContain('确定时长')
    expect(widgetTsx, '主按钮必须调 commitPicking').toMatch(
      /picking \? \(\s*<button[\s\S]*?onClick=\{\(\) => void commitPicking\(\)\}/
    )
    // ★ 断言前先剥注释：本文件大量注释里引用旧文案（如「不再指向点✓保存」），
    //   直接对整份源码 toContain 会误伤注释，必须只查运行期字面量。
    const runtime = widgetTsx.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(runtime, '标签不得再指向已删除的 ✓').not.toContain('点✓保存')
    expect(runtime, '标签应写明走主按钮确认').toContain('点确定保存')
    // 点空白处落盘这条路径不能被顺手删掉
    expect(widgetTsx).toContain('onCommit')
    expect(widgetTsx).toContain("window.addEventListener('mousedown', onDown)")
  })

  it('★ 计时进度条仅在已开始时渲染（空闲态不占高度）', () => {
    // 环移除后进度职能移交到这条 3px 细条：started 为假时整个 div 都不进 DOM。
    // （本块没有 widgetCss，故只断言 TSX 侧的渲染条件；CSS 侧由 V4.5 那条覆盖）
    expect(widgetTsx).toMatch(/\{started \? \(\s*<div className="wg-focus-track"/)
    expect(widgetTsx).toContain('aria-hidden="true"')
  })
})

describe('QA-V4.3 挂件专注模块 · 旧整屏轮盘已彻底移除', () => {
  const widgetTsx = read('src/widget.tsx')
  const widgetCss = readCss('src/widget.css')

  it('TSX 不再引用整屏版遗留物（wheelOpen / confirmWheel / cancelWheel / openWheel）', () => {
    for (const dead of ['wheelOpen', 'wheelDraft', 'confirmWheel', 'cancelWheel', 'openWheel']) {
      expect(widgetTsx, `widget.tsx 不应再出现 ${dead}`).not.toContain(dead)
    }
  })

  it('TSX 不再 import 只被整屏版用到的 focusMinutesToClock', () => {
    // widgetData.ts 的导出与本文件下方的纯函数测试**保留** —— 只禁渲染层引用
    const importBlock = widgetTsx.slice(0, widgetTsx.indexOf("from './lib/widgetData'"))
    expect(importBlock).not.toContain('focusMinutesToClock')
  })

  it('CSS 不再有只服务整屏版的 6 条规则', () => {
    for (const dead of [
      '.wg-picker-hd',
      '.wg-wheel-wrap',
      '.wg-wheel-unit',
      '.wg-picker-big',
      '.wg-picker-ft',
      '.wg-len'
    ]) {
      expect(widgetCss, `widget.css 不应再有 ${dead}`).not.toContain(dead)
    }
  })

  it('TSX 不再渲染已删的 .st 小字行（用户反馈：去掉下方的时间）', () => {
    expect(widgetTsx).not.toContain('wg-focus-mid .st')
    expect(widgetCss).not.toContain('.wg-focus-mid .st')
  })

  it('★ .wg-label 规则必须保留 —— 专注模块标题仍在用它（删节点≠删规则）', () => {
    // 上一轮真bug：以为「下一节」是唯一用户，删了规则，结果专注模块标题退回 14px
    expect(widgetCss).toContain('.wg-label {')
    expect(widgetTsx).toContain('className="wg-label"')
  })
})
