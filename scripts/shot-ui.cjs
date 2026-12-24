/**
 * UI 审阅取证：离屏渲染各界面并截图 + 量取关键盒模型
 * ---------------------------------------------------------------
 * 为什么必须真截图：CSS 的视觉问题（错位、裁切、溢出、视觉权重失衡）
 * 靠读源码只能推测，getBoundingClientRect 才能坐实。
 *
 * 用法（**必须带 env -u**，原因见下方RUN_AS_NODE 自检）：
 *   env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron.cmd scripts/shot-ui.cjs
 *   # Git Bash 直接跑也可以：unset ELECTRON_RUN_AS_NODE; npx electron scripts/shot-ui.cjs
 *若报 `Cannot read properties of undefined (reading 'disableHardwareAcceleration')`，
 *   就是 ELECTRON_RUN_AS_NODE=1 泄漏进了环境：electron 被当成纯 Node 跑，
 *   require('electron') 返回的是二进制路径字符串，app/BrowserWindow 全是 undefined。
 *   脚本会在下方自检并给出可读提示。
 *
 * ★★ 本脚本的固有局限（务必知道，否则会得出错误结论）━━━━━━━━━━━━━━━━━━
 *  本脚本是**手写 HTML 骨架 + 读编译后的 CSS 文件**，**不执行 React**。
 *  由此产生两个必须人工同步的义务：
 *  ① 骨架的类名/层级必须逐字对齐真实组件 —— 写错不报错，只是量到**虚构布局**。
 *     真实教训：骨架曾用 .hero-card（项目里根本不存在），探针因此量到heroH=63px，
 *     连带让「最小窗口无溢出」的结论完全失真，真机复测才发现溢出 97px。
 *     tests/qa/qa-shot-ui-fidelity.test.ts 已把这条变成 CI 断言。
 *  ② App.tsx 里用 sx 写的**内联样式不会生效** —— CSS 文件里没有它们。
 *     任何改 sx 的布局修复，都必须手工同步到下方骨架的内联 style 里。
 *  换句话说：改 App.tsx 布局 → 改本脚本 → 再跑，缺一步就得到过期结论。
 *  （彻底解法是改用真RSC 挂载，但那是另一个量级的工程。）
 *
 * ★ 另一个必须知道的坑：Electron 单实例锁按 userData 划分，
 *   拿不到锁时**静默退出**（退出码 0、无任何输出）。
 *   已有 _booted.txt 哨兵用于区分「脚本没跑起来」与「跑到一半失败」。
 */
const fs = require('node:fs')
const path = require('node:path')

/*★★ ELECTRON_RUN_AS_NODE 自检（必须在 require('electron') 之前）━━━━━━
 * 该环境变量为 '1' 时，electron.exe 退化成纯 Node 解释器：
 * `require('electron')` 返回的是**二进制路径字符串**，
 * 解构出的 app / BrowserWindow 全是 undefined。
 * 症状是首行app 调用就抛
 *   TypeError: Cannot read properties of undefined (reading 'disableHardwareAcceleration')
 * 而这条报错完全看不出「环境变量」这一根因，容易被误判为 electron 损坏
 * （本轮已踩过一次，当时还以为是二进制问题）。
 * 放进 CI 或新 shell 时尤其容易复发，所以这里主动拦一次并给可读提示。
 */
if (process.env.ELECTRON_RUN_AS_NODE === '1') {
  const msg =
    '[shot-ui] ELECTRON_RUN_AS_NODE=1 —— electron 被当成纯 Node 运行，' +
    'require("electron") 拿不到 app / BrowserWindow。\n' +
    '请改用：env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron.cmd scripts/shot-ui.cjs\n' +
    '（Git Bash：unset ELECTRON_RUN_AS_NODE; npx electron scripts/shot-ui.cjs）\n'
  try {
    const outDir = path.join(__dirname, '..', 'docs', 'ui-audit')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, '_ENV_ERROR.txt'), msg, 'utf8')
  } catch {
    /* 目录都建不出来时只能退回 stderr */
  }
  process.stderr.write(msg)
  process.exit(4)
}

const { app, BrowserWindow } = require('electron')

/* ★★★ 最早期诊断：证明脚本「至少跑起来了」 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 * 2026-10-06 实测踩到的坑：Electron 单实例锁失败时是**静默退出**的 ——
 * 退出码 0、无 stdout，连下面的 fs.mkdirSync 都不执行，
 * 于是「输出目录根本没生成」成了唯一线索，需要靠猜来判断是锁竞争还是脚本崩了。
 * 这里在 require 之后立刻落一个哨兵文件：
 *   有_booted.txt → 脚本启动了，问题在后面的某个环节（看_report.txt 里的最后一行）
 *   无_booted.txt → 进程在执行任何语句前就被单实例机制掐掉了，重试即可
 * 这条区分很关键：前者要查代码，后者只需等前一个进程退出。
 */
const BOOT = path.join(__dirname, '..', 'docs', 'ui-audit', '_booted.txt')
try {
  fs.mkdirSync(path.dirname(BOOT), { recursive: true })
  fs.writeFileSync(
    BOOT,
    `booted pid=${process.pid} at=${new Date().toISOString()}\n`,
    'utf8'
  )
} catch {
  //目录建不出来时无处可写，只能放弃哨兵（后续步骤会自行报错）
}

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, 'docs', 'ui-audit')
const DIST = path.join(ROOT, 'dist', 'assets')
/** 临时页面目录（截图页写文件后 loadFile；不用 data URL 的原因见 loadPage 注释） */
const TMP = path.join(OUT, '_pages')
/** Electron 是 GUI 子系统进程，stdout 接不到管道 —— 结果一律写文件再读 */
const LOG = path.join(OUT, '_report.txt')
const lines = []
// ★ 落盘：先删后写，不用 rename。
//   曾推荐“写临时文件再 rename”做原子落盘 —— 那是 **POSIX 语义**。
//   实测（Windows）：rename 到**已存在**的目标会直接抛 FileExistsError（WinError 183）。
//   而本脚本的第二次 say() 必然遇到已存在的目标 → 每次拍完图后就抛异常。
//   表现：11 张图全部正常产出，报告却只有第一行 —— 极易误判为“脚本没跑完”。
//   现在的做法：删掉旧文件再写。这不是原子落盘，但不会因为目标存在而失败。
const say = (s) => {
  lines.push(s)
  try { fs.rmSync(LOG, { force: true }) } catch { /* 不存在则忽略 */ }
  fs.writeFileSync(LOG, lines.join(String.fromCharCode(10)), 'utf8')
}

/* ★ 全局崩溃捕获：Electron 是 GUI 子系统进程，**异常不会打到 stdout/stderr**。
 * 未捕获异常的表现是「图都出了、报告一个字没有」，完全看不出崩在哪一步 ——
 * 本轮已因此反复排查多次。现在把崩溃落盘成 _CRASH.txt，并记录已完成的行数。
 * ⚠️ 这段曾用 Python 补丁插入而当时 assert 失败被静默跳过，
 *    害我一度以为已经加上了——补丁脚本的失败必须显式检查，不能只看执行完没报错。 */
const CRASH = path.join(OUT, '_CRASH.txt')
process.on('uncaughtException', (e) => {
  try {
    fs.writeFileSync(
      CRASH,
      'uncaughtException: ' + ((e && e.message) || '(no message)') + '\n' +
      String((e && e.stack) || '(no stack)') + '\n' +
      '已完成行数=' + lines.length + '\n' +
      '最后一行=' + (lines[lines.length - 1] || '(none)') + '\n',
      'utf8'
    )
  } catch { /* 落盘失败则无处可报，只能放弃 */ }
})
process.on('unhandledRejection', (r) => {
  try {
    fs.writeFileSync(CRASH, 'unhandledRejection: ' + String(r) + '\n', 'utf8')
  } catch { /* 同上 */ }
})

app.disableHardwareAcceleration()
// ★ 目录必须在 setPath(electron) 之前就存在。
//   外部如果先整个删掉 docs/ui-audit 再启动，Electron 启动早期就会去读 userData
//   （下面 setPath 指向的 OUT/_ud），目录不存在时直接静默退出：
//   无退出码、无 stdout、连最顶层的哨兵都不写 —— 表现与二进制损坏无法区分。
//   本轮因此连续两次为零，将“先删目录再跑”当成常规步骤会不断触发。
fs.mkdirSync(OUT, { recursive: true })

/* ★ 2026-10-06：GPU 进程在本机会反复崩溃（gpu_process_host.cc 报
 * 「GPU process exited unexpectedly: exit_code=-1073741819」），
 * offscreen 渲染拿不到稳定帧。强制走软件光栅（SwiftShader）——
 * 比单纯的 disableHardwareAcceleration 更彻底：后者只是不建 GPU 进程，
 * offscreen 仍可能去尝试硬件合成路径。 */
app.commandLine.appendSwitch('use-gl', 'swiftshader')
app.commandLine.appendSwitch('use-angle', 'swiftshader')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-compositing')
app.commandLine.appendSwitch('in-process-gpu')
app.commandLine.appendSwitch('no-sandbox')

/* ★★★ 必须隔离 userData，否则本脚本**根本不会执行** ━━━━━━━━━━━━━━━━━━━━━
 * 2026-10-06 定位到的根因（此前误判为「electron.exe 损坏 / GUI 子系统 stdout 失效」）：
 *   Electron 的**单实例锁按 userData 目录划分**。本机已有用户的应用实例在跑，
 *   本脚本若沿用默认 userData（%APPDATA%/study-planner），
 *   第二个实例会走「锁失败 → 把 argv 转交首实例 → 静默退出」路径。
 *   该路径的外部表现极具误导性：退出码 0、无 stdout、无 stderr、
 *   连最顶层的 fs.mkdirSync 都不执行 —— 看起来完全像二进制本身坏了。
 *   （探针 scripts/_probe-electron.cjs 用唯一 userData 后，
 *     whenReady / capturePage / executeJavaScript 全部正常，
 *     capturePage 实测能截出 5702 字节 PNG。）
 * ⚠️ 这段 setPath 必须在任何 app.whenReady 之前同步执行。
 *
 * ★★ 补一条实测踩到的坑（2026-10-06）：
 *   隔离目录**必须是每次运行唯一**的，不能写死 '_probe-userdata'。
 *   写死时，**自己**连跑两次脚本也会撞锁 —— 上一个进程尚未完全退出、
 *   锁尚未释放，第二个进程就在第一个进程的位置静默退出，
 *   表现是「命令跑完但报告文件根本没生成」，比原始问题更难判断
 *   （因为它只在连续执行时出现，容易被误认为偶发）。
 *   加 pid + 时间戳后每次都是独立目录，脚本可安全重复执行。
 */
const RUN_TAG = `${process.pid}-${Date.now()}`
// ★ 先建目录再 setPath：setPath 只记录路径，不会自动创建。
//   目录不存在时 userData 落到一个无法创建的位置，
//   Electron 启动早期去读它时会直接静默退出（无退出码、无任何输出）。
fs.mkdirSync(path.join(OUT, '_ud', RUN_TAG), { recursive: true })
app.setPath('userData', path.join(OUT, '_ud', RUN_TAG))
if (!app.requestSingleInstanceLock()) {
  // 拿不到锁时：先建目录再写文件，否则写失败又会变成「什么都没发生」
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(
    path.join(OUT, '_LOCK_LOST.txt'),
    `单实例锁被占用（userData=${RUN_TAG}）。\n` +
      '若上一个截图进程仍在运行，请等它退出后重试。\n',
    'utf8'
  )
  app.exit(3)
}

function collectAssets (prefix) {
  return fs.readdirSync(DIST).filter((f) => f.startsWith(prefix) && /\.(css|js)$/.test(f))
}

/**
 * 读取全部 CSS（设计令牌是共享的，主界面与挂件都在这三份里）
 *
 * ★★ 2026-10-06 修：原先用 `files.map().join('\n')` 无差别拼接，结果踩两个坑：
 *  ① dist/assets 里同时残留**新旧两套**产物（v3-Ch_7gD-v.css 与 v3-CkvFFTpC.css，
 *     index-*.css 也各有两份）—— Vite 改内容就换hash，旧的不删。
 *     全量拼接会让「旧版规则 + 新版规则」同时存在，同名类按拼接顺序静默覆盖，
 *     截出来的图反映的是**某次随机的覆盖结果**，根本不可信。
 *  ② 拼接顺序 = fs.readdirSync 的返回顺序，Windows 上不保证稳定。
 *     「后写的赢」这个前提一旦不成立，截图结论就跟着漂。
 * 修法：每个逻辑前缀（index / v3 / widget / glass / tokens）**只取 hash 最新的一份**，
 * 且各前缀按固定顺序拼接，消除顺序依赖。
 */
const CSS_ORDER = ['index', 'tokens', 'glass', 'v3', 'widget']

/** CSS 只拼一次：每次截图重跑既浪费 IO，又把日志刷成 11 行重复内容 */
let cssCache = null
function readAllCss () {
  if (cssCache !== null) return cssCache
  const all = collectAssets('').filter((f) => f.endsWith('.css'))
  const picked = []
  const dropped = []
  for (const prefix of CSS_ORDER) {
    const hits = all.filter((f) => f.startsWith(prefix + '-'))
    if (hits.length === 0) continue
    if (hits.length > 1) {
      // 同一前缀多份 = 有陈旧产物，按 mtime 取最新并记下来
      hits.sort((a, b) =>
        fs.statSync(path.join(DIST, b)).mtimeMs - fs.statSync(path.join(DIST, a)).mtimeMs)
      dropped.push(...hits.slice(1))
    }
    picked.push(hits[0])
  }
  // 不在 CSS_ORDER 里但确实存在的（如将来新增的样式文件）也要纳入，避免漏样式
  for (const f of all) {
    if (!CSS_ORDER.some((p) => f.startsWith(p + '-'))) picked.push(f)
  }
  cssCache = picked.map((f) => `/* ${f} */\n` + fs.readFileSync(path.join(DIST, f), 'utf8')).join('\n')
  if (dropped.length > 0) {
    say(`  [CSS] 忽略 ${dropped.length} 个陈旧产物：${dropped.join(', ')}`)
  }
  say(`  [CSS] 生效 ${picked.length} 份：${picked.join(', ')}`)
  return cssCache
}

/* ★★★ 右栏骨架必须手动搬运 App.tsx 的 sx 值━━━━━━━━━━━━━━━━━━━━━━━━
 * 原因见文件头「本脚本的固有局限」：本脚本手写 HTML + 读 CSS 文件，
 * **不执行 React**，所以 JSX 内联样式（sx）里的任何值都不会生效 —— 不同步就会量到旧布局。
 * 本轮同步记录：
 *   ① 两卡从「46% 上限 + 150px 下限」改为 flex:1 1 0；
 *   ② min-height 必须是 clamp（随视口收缩）而非固定 px。
 * ⚠️ 每次改 App.tsx 右栏布局，本段对应的内联 style 必须同步手改；
 *    忘了同步的典型症状：报告里两卡高度停在某两个整数且不随窗口变化。
 *
 * ⚠️⚠️ 这里曾埋着一个**把结论完全带偏**的错误（2026-10-06 定位）：
 *   上面的说明原本写在骨架**内部**，用的是 JSX 注释语法（左侧为花括号，内部是块注释记号）。
 *   但本文件是 .cjs，骨架是**JS 模版字符串** —— 那串记号在 JS 里
 *   不是注释，而是**普通字面文本**，会被原样写进 HTML 渲染成文本节点！
 *   实测后果：那 12 行中文直接躺在 .col-right 里当内容，
 *   把右栏 scrollHeight 从 ~330 撑到 621（最小窗溢出 306px），
 *   同时让 flex:1 1 0 完全失效（两卡被挤到各自 min-height 下限 52/64）。
 *   于是「右栏溢出」这个结论量了半年，量到的却是**审阅脚本自己的注释**。
 *   教训一：模版字符串里不能用 JSX 注释语法，只能用写在串**外面**的 JS 注释。
 *   教训二（写这段注释时当场踩到）：**JS 注释内部不得出现块注释结束记号**
 *   （斜杠 + 星号 + 斜杠），否则注释提前闭合，后面裸露的代码会被当语法解析，
 *   直接报 SyntaxError: Unexpected token 某个右花括号。
 *   要说明「块注释里怎么写块注释」时，只能说「块注释」「斜杠星号」，
 *   绝不能把那三个字符连着写出来。
 *   （tests/qa/qa-shot-ui-fidelity.test.ts 已加断言拦截注释泄漏。）
 */

/* ★★★ 骨架类名必须逐字对齐真实组件（2026-10-06）━━━━━━━━━━━━━━━━━━━━
 * 本脚本手写 HTML + 读 CSS，**不执行 React**。因此每个类名都必须
 * 从真实组件源码抄过来，抄错一个就量到「浏览器默认样式下的虚构布局」，
 * 而虚构布局量出的高度/溢出数字**看起来完全合理**，极具欺骗性。
 *
 * 本轮修正的 5 个虚构类名（项目里 grep 不到 → 必然落到默认样式）：
 *   骨架原写法→ 真实写法（来源）
 *   .uni-sub        → .uni-name > .cn/.en（UniversityHeroCard.tsx:231-233）
 *                      院校副名没有独立类名，en 才是英文名位；
 *                      专业/简介那行属于 .hero-intro（:266）
 *   .hero-quote     → .hero-quote-col > .hq-mark/.hq-text/.hq-author（:119-122）
 *   .cd-label       → V5.6 方案 C 后为 .cd-card > .cd-card-head/.cd-card-count/.cd-card-date
 *                      （.cd-card 内部改为一列三行，不再有 .cd-info/.cd-num）
 *   .fd-card        → .field-list > .field-item > .fi-title/.fi-desc/.fi-src
 *                      （FieldDirectionCard.tsx:27-46；标题独占整行、来源在底部）
 *   .plan-item      → .sched-row > .sched-time/.sched-title/.sched-ops
 *                      （TodaySchedulePane.tsx:117-132）
 * 另有.hero-card（整体不存在）→ .hero，此前它让 hero 只占 63px，
 * 连带「右栏不溢出」的结论完全失真。
 * ⚠️ 这类错误不会有任何报错，只会给你一个看起来很合理的错误数字。
 */

/** 主界面骨架：按App.tsx:514-677 的真实结构 + 真实 class 名 */
const APP_HTML = `
<div class="glass-light" style="display:flex;flex-direction:column;height:100vh;overflow:hidden;background:var(--bg)">
  <div class="v3-titlebar">
    <div class="tb-motto" title="每日格言">
      <span class="qm">❝</span>
      <span class="qt">千里之行，始于足下。</span>
      <span class="qa">—— 老子</span>
      <button type="button" class="qswap">换一条</button>
    </div>
    <div class="tb-right">
      <button type="button" class="tb-btn wide">切换院校</button>
      <span class="tb-sep"></span>
      <button class="tb-btn">⚙</button>
    </div>
  </div>
  <div class="hero">
    <div class="hero-mask"></div>
    <div class="hero-inner">
      <div class="hero-left">
        <div class="hero-head">
          <div class="emblem-plate"><img class="hero-emblem" alt="校徽"></div>
          <div class="hero-head-main">
            <div class="uni-name">
              <div class="cn">北京交通大学</div>
              <div class="en">Beijing Jiaotong University</div>
            </div>
            <div class="hero-badges"><span class="badge" data-tone="brand">双一流</span><span class="badge" data-tone="accent">985</span></div>
            <div class="hero-foot">
              <div class="hero-intro">信息与通信工程 · 詹天佑学院 · 通信工程专业排名前列</div>
              <div class="hero-strengths"><span class="chip">通信与信息系统</span><span class="chip">信号与信息处理</span></div>
              <div class="hero-links"><button type="button" class="hero-link">官网</button><button type="button" class="hero-link">研招</button></div>
            </div>
          </div>
          <button type="button" class="hero-refresh" aria-label="刷新背景">⟳</button>
        </div>
      </div>
      <div class="hero-quote-col">
        <div class="hq-mark">❝</div>
        <div class="hq-text">千里之行，始于足下。</div>
        <div class="hq-author">—— 老子</div>
        <div class="hq-ops"><button type="button" class="hq-btn">☆ 收藏</button><button type="button" class="hq-btn">↻ 换一条</button></div>
      </div>
    </div>
  </div>
  <div class="action-bar">
    <button class="btn primary">＋ 新建计划</button>
    <button class="btn">导入课表</button>
    <button class="btn">导入日程…</button>
  </div>
  <div class="main-body">
    <div class="col-left">
      <div class="card sched">
        <div class="card-hd">
          <h3>今日日程</h3>
          <div class="seg"><span class="on">今日</span><span>课程表</span></div>
          <div class="hd-sub">10月5日 · 今日 3 项</div>
        </div>
        <div class="card-bd scroll">
          <div class="sched-holi"><span class="nm">国庆节</span><span class="wk">按周一课表</span><span class="tent">放假中</span></div>
          <div class="sched-row">
            <span class="sched-time">10:10-12:00</span>
            <span class="sched-title"><span class="t">高等数学A(2)</span><span class="sub">DQ203 · 第1-2节</span></span>
            <span class="sched-ops">🔔</span>
          </div>
          <div class="sched-row">
            <span class="sched-time">14:10-16:00</span>
            <span class="sched-title"><span class="t">大学英语(3)</span><span class="sub">教学楼B · 第5-6节</span></span>
            <span class="sched-ops">🔕</span>
          </div>
          <div class="sched-row">
            <span class="sched-time">19:00-21:00</span>
            <span class="sched-title"><span class="t">自习 · 图书馆</span><span class="sub">自主安排</span></span>
            <span class="sched-ops">🔕</span>
          </div>
        </div>
      </div>
    </div>
    <div class="col-right">
      <div class="card" style="flex:1 1 0;min-height:clamp(52px, 7vh, 120px);display:flex;flex-direction:column">
        <div class="card-hd"><h3>⏳ 倒计日</h3><button type="button" class="cd-head-add" aria-label="添加重要日子">添加</button></div>
        <div class="card-bd scroll" style="flex:1;min-height:0;overflow:auto">
          <div class="cd-root">
            <div class="cd-wrap">
              <div class="cd-card today">
                <div class="cd-card-head">
                  <div class="cd-card-name"><span class="cd-card-title">今天答辩</span></div>
                </div>
                <div class="cd-card-count"><span class="cd-card-n is-today">今天</span></div>
                <div class="cd-card-date">12月21日 星期一</div>
              </div>
              <div class="cd-card urgent">
                <div class="cd-card-head">
                  <div class="cd-card-name"><span class="cd-card-title">高数期末考试</span></div>
                  <span class="cd-card-state"><span class="cd-state-dot"></span>紧急</span>
                </div>
                <div class="cd-card-count"><span class="cd-card-n">1</span><span class="cd-card-u">天后</span></div>
                <div class="cd-card-date">2026年12月22日 星期二</div>
              </div>
              <div class="cd-card warn">
                <div class="cd-card-head">
                  <div class="cd-card-name"><span class="cd-card-title">英语六级</span><span class="cd-year">每年</span></div>
                  <span class="cd-card-state"><span class="cd-state-dot"></span>临近</span>
                </div>
                <div class="cd-card-count"><span class="cd-card-n">8</span><span class="cd-card-u">天后</span></div>
                <div class="cd-card-date">2026年12月29日 星期二</div>
              </div>
              <div class="cd-card calm">
                <div class="cd-card-head">
                  <div class="cd-card-name"><span class="cd-card-title">寒假</span></div>
                  <span class="cd-card-state"><span class="cd-state-dot"></span>充裕</span>
                </div>
                <div class="cd-card-count"><span class="cd-card-n">45</span><span class="cd-card-u">天后</span></div>
                <div class="cd-card-date">2027年2月4日 星期四</div>
              </div>
            </div>
            <button type="button" class="cd-view-all" aria-haspopup="dialog">
              <span>查看全部 <span class="cd-view-count">9</span></span>
            </button>
          </div>
        </div>
      </div>
      <div class="card" style="flex:1 1 0;min-height:clamp(64px, 9vh, 132px);display:flex;flex-direction:column">
        <div class="card-hd"><h3>📡 信息与通信工程领域前沿方向</h3><div class="hd-sub">跨校通用 · 内置 6 个方向</div></div>
        <div class="card-bd scroll" style="flex:1;min-height:0;overflow:auto">
          <div class="field-list">
            <div class="field-item">
              <button type="button" class="fi-title">6G 空口关键技术</button>
              <div class="fi-desc">面向 6G 的超大规模 MIMO、波束赋形与新型多址接入技术体系。</div>
              <div class="fi-src">IEEE</div>
            </div>
            <div class="field-item">
              <button type="button" class="fi-title">太赫兹通信</button>
              <div class="fi-desc">0.1-10THz 频段信道建模、器件与短距高速传输。</div>
              <div class="fi-src">ITU</div>
            </div>
            <div class="field-item">
              <button type="button" class="fi-title">智能感知与定位</button>
              <div class="fi-desc">通信信号驱动的环境感知、无源定位与通感一体化。</div>
              <div class="fi-src">中国信通院</div>
            </div>
            <div class="field-note">跨校通用方向，不随今日院校轮换。</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>`

const WIDGET_HTML = `
<div class="wg-root">
  <div class="wg-hd"><span class="wk">第 5 教学周 · 周一</span><span class="sp"></span><i>▾</i><i class="wg-icobtn">⚙</i><i class="wg-icobtn">✕</i></div>
  <div class="wg-bd">
    <div class="wg-sched">
      <div class="wg-next">
        <div class="t">高等数学A(2)（重修）与线性代数B的联合辅导课</div>
        <div class="m">10:10-12:00 · DQ203 · 第1-2节</div>
        <div class="wg-cd-row"><span class="wg-cd-pre">还有</span><span class="wg-cd-num">25</span><span class="wg-cd-unit">分钟</span></div>
      </div>
    </div>
    <div class="wg-divider"></div>
    <div class="wg-day"><span class="n">四六级</span><span class="d">还有 <b>42</b> 天</span></div>
    <div class="wg-divider"></div>
    <div>
      <div class="wg-label">专注时长 · 滚轮可调</div>
      <div class="wg-focus">
        <div class="wg-focus-mid">
          <div class="wg-wheel">
            <div class="wg-wheel-list">
              <div class="wg-wheel-row">20</div>
              <div class="wg-wheel-row sel"><span class="wg-wheel-band"></span><b class="wg-wheel-num">25</b></div>
              <div class="wg-wheel-row">30</div>
            </div>
            <div class="wg-wheel-fade"></div>
          </div>
        </div>
      </div>
      <div class="wg-focus-btns">
        <button class="wg-btn primary">确定时长</button>
        <button class="wg-btn">重置</button>
      </div>
    </div>
  </div>
  <div class="wg-ft"><button class="quick">＋ 快捷添加</button><button class="open">主界面</button></div>
</div>`

/**
 * 载入页面：**写临时文件**而非 data: URL。
 * 2026-10-06：原实现用 `loadURL('data:text/html,...' + encodeURIComponent(page))`，
 * 拼接进来的 CSS 有 44KB，编码后 data URL 超过 Chromium 的长度上限，
 * 直接以 ERR_FAILED (-2) 失败（该错误信息长到把整份 CSS 都打印了出来）。
 * data URL 在本项目里还有个隐患：它对相对路径的 base 为空，
 * 任何 `url()` 引用（背景图、图标）都会解析失败。
 * 写文件顺带解决这两点，且 loadFile 比 loadURL 快得多（无需 URL 解码）。
 */
let pageSeq = 0
async function loadPage (win, html) {
  fs.mkdirSync(TMP, { recursive: true })
  const file = path.join(TMP, `page-${++pageSeq}.html`)
  fs.writeFileSync(file, html, 'utf8')
  await win.loadFile(file)
  // 等待样式与字体就绪：截图早于布局完成会量到未换行的文本高度
  await new Promise((r) => setTimeout(r, 350))
  return file
}

async function shoot (win, name, html, w, h, probes) {
  await win.setSize(w, h)
  const page = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${readAllCss()}
  body{margin:0}</style></head><body>${html}</body></html>`
  await loadPage(win, page)
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG())
  // ★ 探针必须单独 try：executeJavaScript 抛错会让整个 Promise 链reject，
  //   而 Electron 是 GUI 子系统进程，异常**不会**打到 stdout/stderr ——
  //   表现是「图都出了、报告却一个字没有」，完全看不出是哪一步炸的。
  //   这里把失败落盘成 _PROBE_ERR.txt，失败也必须留痕。
  let data = null
  if (probes) {
    try {
      data = await win.webContents.executeJavaScript(probes, true)
    } catch (e) {
      fs.writeFileSync(
        path.join(OUT, '_PROBE_ERR.txt'),
        `${name} 探针执行失败：${e && e.message}\n${e && e.stack}\n`,
        'utf8'
      )
    }
  }
  say(`  [OK] ${name}.png  (${w}x${h})` + (data ? '  ' + JSON.stringify(data) : ''))
  return data
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    frame: false,
    webPreferences: { offscreen: true }
  })

  say('截图中...')

  // 1. 主界面 · 标准窗口
  await shoot(win, '01-主界面-1280x860', APP_HTML, 1280, 860)

  // 2. 主界面 · 1366x768 小屏（暴露裁切/溢出）
  await shoot(win, '02-主界面-1366x768', APP_HTML, 1366, 768)

  // 3. 主界面 · 1920x1080 大屏
  await shoot(win, '03-主界面-1920x1080', APP_HTML, 1920, 1080)

  // 4. 挂件三形态
  const wgProbe = `(() => {
    const root = document.querySelector('.wg-root')
    const g = (s) => { const e = document.querySelector(s); if (!e) return null
      const r = e.getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), x: +r.x.toFixed(1) } }
    const bd = document.querySelector('.wg-bd')
    return { root: g('.wg-root'), wheel: g('.wg-wheel'), band: g('.wg-wheel-band'),
      num: g('.wg-wheel-num'), sched: g('.wg-next'),
      overflow: bd.scrollHeight - bd.clientHeight,
      total: [...root.children].reduce((s, el) => s + el.getBoundingClientRect().height, 0) }
  })()`
  await shoot(win, '04-挂件-空闲态', WIDGET_HTML, 320, 560, wgProbe)

  // 挂件计时态
  const WIDGET_TIMING = WIDGET_HTML
    .replace(/<div class="wg-sched">[\s\S]*?<\/div>\s*<\/div>\s*<div class="wg-divider">/,
      '<div class="wg-sched"><div class="m">下一节 10:10 · 高等数学A(2)</div></div><div class="wg-divider">')
    .replace(/<div class="wg-focus-mid">[\s\S]*?<\/div>\s*<\/div>/,
      `<div class="wg-focus-mid timing"><div class="tm">16:24</div></div>
       <div class="wg-focus-track"><i class="run" style="width:35%"></i></div></div>`)
    .replace('确定时长', '暂停')
    .replace('>重置<', '>结束<')
    .replace('专注时长 · 滚轮可调', '专注中')
  await shoot(win, '05-挂件-计时态', WIDGET_TIMING, 320, 560, wgProbe)

  // 挂件空态
  const WIDGET_EMPTY = WIDGET_HTML.replace(
    /<div class="wg-sched">[\s\S]*?<div class="wg-cd-row">[\s\S]*?<\/div>\s*<\/div>/,
    `<div class="wg-sched"><div class="wg-empty"><div class="ic">🕐</div><div class="t">今日暂无安排</div><div class="s">点下方按钮快速添加一条</div></div></div>`)
  await shoot(win, '06-挂件-空态', WIDGET_EMPTY, 320, 560, wgProbe)

  // 挂件折叠态
  const WIDGET_COLLAPSED = `
  <div class="wg-root"><div class="wg-cb mode-ok">
    <div class="wg-hd" style="position:static"><span class="wk">第 5 周</span><span class="sp"></span></div>
    <div class="wg-collapsed">
      <div class="wg-cd-stack"><div class="up">专注中 · 已专注 8 分钟</div><div class="dn"><span class="nm">高等数学A(2)</span><span class="n">16</span><span class="u">分钟</span></div></div>
      <button class="wg-exp">展开<span class="wg-caret" aria-hidden="true">▾</span></button>
    </div>
  </div></div>`
  await shoot(win, '07-挂件-折叠态', WIDGET_COLLAPSED, 320, 120)

  // 5. 窄窗口极端（暴露溢出裁切）
  await shoot(win, '08-主界面-1024x640窄窗', APP_HTML, 1024, 640)

  /* ★★ 溢出断言：把「最小窗口是否仍溢出」变成可读数字，而不是靠肉眼比图┐
   * 本轮第一批的核心修复就是 8px 溢出（46%×285=131 + min-height:150 + gap 12 = 293 > 285），
   * 而溢出量只有 8px —— 截图上看几乎无感，只有量高度才能坐实。
   * overflowY > 0 即为失败：.col-right 有 overflow-y:auto，溢出会表现为凭空多出滚动条。
   */
  const overflowProbe = `(() => {
    const cr = document.querySelector('.col-right')
    const cards = [...cr.querySelectorAll(':scope > .card')]
    const body = document.querySelector('.main-body')
    // ★ 必须查 .hero（真实类名，见 UniversityHeroCard.tsx:142）。
    //   脚本骨架早前用的是 .hero-card，该类名项目里不存在，
    //   探针因此量到 heroH=63px（内容自然高）却没人发现异常 ——
    //   数字「有值」不代表「量对了对象」。骨架与探针两处都要对齐真实类名。
    const hero = document.querySelector('.hero')
    return {
      colRightClientH: cr.clientHeight,
      colRightScrollH: cr.scrollHeight,
      /** >0 表示右栏溢出（本轮修复目标：恒为 0） */
      overflowY: cr.scrollHeight - cr.clientHeight,
      /** 两卡是否等高（flex:1 1 0 的预期效果） */
      cardHs: cards.map(c => Math.round(c.getBoundingClientRect().height)),
      /* ★★★ 诊断字段（2026-10-06 追加）━━━���━━━━━━━━━━━━━━━━━━━━━━━━━━━━
       * 起因：上一版探针只量外层，得到一组**自相矛盾**的数字：
       *   最小窗 clientH=315 / scrollH=515（溢出 200），但cardHs=[52,64]——
       *   两卡加起来才 116，离 515 差了近 400px。
       * 结论：撑开右栏的**不是卡片本身，而是卡片内部的内容**
       *（卡内元素溢出到卡外去了）。
       * 只量外层高度永远看不出这一点，必须把 card-bd 的盒模型一并量出来：
       *   bd.rect（实际渲染高）vs bd.clientH（可用高）vs bd.scrollH（内容需要高）
       * 若 scrollH > clientH 而 overflow-y 不是 auto → 内容直接溢出，卡片管不住。 */
      cardDetail: cards.map(c => {
        const b = c.querySelector('.card-bd')
        const bs = b ? getComputedStyle(b) : null
        return {
          rect: Math.round(c.getBoundingClientRect().height),
          flex: getComputedStyle(c).flex,
          minH: getComputedStyle(c).minHeight,
          hd: Math.round(c.querySelector('.card-hd')?.getBoundingClientRect().height ?? 0),
          bd: b ? {
            rect: Math.round(b.getBoundingClientRect().height),
            clientH: b.clientHeight,
            scrollH: b.scrollHeight,
            ofY: bs.overflowY,
            minH: bs.minHeight,
            flex: bs.flex
          } : null
        }
      }),
      mainBodyOverflowY: body.scrollHeight - body.clientHeight,
      /* ★★ 纵向预算表：把根容器每一层固定件的实际高度列出来。
       * 起因：1920 时 cardDetail 显示两卡精确等高（41+102=143、59+84=143），
       * 说明 flex:1 1 0 完全正常；但 1024 时两卡却停在各自 min-height。
       * 两组数据互相矛盾，只能说明**纵向可用空间在某处被吃掉了**，
       * 而罪魁大概率不在卡片内部，而在根容器的固定件（hero / 标题栏 / 操作条）。
       * 不量这张表就只能靠猜——「猜」正是本轮反复出错的根源。 */
      vBudget: (() => {
        const root = document.querySelector('.glass-light')
        if (!root) return null
        const rows = []
        let acc = 0
        for (const el of root.children) {
          const h = el.getBoundingClientRect().height
          const cls = typeof el.className === 'string' ? el.className : ''
          acc += h
          const s = getComputedStyle(el)
          rows.push({ n: (cls || el.tagName).slice(0, 28), h: Math.round(h), flex: s.flex, minH: s.minHeight })
        }
        return {
          winH: window.innerHeight,
          rootH: Math.round(root.getBoundingClientRect().height),
          rows,
          sum: Math.round(acc),
          rest: Math.round(window.innerHeight - acc)
        }
      })(),
      heroH: hero ? Math.round(hero.getBoundingClientRect().height) : null,
      /* ★★ hero 内容溢出检测（本轮新增，查出一个真实缺陷）━━━���━━━━━━━━━━━━
       * .hero 是 flex:0 0 clamp(...) 的**固定高度** + overflow:hidden，
       * 而 .hero-left 的内容（82px 徽章 + 徽章行 + 简介 2 行 + 胶囊 + 外链）
       * 自然高度可能超过 clamp 上限 → 底部（官网/研招）被裁掉一半。
       * 这个缺陷在 1024×640 与 1920×1080 两档都存在，是全尺寸通病，
       * 与审阅脚本无关（已排除注释泄漏与类名虚构两项干扰）。
       *量法：hero.scrollHeight > hero.clientHeight 即为内容被裁。 */
      heroFit: (() => {
        if (!hero) return null
        const left = hero.querySelector('.hero-left')
        return {
          heroClientH: hero.clientHeight,
          heroScrollH: hero.scrollHeight,
          clipped: hero.scrollHeight - hero.clientHeight,
          /* V6.1：徽章与外链收进 .hero-head-main 后，拆解到该文字列的子元素，保留逐层高度明细 */
          parts: left ? [...left.children].flatMap(el => {
            const own = {
              cls: (typeof el.className==='string'?el.className:''),
              h: Math.round(el.getBoundingClientRect().height),
              sh: el.scrollHeight
            }
            const main = el.querySelector(':scope > .hero-head-main')
            if (!main) return [own]
            return [own, ...[...main.children].map(c => ({
              cls: (typeof c.className==='string'?c.className:''),
              h: Math.round(c.getBoundingClientRect().height),
              sh: c.scrollHeight
            }))]
          }) : null,
          leftScrollH: left ? left.scrollHeight : null,
          leftClientH: left ? left.clientHeight : null,
          of: getComputedStyle(hero).overflow
        }
      })()
    }
  })()`

  // 复跑两个关键尺寸，逐个记录溢出数
  for (const [name, w, h] of [
    ['最小窗1024x640', 1024, 640],
    ['默认窗1180x760', 1180, 760],
    ['大屏 1920x1080', 1920, 1080]
  ]) {
    const d = await shoot(win, `ov-${name.replace(/[^\w]/g, '')}`, APP_HTML, w, h, overflowProbe)
    if (d) {
      say(`  溢出检查 ${name}：overflowY=${d.overflowY}（须为 0） | ` +
        `主体溢出=${d.mainBodyOverflowY} | hero=${d.heroH}px | 两卡高=${d.cardHs.join('/')}`)
    }
  }

  console.log(`\n输出目录：${OUT}`)
  app.exit(0)
}).catch((e) => {
  say('ERR ' + (e && e.message) + ' | ' + (e && e.stack))
  app.exit(1)
})
