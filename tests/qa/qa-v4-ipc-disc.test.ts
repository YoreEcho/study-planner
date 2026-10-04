/**
 * QA · V4 多专业 IPC 契约（三方一致性静态校验）
 *
 * 1. `electron/preload.ts` 的 INVOKE_CHANNELS(25) / EVENT_CHANNELS(3) 是**冻结契约**，
 *    若实测不是这两个数，说明有人破坏了契约 —— 这里如实断言，绝不改数迁就。
 * 2. V3_INVOKE_CHANNELS 是无冻结的可追加清单，现为 47 项：
 *    disc:* 3 + uni:addUniversity 1 + cropper:* 3（V3.4 院校库联动与一键打开裁切工具）
 *    + uni:setRotation / uni:removeUniversity 2（V4.1 院校库管理，见 preload.ts 同款注释）
 *    + widget:* 10（V4.1 桌面挂件：阶段 1 的 show/hide/toggle + 阶段 2~4 的
 *      saveBounds / setCollapsed / setInputMode / openSettings / resetPos / notifyRefresh / autoFit）。
 *    + uni:listAllNames1（V4.3「所在学校」下拉要覆盖四专业全部院校，
 *      而 uni:list 硬编码当前专业 → 单独开只读通道）。
 *    + V3_EVENT_CHANNELS 5 项（阶段 3 的 widget:refresh + 阶段 4 的 app:openSettings
 *      + V4.3 的 app:openHome）。
 * 3. 硬约束 C2：disc:* 三个通道**必须**在 V3_INVOKE_CHANNELS 里，**不能**进冻结的 INVOKE_CHANNELS。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const qaRoot = path.dirname(fileURLToPath(import.meta.url))
const read = (rel: string): string => fs.readFileSync(path.resolve(qaRoot, rel), 'utf-8')
const preloadSrc = read('../../electron/preload.ts')
const rendererSrc = read('../../src/ipc.ts')
const mainSrc = read('../../electron/ipc.ts')
/** electron/main.ts 源（注意：上面的 mainSrc 命名有历史包袱，指的是 ipc.ts） */
const mainProcessSrc = read('../../electron/main.ts')
const typesSrc = read('../../src/types.ts')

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
  it('V3_INVOKE_CHANNELS 现为 47 项（30 + uni:addUniversity + cropper:* 3 + 院校管理 uni:* 2 + 桌面挂件 widget:* 10 + uni:listAllNames 1）', () => {
    expect(extractPreloadList('V3_INVOKE_CHANNELS')).toHaveLength(47)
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

  it('V3_EVENT_CHANNELS 现为 5 项（uni:updated / win:maximizedChanged / widget:refresh / app:openSettings / app:openHome）', () => {
    const list = extractPreloadList('V3_EVENT_CHANNELS')
    expect(list).toHaveLength(5)
    for (const ch of [
      'uni:updated',
      'win:maximizedChanged',
      'widget:refresh',
      'app:openSettings',
      'app:openHome'
    ]) {
      expect(list).toContain(ch)
    }
    // 阶段 3/4 的两个新事件不得污染冻结的 3 项 EVENT_CHANNELS
    for (const ch of ['widget:refresh', 'app:openSettings', 'app:openHome']) {
      expect(extractPreloadList('EVENT_CHANNELS')).not.toContain(ch)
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
  const widgetTsx = read('../../src/widget.tsx')
  const widgetCss = readCss('../../src/widget.css')

  const rowH = Number(widgetTsx.match(/const WHEEL_ROW_H = (\d+)/)?.[1])
  /** 常驻三行：可视高是字面量 72（完整 2 行 + 上下各露 22px），band 停在正中那行 */
  const visH = Number(widgetTsx.match(/const WHEEL_VIS_H = (\d+)/)?.[1])
  const visTop = (visH - rowH) / 2

  it('TSX 的 WHEEL_VIS_H / WHEEL_VIS_TOP 语义正确，且与 CSS 完全对齐', () => {
    expect(Number.isFinite(rowH)).toBe(true)
    // ★ 可视高是字面量 72，不是 WHEEL_ROW_H * 3（那是 84，会让数字比底衬低 6px）。
    //   72px = 完整 2 行 + 上下各露 22px；3 个整行应该是 84，两者不是一回事。
    expect(widgetTsx).toContain('const WHEEL_VIS_H = 72')
    expect(widgetTsx).not.toContain('const WHEEL_VIS_H = WHEEL_ROW_H * 3')
    expect(visH).toBe(72)
    // 可视高不是行高整数倍 → 上下露出的部分必然是「一部分」，正是渐隐要压的那两条邻行
    expect(visH % rowH).not.toBe(0)
    expect(widgetTsx).toContain('const WHEEL_VIS_TOP = (WHEEL_VIS_H - WHEEL_ROW_H) / 2')
    expect(visTop).toBe(22)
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

  it('★ CSS .wg-wheel-band top = TSX 的 WHEEL_VIS_TOP / height = 行高', () => {
    // 探针实测：bandTop 300 − wheelTop 278 = 22。band 停在 22 而不是 0 ——
    // top:0 会让底衬压在被裁掉的上半行，数字浮在底衬之外。
    // ★ 必须用 cssRuleBody 抓单条规则：`[^}]*` 会在多规则文件里跳到后面的规则去。
    const body = cssRuleBody(widgetCss, '.wg-wheel-band')
    const top = body.match(/top: (\d+)(?:px)?;/)
    const h = body.match(/height: (\d+)px/)
    expect(top, '.wg-wheel-band 应有 top').toBeTruthy()
    expect(h, '.wg-wheel-band 应有 height').toBeTruthy()
    expect(Number(top![1])).toBe(visTop)
    expect(Number(h![1])).toBe(rowH)
  })

  it('CSS .wg-wheel-row 行高/line-height 与 TSX 一致（否则 band 与文字不同高）', () => {
    const m = widgetCss.match(/\.wg-wheel-row \{[\s\S]*?height: (\d+)px;[\s\S]*?line-height: (\d+)px/)
    expect(m, '.wg-wheel-row 应有 height/line-height').toBeTruthy()
    expect(Number(m![1])).toBe(rowH)
    expect(Number(m![2])).toBe(rowH)
  })

  it('★ 轮盘字号 = --fs-2xl（与倒计时 .tm 同号）', () => {
    const m = widgetCss.match(/\.wg-wheel-row \{[\s\S]*?font-size: ([^;]+);/)
    expect(m, '.wg-wheel-row 应有 font-size').toBeTruthy()
    expect(m![1]!.trim()).toBe('var(--fs-2xl)')
    const tm = widgetCss.match(/\.wg-focus-mid \.tm \{[^}]*?font-size: ([^;]+);/)
    expect(tm![1]!.trim()).toBe('var(--fs-2xl)')
  })

  it('★ .wg-wheel-row 必须 text-align:left（center 会让墨迹起点随字数跳）', () => {
    // 这是「数字位置还是改变了」的真凶，必须钉死。
    // 探针实测：center 时「5」ink x=189.61、「120」ink x=172.84 —— 每滚一格左右跳。
    const row = widgetCss.match(/\.wg-wheel-row \{([\s\S]*?)\}/)![1]!.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(row).toContain('text-align: left')
    expect(row).not.toContain('text-align: center')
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
  const widgetCss = readCss('../../src/widget.css')
  const ruleBody = (sel: string): string => cssRuleBody(widgetCss, sel)

  it('★ 高度回收的三处下调都落在基础规则里', () => {
    expect(ruleBody('.wg-focus-btns')).toMatch(/margin-top: 6px;/)
    const ring = ruleBody('.wg-ring')
    expect(ring).toMatch(/width: 56px;/)
    expect(ring).toMatch(/height: 56px;/)
    const label = ruleBody('.wg-label')
    expect(label).toMatch(/line-height: 12px;/)
    expect(label).toMatch(/margin-bottom: 0;/)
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
    expect(occurrences('.wg-ring', 'width:'), '.wg-ring 的 width 只应出现一处').toBe(1)
    expect(occurrences('.wg-focus-btns', 'margin-top:'), '.wg-focus-btns 的 margin-top 只应出现一处').toBe(1)
  })

  it('★ .wg-focus 顶对齐（flex-start），避免 72px 轮盘与 56px 环各自居中错位', () => {
    expect(ruleBody('.wg-focus')).toContain('align-items: flex-start')
  })

  it('★ .tm 与 .wg-wheel-row 行高必须都是 28px（互斥渲染，同盒不同高会 y 错位）', () => {
    expect(ruleBody('.wg-focus-mid .tm')).toMatch(/line-height: 28px;/)
    expect(ruleBody('.wg-wheel-row')).toMatch(/line-height: 28px;/)
  })

  it('★ .tm 不得再挂可点态几何样式（常驻轮盘已接管改时长入口）', () => {
    // 这些是V4.3.2 浮层时代的遗产：role 变体 + fit-content + 虚线下划线。
    // 常驻后 .tm 只在计时中出现，不接受点击，留着只会误导后来人以为能点。
    const base = ruleBody('.wg-focus-mid .tm')
    expect(base).not.toContain('width: fit-content')
    expect(base).not.toContain('text-decoration:')
    expect(widgetCss).not.toContain(".wg-focus-mid .tm[role='button']")
  })

  it('★ 渐隐必须完全盖住上下邻行（否则上邻行数字压在底衬上沿）', () => {
    // 邻行占 22 / 72 = 30.6%，渐隐的透明起点必须 ≥ 32% 才盖得住。
    // 之前写 26%（= 18.7px）→ 邻行还露 3.3px；而 28px 字号在 28px 行盒里
    // 墨迹向上溢出约 4px（探针实测 inkVsBox = -0.33，墨迹盒比行盒高 8.67px）
    // → 上一行数字压着底衬上沿，看着像底衬盖偏了（实际 boxDelta = 0，几何没问题）。
    // 这类「观感说位置不对、几何数据全对」的现象，先怀疑渐隐/遮罩，别急着改定位。
    const fade = ruleBody('.wg-wheel-fade')
    // CSS 渐变的写法是「**色值 在前，百分比在后**」：`transparent 32%`，
    //   正则必须按这个顺序匹配。写反了（`32%, transparent`）会错位命中，
    //   把纯色停留段当成 transparent 区间端点 → 断言读到 8 而不是 32。
    // 当前形态的 6 个色标：
    //   var(--card) 0% → var(--card) 8%（顶部硬边，避免渐变起点 1px 接缝）
    //   → transparent 32% → transparent 68% → var(--card) 92% → var(--card) 100%
    const parts = [...fade.matchAll(/(var\(--card\)|transparent)\s+([\d.]+)%/g)]
      .map((m) => ({ tok: m[1]!, pct: Number(m[2]) }))
    expect(parts.length, '.wg-wheel-fade 应能解析出 6 个色标').toBe(6)
    const trans = parts.filter((p) => p.tok === 'transparent')
    expect(trans.length, '应有两个 transparent 区间端点').toBe(2)
    // 上渐隐起点须 ≥32%（盖住 22/72 = 30.6% 的邻行）
    expect(trans[0]!.pct, '上渐隐起点须 ≥32% 才能盖住 22px 邻行').toBeGreaterThanOrEqual(32)
    // 下渐隐终点须 ≤68%
    expect(trans[1]!.pct, '下渐隐终点须 ≤68%').toBeLessThanOrEqual(68)
    // 首尾必须是纯色（把上下裁切边彻底糊掉）
    expect(parts[0]!.pct).toBe(0)
    expect(parts[parts.length - 1]!.pct).toBe(100)
    expect(parts[0]!.tok).toBe('var(--card)')
    expect(parts[parts.length - 1]!.tok).toBe('var(--card)')
    // 必须用 transparent 而非 rgba(255,255,255,0)：后者是白色半透明，深色主题下会糊白雾
    expect(fade).not.toContain('rgba(255,255,255,0)')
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
  const widgetTsx = read('../../src/widget.tsx')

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
    expect(widgetTsx).toMatch(/focusActive \? \(\s*<div className="tm">/)
    expect(widgetTsx).toMatch(/\) : \(\s*<FocusWheel/)
  })

  it('★ 进度环兼任 ✓ 确认按钮，条件是有未落盘改动', () => {
    expect(widgetTsx).toContain("className={`wg-ring${picking ? ' picking' : ''}`}")
    expect(widgetTsx).toContain('onClick={picking ? () => void commitPicking() : undefined}')
  })
})

describe('QA-V4.3 挂件专注模块 · 旧整屏轮盘已彻底移除', () => {
  const widgetTsx = read('../../src/widget.tsx')
  const widgetCss = readCss('../../src/widget.css')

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
