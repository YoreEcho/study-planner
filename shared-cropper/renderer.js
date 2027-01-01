/**
 * 渲染层：Canvas 裁切交互 + 两个必须的预览 + 导出。
 *
 * 依赖：
 *  - window.CropMath  —— lib/cropMath.js（纯函数，先于本文件加载）
 *  - window.AutoCrop  —— lib/autoCrop.js（纯函数，先于本文件加载，仅用于「自动框选」）
 *  - window.cropper   —— preload.js（IPC / 协议 URL / webUtils）
 *
 * 核心约定：裁切框 crop 一律是**源图 natural 坐标**；canvas 上的渲染只是投影。
 */
'use strict'

;(function () {
  const CM = window.CropMath
  const AC = window.AutoCrop
  const api = window.cropper

  // ------------------------------------------------------------ DOM

  const $ = (id) => document.getElementById(id)
  const el = {
    cfgDir: $('cfgDir'),
    progress: $('progress'),
    listHint: $('listHint'),
    uniCount: $('uniCount'),
    uniList: $('uniList'),
    btnRefresh: $('btnRefresh'),
    btnOpenDir: $('btnOpenDir'),
    kindSeg: $('kindSeg'),
    btnPick: $('btnPick'),
    btnAutoCrop: $('btnAutoCrop'),
    btnReset: $('btnReset'),
    srcInfo: $('srcInfo'),
    stageWrap: $('stageWrap'),
    stage: $('stage'),
    dropHint: $('dropHint'),
    natInfo: $('natInfo'),
    cropInfo: $('cropInfo'),
    plateBig: $('plateBig'),
    plateBigImg: $('plateBigImg'),
    plateSmall: $('plateSmall'),
    plateSmallImg: $('plateSmallImg'),
    pvNote: $('pvNote'),
    saveReason: $('saveReason'),
    maskVal: $('maskVal'),
    maskRange: $('maskRange'),
    widthVal: $('widthVal'),
    widthRange: $('widthRange'),
    heroPreview: $('heroPreview'),
    heroScaler: document.querySelector('.hero-preview-scaler'),
    heroImg: $('heroImg'),
    mlTop: $('mlTop'),
    mlMid: $('mlMid'),
    mlBottom: $('mlBottom'),
    btnSave: $('btnSave'),
    saveMsg: $('saveMsg'),
    photoSeqCtl: $('photoSeqCtl'),
    photoSeq: $('photoSeq'),
    photoSeqVal: $('photoSeqVal'),
    savedList: $('savedList'),
    savedEmpty: $('savedEmpty'),
    // 方案 C：流程条（纯视觉引导，见 updateSteps 注释）
    steps: document.querySelectorAll('.stp'),
    stepsNow: $('stepsNow'),
    savedCount: $('savedCount')
  }

  const ctx = el.stage.getContext('2d')

  // ------------------------------------------------------------ 状态

  const state = {
    unis: [],
    status: { byId: {} },
    selectedId: null,
    kind: 'emblem', // 'emblem' | 'photo'
    bitmap: null, // ImageBitmap（已按 EXIF 摆正）
    natW: 0,
    natH: 0,
    srcPath: '',
    srcName: '',
    view: { zoom: 1, offsetX: 0, offsetY: 0 },
    fitZoom: 1,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    drag: null, // { mode, anchorSrc, startSrc, startOffset, startCrop }
    maskStrength: 0.78,
    previewWidth: 1180,
    rafPending: false
  }

  const OUT = {
    emblem: { w: 512, h: 512, mime: 'image/png', ext: 'png', quality: undefined, fill: null },
    photo: { w: 2360, h: 536, mime: 'image/jpeg', ext: 'jpg', quality: 0.9, fill: '#fff' }
  }

  const ratioOf = (kind) => (kind === 'emblem' ? CM.EMBLEM_RATIO : CM.PHOTO_RATIO)
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)

  // ------------------------------------------------------------ 初始化

  async function init() {
    try {
      const cfg = await api.getConfig()
      el.cfgDir.textContent = cfg.uniImagesDir
      el.cfgDir.title = cfg.uniImagesDir
    } catch (e) {
      el.cfgDir.textContent = '（读取配置失败）'
      console.error(e)
    }

    try {
      state.unis = await api.getUniversities()
    } catch (e) {
      state.unis = []
      console.error('读取院校清单失败', e)
      setMsg('读取院校清单失败：' + e.message, 'err')
    }

    await refreshStatus()
    // 不默认选中任何院校：打开即进入「未选院校」态，强制用户先选目标院校再操作，
    // 避免在未明确院校时就把图存错库（保存文件名由 selectedId 决定）。

    bindEvents()
    applyMaskStrength()
    syncPreviewWidth()
    resizeCanvas()
    await api.ready()
    // 启动即渲染一次预览空态：占位文案与实际「有没有图」必须来自同一处判断，
    // 否则 HTML 写死的占位文案会和真实状态分叉。
    updatePreviews()
  }

  async function refreshStatus() {
    try {
      state.status = await api.getStatus()
    } catch (e) {
      state.status = { byId: {} }
      console.error('刷新状态失败', e)
    }
    renderList()
    renderProgress()
    renderPhotoSeqOptions()
    renderSavedList()
    // ★ 必须在这里调一次：updateSaveEnabled() 此前只在「选中院校 / 载入图片 / 保存完成」
    //   三个时机被调用，初始化时不跑 → 流程条停留在 HTML 的静态类上（实测三步全灰）。
    //   顺带把「自动框选」在无图时的初始 disabled 状态也补上。
    updateSaveEnabled()
  }

  // ------------------------------------------------------------ 左栏

  function renderList() {
    el.uniList.textContent = ''
    // 院校数为 0 时不能是空白列表：种子库读不出（JSON 损坏 / 极端布局变动）会让用户
    // 完全无从下手，必须明确告诉他「先启动一次主应用」这条可操作的出路。
    if (state.unis.length === 0) {
      el.uniList.appendChild(renderListEmpty())
    }
    for (const u of state.unis) {
      const st = state.status.byId[u.id] || {
        emblem: null,
        photo: null,
        photos: [],
        photoCount: 0,
        nextPhotoSeq: 1
      }

const li = document.createElement('li')
    li.className = 'uni-item' + (u.id === state.selectedId ? ' is-active' : '')
    li.dataset.id = u.id
    // ★ 键盘可达：原先只有 click，Tab 进不去、方向键/回车也无效。
    //   院校选择是本工具的**第一道强制分步**（未选院校则 btnPick 禁用），
    //   键盘用户会直接卡死在第一步。
    li.tabIndex = 0
    li.setAttribute('role', 'option')
    li.setAttribute('aria-selected', u.id === state.selectedId ? 'true' : 'false')

      const nameRow = document.createElement('div')
      nameRow.className = 'uni-name'
      const sw = document.createElement('span')
      sw.className = 'uni-swatch'
      sw.style.background = u.brand.primary
      const b = document.createElement('b')
      b.textContent = u.name
      nameRow.appendChild(sw)
      nameRow.appendChild(b)

      const en = document.createElement('div')
      en.className = 'uni-en'
      en.textContent = u.enName || u.id

      const badges = document.createElement('div')
      badges.className = 'badges'
      badges.appendChild(makeBadge('校徽', st.emblem))
      badges.appendChild(makePhotoBadge(st))

      li.appendChild(nameRow)
      li.appendChild(en)
      li.appendChild(badges)
      li.addEventListener('click', () => selectUni(u.id))
      // Enter / Space 触发选择（Space 需preventDefault，否则会滚动页面）
      li.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
          ev.preventDefault()
          selectUni(u.id)
        }
      })
      el.uniList.appendChild(li)
    }
    // ★ 院校清单来自主应用「生效库」（当前专业），数量会随切换专业 / 新增院校变化
    el.uniCount.textContent = String(state.unis.length)
  }

  /**
   * 左栏空态：院校清单一条都没读到时的提示。
   * ★ 措辞只给「用户能做的事」，绝不暴露路径 / JSON / 异常栈（那是排错面板的活）。
   */
  function renderListEmpty() {
    const li = document.createElement('li')
    li.className = 'uni-empty'
    const title = document.createElement('b')
    title.textContent = '未读取到院校清单'
    const tip = document.createElement('span')
    tip.textContent = '请先启动一次「学习计划助手」，它会把院校清单准备到本地；之后回到这里点「刷新院校与图片」即可。'
    const note = document.createElement('span')
    note.className = 'muted'
    note.textContent = '校徽与背景图保存在本机，始终由主应用读取，不受这里影响。'
    li.appendChild(title)
    li.appendChild(tip)
    li.appendChild(note)
    return li
  }

  function makeBadge(label, fileName) {
    const s = document.createElement('span')
    s.className = 'badge ' + (fileName ? 'hit' : 'miss')
    s.textContent = fileName ? `${label} · ${fileName}` : `${label} · 未设置`
    s.title = fileName ? `命中：${fileName}` : '尚未提供该图'
    return s
  }

  /** 背景徽标：同一院校可多张 → 显示「背景 · N 张」并悬浮列出文件名 */
  function makePhotoBadge(st) {
    const n = st.photoCount || (st.photos ? st.photos.length : 0) || (st.photo ? 1 : 0)
    const s = document.createElement('span')
    s.className = 'badge ' + (n > 0 ? 'hit' : 'miss')
    s.textContent = n > 1 ? `背景 · ${n} 张` : n === 1 ? `背景 · ${st.photo || (st.photos && st.photos[0] && st.photos[0].file) || ''}`.trim() : '背景 · 未设置'
    s.title =
      n > 0
        ? (st.photos || []).map((p) => p.file).join('\n') || '已提供背景图'
        : '尚未提供背景图（可保存多张）'
    return s
  }

  /**
   * 背景序号下拉：可选「新增第 N 张」或覆盖已有某一张。
   * 仅在 kind==='photo' 时显示；校徽为单张，不显示。
   */
  function renderPhotoSeqOptions() {
    if (!el.photoSeqCtl || !el.photoSeq) return
    const isPhoto = state.kind === 'photo'
    el.photoSeqCtl.hidden = !isPhoto
    if (!isPhoto) return

    const st = (state.status.byId && state.status.byId[state.selectedId]) || null
    const photos = (st && st.photos) || []
    const nextSeq = (st && st.nextPhotoSeq) || photos.length + 1 || 1

    el.photoSeq.textContent = ''
    for (const p of photos) {
      const op = document.createElement('option')
      op.value = String(p.num)
      op.textContent = `覆盖第 ${p.num} 张（${p.file}）`
      el.photoSeq.appendChild(op)
    }
    const add = document.createElement('option')
    add.value = String(nextSeq)
    add.textContent = `新增 · 第 ${nextSeq} 张`
    el.photoSeq.appendChild(add)
    el.photoSeq.value = String(nextSeq)
    el.photoSeqVal.textContent = String(nextSeq)
  }

  el.photoSeq &&
    el.photoSeq.addEventListener('change', () => {
      el.photoSeqVal.textContent = el.photoSeq.value
    })

  // ------------------------------------------------------------ 已保存列表（逐项删除）

  /** 字节数 → 人类可读 */
  function fmtSize(bytes) {
    const n = Number(bytes) || 0
    if (n <= 0) return '—'
    if (n >= 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB'
    return Math.max(1, Math.round(n / 1024)) + ' KB'
  }

  /**
   * 渲染「已保存到主应用的图」：校徽 1 条 + 背景逐张 1 条，每条一个「删除」按钮。
   * 数据直接来自主进程 scanStatus()（磁盘真值），不做任何前端缓存 —— 删完重扫即同步。
   */
  function renderSavedList() {
    if (!el.savedList) return
    el.savedList.textContent = ''
    const st = (state.status.byId && state.status.byId[state.selectedId]) || null

    const items = []
    if (st && st.emblem) {
      items.push({ kind: 'emblem', num: null, label: '校徽', file: st.emblem, size: st.emblemSize })
    }
    if (st && st.photos) {
      for (const p of st.photos) {
        items.push({ kind: 'photo', num: p.num, label: `背景 ${p.num}`, file: p.file, size: p.size })
      }
    }

    if (el.savedEmpty) el.savedEmpty.hidden = items.length > 0
    // 折叠区标题上的计数：不写死「0 张」，否则有图时标题也在骗人
    if (el.savedCount) el.savedCount.textContent = items.length + ' 张'

    for (const it of items) {
      const li = document.createElement('li')
      li.className = 'saved-item'

      const tag = document.createElement('span')
      tag.className = 'saved-tag'
      tag.textContent = it.label

      const name = document.createElement('code')
      name.className = 'saved-file'
      name.textContent = it.file
      name.title = it.file

      const size = document.createElement('span')
      size.className = 'saved-size muted'
      size.textContent = fmtSize(it.size)

      const del = document.createElement('button')
      del.className = 'btn btn-del'
      del.type = 'button'
      del.textContent = '删除'
      del.title = `删除 ${it.file}（进系统回收站，可还原）`
      del.addEventListener('click', () => deleteSaved(it))

      li.appendChild(tag)
      li.appendChild(name)
      li.appendChild(size)
      li.appendChild(del)
      el.savedList.appendChild(li)
    }
  }

  /** 删除某一张已保存的图（进回收站 → 可恢复）；删完立刻重扫刷新列表与左栏徽标 */
  async function deleteSaved(it) {
    if (!state.selectedId) return
    const u = state.unis.find((x) => x.id === state.selectedId)
    const uniName = u ? u.name : state.selectedId
    const ok = window.confirm(
      `确定删除「${uniName}」的${it.label}？\n\n${it.file}\n\n` +
        '删除后会进系统回收站，可在回收站里还原；主应用需重新读取图片才会生效。'
    )
    if (!ok) return

    try {
      const r = await api.deleteImage({
        id: state.selectedId,
        kind: it.kind,
        // 校徽无序号；背景带序号（seq=1 时旧命名 <id>-photo.* 也算第 1 张，
        // 但这里同时传了 file → 主进程会精确收敛到用户点的那一份）
        seq: it.kind === 'photo' ? it.num : null,
        file: it.file
      })
      if (!r.ok) {
        setMsg('删除失败：' + (r.error || '未知错误'), 'err')
        return
      }
      setMsg(`已删除 ${r.deleted.join('、')}（已进入回收站，可还原）`, 'ok')
      await refreshStatus()
    } catch (e) {
      setMsg('删除失败：' + (e && e.message ? e.message : e), 'err')
      console.error(e)
    }
  }

  function renderProgress() {
    const total = state.unis.length * 2
    let done = 0
    for (const u of state.unis) {
      const st = state.status.byId[u.id]
      if (st && st.emblem) done++
      const n = st ? st.photoCount || (st.photos ? st.photos.length : 0) || (st.photo ? 1 : 0) : 0
      if (n > 0) done++
    }
    el.progress.textContent = `已完成 ${done}/${total}`
  }

  function selectUni(id) {
    if (state.selectedId !== id) generation++
    state.selectedId = id
    const u = state.unis.find((x) => x.id === id)
    if (u) {
      const root = document.documentElement.style
      root.setProperty('--brand', u.brand.primary)
      root.setProperty('--brand-2', u.brand.secondary)
      root.setProperty('--brand-deep', u.brand.deep)
      el.listHint.textContent = `当前：${u.name}`
    }
for (const li of el.uniList.children) {
      const active = li.dataset.id === id
      li.classList.toggle('is-active', active)
      // aria-selected 必须与视觉选中态同步，否则读屏用户听到的选中项是错的
      li.setAttribute('aria-selected', active ? 'true' : 'false')
    }
    renderPhotoSeqOptions()
    renderSavedList()
    updateSaveEnabled()
  }

  // ------------------------------------------------------------ 画布尺寸

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1
    const w = el.stageWrap.clientWidth
    const h = el.stageWrap.clientHeight
    if (w <= 0 || h <= 0) return
    el.stage.width = Math.round(w * dpr)
    el.stage.height = Math.round(h * dpr)
    el.stage.style.width = w + 'px'
    el.stage.style.height = h + 'px'
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    requestDraw()
  }

  const canvasW = () => el.stage.clientWidth
  const canvasH = () => el.stage.clientHeight

  // ------------------------------------------------------------ 载入图片

  let generation=0
  window.addEventListener('pagehide',()=>{
    generation++
    state.bitmap?.close()
    state.bitmap=null
  })
  async function acceptImage(file) {
    if (!file) return
    if (!state.selectedId) return setMsg('请先选择院校','err')
    const school=state.selectedId
    const token=++generation
    let cfg
    try {
      cfg = await api.getConfig()
    } catch (error) {
      if (token === generation) setMsg('无法读取裁切配置：' + error.message, 'err')
      return
    }
    if(token!==generation || school!==state.selectedId)return
    const ext=file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    if(!cfg.supportedExts.includes(ext) || (file.type && !file.type.startsWith('image/')))return setMsg('请选择支持的图片格式','err')
    if(file.size>cfg.maxImageBytes) return setMsg('文件过大，上限 '+cfg.maxImageBytes/1048576+' MB','err')
    const displayName=file.name
    const absPath=file.name
    let bitmap
    try {
      // imageOrientation:'from-image' → 按 EXIF 摆正；坐标基准 = 它的 width/height
      bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image'
      })
    } catch (e) {
      if(token!==generation||school!==state.selectedId)return
      setMsg('无法解码该图片：' + e.message, 'err')
      console.error(e)
      return
    }

    // ★★ 超大图降采样：state.bitmap 会**常驻内存**直到下次换图。
    //   main.js 的 MAX_IMAGE_BYTES(64MB) 只挡文件字节数，不挡解码后的像素数——
    //   一张 6000×4000 的 RGBA 位图约 96MB，多开几张就会把渲染进程顶到崩溃。
    //   这里的门槛按像素总量算：4000 万像素（约 6000×6600）超出后先降采样。
    if (token !== generation) {
      bitmap.close()
      return
    }
    const MAX_PIXELS = 40e6
    const origW = bitmap.width
    const origH = bitmap.height
    let downsampled = false
    if (origW * origH > MAX_PIXELS) {
      const scale = Math.sqrt(MAX_PIXELS / (origW * origH))
      const dw = Math.max(1, Math.floor(origW * scale))
      const dh = Math.max(1, Math.floor(origH * scale))
      const c = document.createElement('canvas')
      try {
        c.width = dw
        c.height = dh
        const ctx = c.getContext('2d')
        ctx.drawImage(bitmap, 0, 0, dw, dh)
        const next=await createImageBitmap(c)
        bitmap.close()
        bitmap=next
        downsampled = true
      } catch (e) {
        bitmap.close()
        if (token === generation) setMsg('图片过大，降采样失败，请先缩小图片。', 'err')
        return
      } finally {
        c.width = c.height = 0
      }
    }

    if(token!==generation||school!==state.selectedId){bitmap.close();return}
    if (state.bitmap && state.bitmap.close) state.bitmap.close()
    state.bitmap = bitmap
    state.natW = bitmap.width
    state.natH = bitmap.height
    state.srcPath = absPath
    state.srcName = displayName || absPath.split(/[\\/]/).pop()

    el.dropHint.classList.add('is-hidden')
    // 降采样必须如实告知，否则用户看到的分辨率与「源图」不符却不知情
    el.srcInfo.textContent =
      `${state.srcName} · ${state.natW}×${state.natH}` +
      (downsampled ? `（原图 ${origW}×${origH}，已降采样以节省内存）` : '')
    el.natInfo.textContent = `源图 ${origW}×${origH}${downsampled ? ` → 工作副本 ${state.natW}×${state.natH}` : ''}`

    // 每次换源都重置裁切框与视图
    state.crop = CM.initialCrop(state.natW, state.natH, ratioOf(state.kind))
    zoomToCrop()
    updateSaveEnabled()
    requestDraw()
  }

  function zoomToCrop() {
    const cw = canvasW()
    const ch = canvasH()
    if (!cw || !ch) return
    const pad = 44
    const z = Math.min((cw - pad * 2) / state.crop.w, (ch - pad * 2) / state.crop.h)
    state.view.zoom = Math.max(z, 1e-6)
    state.view.offsetX = cw / 2 - (state.crop.x + state.crop.w / 2) * state.view.zoom
    state.view.offsetY = ch / 2 - (state.crop.y + state.crop.h / 2) * state.view.zoom
    // 整图适配 zoom（滚轮下限参考）
    const zf = Math.min((cw - pad * 2) / state.natW, (ch - pad * 2) / state.natH)
    state.fitZoom = Math.max(zf, 1e-6)
  }

  // ------------------------------------------------------------ 绘制

  let firstPreview = true, firstFrame = true
  function requestDraw() {
    if (state.rafPending) return
    state.rafPending = true
    if (firstFrame && state.bitmap) {
      firstFrame = false
      // Commit source metadata and controls before allocating the first bitmap layer.
      requestAnimationFrame(() => {
        state.rafPending = false
        requestDraw()
      })
      return
    }
    requestAnimationFrame(() => {
      state.rafPending = false
      draw()
      if (firstPreview && state.bitmap) {
        firstPreview = false
        // Keep first paint of the interactive stage separate from preview layout.
        // The next frame reads live state; another scheduled draw takes priority.
        requestAnimationFrame(() => {
          if (!state.rafPending) updatePreviews()
        })
      } else {
        updatePreviews()
      }
    })
  }

  function cropDispRect() {
    const v = state.view
    return {
      x: v.offsetX + state.crop.x * v.zoom,
      y: v.offsetY + state.crop.y * v.zoom,
      w: state.crop.w * v.zoom,
      h: state.crop.h * v.zoom
    }
  }

  function handlePoints() {
    return CM.visibleHandles(cropDispRect(), CM.shapeOf(state.kind))
  }

  function anchorForHandle(which) {
    const c = state.crop
    switch (which) {
      case 'nw': return { x: c.x + c.w, y: c.y + c.h }
      case 'ne': return { x: c.x, y: c.y + c.h }
      case 'se': return { x: c.x, y: c.y }
      case 'sw': return { x: c.x + c.w, y: c.y }
      // 边 handle：以对角方向的角为固定点（比例锁定下语义唯一且可预期）
      case 'n': return { x: c.x + c.w, y: c.y + c.h }
      case 's': return { x: c.x, y: c.y }
      case 'w': return { x: c.x + c.w, y: c.y }
      case 'e': return { x: c.x, y: c.y + c.h }
      default: return { x: c.x, y: c.y }
    }
  }

  function draw() {
    const w = canvasW()
    const h = canvasH()
    ctx.clearRect(0, 0, w, h)
    if (!state.bitmap) return

    const v = state.view
    ctx.save()
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.translate(v.offsetX, v.offsetY)
    ctx.scale(v.zoom, v.zoom)
    ctx.drawImage(state.bitmap, 0, 0)
    ctx.restore()

    const r = cropDispRect()
    const shape = CM.shapeOf(state.kind) // 每次现算，不在渲染层缓存
    const circle = CM.insetCircle(r)

    // 暗部：一次性 evenodd 填充（框外变暗）—— 方框 = 真实导出边界，保持逐字不变
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.rect(r.x, r.y, r.w, r.h)
    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    ctx.fill('evenodd')
    ctx.restore()

    // 圆形专属：圆与方框之间的四角再压一层浅色。
    // 四角**仍会被导出**（导出是整块方形），只是可能被主应用圆盘裁掉 —— 绝不能涂成暗色谎称"不导出"。
    if (shape === 'circle') {
      ctx.save()
      ctx.beginPath()
      ctx.rect(r.x, r.y, r.w, r.h)
      ctx.moveTo(circle.cx + circle.r, circle.cy) // 必须：rect() 后直接 arc() 会从当前点拉出连线，形成自交路径
      ctx.arc(circle.cx, circle.cy, circle.r, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0,0,0,0.20)'
      ctx.fill('evenodd')
      ctx.restore()
    }

    // 裁切框
    ctx.save()
    if (shape === 'circle') {
      // 真实导出边界（外接方框）：淡色 1px
      ctx.strokeStyle = 'rgba(77,141,255,0.35)'
      ctx.lineWidth = 1
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1)
      // 圆形安全区：2px 圆环
      ctx.strokeStyle = '#4d8dff'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(circle.cx, circle.cy, circle.r, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      ctx.strokeStyle = '#4d8dff'
      ctx.lineWidth = 1.5
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1)
    }

    // 参考线
    if (shape === 'circle') {
      // 两条精确直径线（正好触到四个切点手柄）
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(circle.cx - circle.r, circle.cy)
      ctx.lineTo(circle.cx + circle.r, circle.cy)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(circle.cx, circle.cy - circle.r)
      ctx.lineTo(circle.cx, circle.cy + circle.r)
      ctx.stroke()
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)'
      ctx.lineWidth = 1
      for (let i = 1; i <= 2; i++) {
        const gx = r.x + (r.w * i) / 3
        const gy = r.y + (r.h * i) / 3
        ctx.beginPath(); ctx.moveTo(gx, r.y); ctx.lineTo(gx, r.y + r.h); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(r.x, gy); ctx.lineTo(r.x + r.w, gy); ctx.stroke()
      }
    }

    // handle
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = '#4d8dff'
    ctx.lineWidth = 2
    if (shape === 'circle') {
      for (const [, px, py] of handlePoints()) {
        ctx.beginPath()
        ctx.arc(px, py, 5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    } else {
      for (const [, px, py] of handlePoints()) {
        ctx.beginPath()
        ctx.rect(px - 5, py - 5, 10, 10)
        ctx.fill()
        ctx.stroke()
      }
    }
    ctx.restore()

    el.cropInfo.textContent = `裁切 ${Math.round(state.crop.w)}×${Math.round(state.crop.h)} @ (${Math.round(state.crop.x)}, ${Math.round(state.crop.y)}) · ${(state.view.zoom * 100).toFixed(0)}%${shape === 'circle' ? ' · 圆形' : ''}`
  }

  // ------------------------------------------------------------ 预览

  // 预览直接绘制在可见画布上。编码仅在用户保存时发生。
  function paintPreview(container, canvas, fill, source) {
    const setState = value => {
      if (container.dataset.pv !== value) container.dataset.pv = value
    }
    if (!state.bitmap) {
      setState('empty')
      return
    }
    const { width, height } = canvas
    try {
      const context = canvas.getContext('2d')
      if (fill) {
        context.fillStyle = fill
        context.fillRect(0, 0, width, height)
      } else {
        context.clearRect(0, 0, width, height)
      }
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      if (source) {
        context.drawImage(source, 0, 0, width, height)
      } else {
        const c = state.crop
        context.drawImage(state.bitmap, c.x, c.y, c.w, c.h, 0, 0, width, height)
      }
      setState('ready')
    } catch (error) {
      setState('error')
      console.warn('预览绘制失败', error)
    }
  }

  function updatePreviews() {
    paintPreview(el.plateBig, el.plateBigImg)
    const plate = el.plateBig.dataset.pv === 'ready' ? el.plateBigImg : null
    paintPreview(el.plateSmall, el.plateSmallImg, null, plate)
    paintPreview(el.heroPreview, el.heroImg, '#fff')
    if (el.pvNote) {
      const tone = state.bitmap ? 'ready' : 'empty'
      if (el.pvNote.dataset.tone !== tone) el.pvNote.dataset.tone = tone
      const note = state.bitmap
        ? '已载入：' + (state.srcName || '当前图片') + ' · 导出仍为 512×512 方形 PNG（保留透明通道，不铺底）'
        : '未载入图片 · 选中院校后点「选择图片…」，或把图片拖进中间画布'
      if (el.pvNote.textContent !== note) el.pvNote.textContent = note
    }
  }

  function applyMaskStrength() {
    el.heroPreview.style.setProperty('--hero-mask-strength', String(state.maskStrength))
    const a = CM.maskAlphas(state.maskStrength)
    const pct = (v) => (v * 100).toFixed(1) + '%'
    el.maskVal.textContent = Math.round(state.maskStrength * 100) + '%'
    el.mlTop.textContent = `0% 处遮盖 ${pct(a.top)}`
    el.mlMid.textContent = `45% 处遮盖 ${pct(a.mid)}`
    el.mlBottom.textContent = `100% 处遮盖 ${pct(a.bottom)}`
  }

  function syncPreviewWidth() {
    const w = el.heroScaler.clientWidth || 360
    const scale = Math.min(1, w / state.previewWidth)
    el.heroPreview.style.width = state.previewWidth + 'px'
    el.heroPreview.style.transform = `scale(${scale})`
    el.heroScaler.style.height = Math.round(268 * scale) + 'px'
    el.widthVal.textContent = String(state.previewWidth)
  }

  // ------------------------------------------------------------ 交互

  function canvasPoint(e) {
    const rect = el.stage.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  function hitTest(p) {
    return CM.classifyHit(p, cropDispRect(), CM.shapeOf(state.kind))
  }

  const cursorFor = (which) =>
    ({
      nw: 'nwse-resize', se: 'nwse-resize',
      ne: 'nesw-resize', sw: 'nesw-resize',
      n: 'ns-resize', s: 'ns-resize',
      e: 'ew-resize', w: 'ew-resize'
    })[which] || 'default'

  function onPointerDown(e) {
    if (!state.bitmap || e.button !== 0) return
    const p = canvasPoint(e)
    const hit = hitTest(p)

    if (hit.type === 'move') {
      state.drag = { mode: 'move', startDisp: p, startCrop: { ...state.crop } }
    } else if (hit.type === 'handle') {
      state.drag = {
        mode: 'resize',
        which: hit.which,
        anchorSrc: anchorForHandle(hit.which)
      }
    } else {
      const startSrc = CM.dispToSrc(p, state.view)
      state.drag = { mode: 'draw', anchorSrc: startSrc }
    }
    el.stage.setPointerCapture(e.pointerId)
    e.preventDefault()
  }

  function onPointerMove(e) {
    if (!state.bitmap) return
    const p = canvasPoint(e)

    if (!state.drag) {
      const hit = hitTest(p)
      el.stage.style.cursor = hit.type === 'handle' ? cursorFor(hit.which) : hit.type === 'move' ? 'move' : 'crosshair'
      return
    }

    const d = state.drag
    if (d.mode === 'move') {
      const dx = (p.x - d.startDisp.x) / state.view.zoom
      const dy = (p.y - d.startDisp.y) / state.view.zoom
      state.crop = CM.clampCrop(
        { x: d.startCrop.x + dx, y: d.startCrop.y + dy, w: d.startCrop.w, h: d.startCrop.h },
        state.natW,
        state.natH
      )
    } else {
      const minSrc = Math.max(8, Math.round(Math.min(state.natW, state.natH) * 0.02))
      state.crop = CM.resizeCrop(
        d.anchorSrc,
        p,
        state.view,
        ratioOf(state.kind),
        minSrc,
        state.natW,
        state.natH
      )
    }
    requestDraw()
  }

  function onPointerUp(e) {
    if (!state.drag) return
    state.drag = null
    try { el.stage.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
  }

  function onWheel(e) {
    if (!state.bitmap) return
    e.preventDefault()
    const srcCx = state.crop.x + state.crop.w / 2
    const srcCy = state.crop.y + state.crop.h / 2
    const anchor = { x: state.view.offsetX + srcCx * state.view.zoom, y: state.view.offsetY + srcCy * state.view.zoom }
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
    const z = clamp(state.view.zoom * factor, state.fitZoom * 0.15, state.fitZoom * 12)
    state.view.zoom = z
    state.view.offsetX = anchor.x - srcCx * z
    state.view.offsetY = anchor.y - srcCy * z
    requestDraw()
  }

  function bindEvents() {
    el.stage.addEventListener('pointerdown', onPointerDown)
    el.stage.addEventListener('pointermove', onPointerMove)
    el.stage.addEventListener('pointerup', onPointerUp)
    el.stage.addEventListener('pointercancel', onPointerUp)
    el.stage.addEventListener('wheel', onWheel, { passive: false })
    el.stage.addEventListener('dragstart', (e) => e.preventDefault())

    el.kindSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn')
      if (!btn) return
      const kind = btn.dataset.kind
      if (kind === state.kind) return
      state.kind = kind
      for (const b of el.kindSeg.children) b.classList.toggle('is-active', b === btn)
      if (state.bitmap) {
        state.crop = CM.initialCrop(state.natW, state.natH, ratioOf(kind))
        zoomToCrop()
        requestDraw()
      }
      renderPhotoSeqOptions()
      updateSaveEnabled()
    })

    const chooser=document.createElement('input')
    chooser.type='file'
    chooser.accept='.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg'
    chooser.hidden=true
    document.body.append(chooser)
    chooser.addEventListener('change',()=>{
      const file=chooser.files[0]
      chooser.value=''
      void acceptImage(file)
    })
    chooser.addEventListener('cancel', () => { generation++ })
    el.btnPick.addEventListener('click', () => {
      generation++
      chooser.click()
    })

    el.btnReset.addEventListener('click', () => {
      if (!state.bitmap) return
      state.crop = CM.initialCrop(state.natW, state.natH, ratioOf(state.kind))
      zoomToCrop()
      requestDraw()
    })

    el.btnAutoCrop.addEventListener('click', runAutoCrop)

    // ★ 刷新 = 重读院校清单 + 重扫落盘图片
    //   院校清单每次都从主应用「生效库」现读，所以在这里补一次拉取即可自动发现
    //   主应用里新增的院校 / 切换专业后的新库。
    el.btnRefresh.addEventListener('click', async () => {
      try {
        const unis = await api.getUniversities()
        if (unis.length) state.unis = unis
      } catch {
        // 拉取失败时保留原有清单，不打断刷新
      }
      // 仅当「已选院校但该校已不在新清单里（例如切了专业）」才回落到第一所；
      // 若当前本就未选院校（selectedId 为 null），则不自动选，保持强制分步。
      if (state.selectedId && !state.unis.some((u) => u.id === state.selectedId)) {
        selectUni(state.unis[0].id)
      }
      await refreshStatus()
      setMsg(`已刷新（院校 ${state.unis.length} 所）`, 'ok')
    })

    el.btnOpenDir.addEventListener('click', async () => {
      const r = await api.openDir()
      if (!r.ok) setMsg('打开目录失败：' + (r.error || '未知错误'), 'err')
    })

    el.maskRange.addEventListener('input', () => {
      state.maskStrength = Number(el.maskRange.value) / 100
      applyMaskStrength()
      try { localStorage.setItem('cropper.mask', el.maskRange.value) } catch { /* ignore */ }
    })

    el.widthRange.addEventListener('input', () => {
      state.previewWidth = Number(el.widthRange.value)
      syncPreviewWidth()
      try { localStorage.setItem('cropper.width', el.widthRange.value) } catch { /* ignore */ }
    })

    el.btnSave.addEventListener('click', save)

    window.addEventListener('resize', () => {
      resizeCanvas()
      syncPreviewWidth()
      requestDraw()
    })

    // 拖拽取路径：Electron 33 已移除 File.path → 必须走 preload 暴露的 webUtils
    window.addEventListener('dragover', (e) => {
      e.preventDefault()
      el.dropHint.classList.add('is-over')
    })
    window.addEventListener('dragleave', (e) => {
      if (e.relatedTarget === null) el.dropHint.classList.remove('is-over')
    })
    window.addEventListener('drop', async (e) => {
      e.preventDefault()
      el.dropHint.classList.remove('is-over')
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
      await acceptImage(file)
    })

    // 记住上次设置
    try {
      const m = localStorage.getItem('cropper.mask')
      if (m) { el.maskRange.value = m; state.maskStrength = Number(m) / 100 }
      const w = localStorage.getItem('cropper.width')
      if (w) { el.widthRange.value = w; state.previewWidth = Number(w) }
    } catch { /* ignore */ }

    if (window.ResizeObserver) {
      new ResizeObserver(() => { resizeCanvas(); requestDraw() }).observe(el.stageWrap)
    }
    window.addEventListener('resize', syncPreviewWidth)
  }

  // ------------------------------------------------------------ 保存

  function updateSaveEnabled() {
    const hasUni = !!state.selectedId
    const hasImg = !!state.bitmap
    // ★ 强制分步：未选院校则禁用「选择图片…」入口，阻断后续所有操作。
    //   拖拽载入也在 drop handler 里做了同样的 selectedId 拦截，两条入口都堵住。
    el.btnPick.disabled = !hasUni
    el.btnPick.title = hasUni ? '' : '请先在左侧选择院校'
    // 无图时禁用「重置裁切框」
    el.btnReset.disabled = !hasImg
    el.btnSave.disabled = saving || !(hasImg && hasUni)
    // 禁用必须给出原因：只把按钮调淡说明不了「为什么点不动」
    const reason = saving ? '正在保存图片…' : !hasUni ? '先在左侧选一所院校' : !hasImg ? '载入一张图片后即可保存' : ''
    el.btnSave.title = reason
    if (el.saveReason) {
      el.saveReason.textContent = reason
      el.saveReason.hidden = !reason
    }
    // 「自动框选」仅在载入图片且处于校徽模式时可用（输出恒为 1:1，背景模式不适用）
    el.btnAutoCrop.disabled = !hasImg || state.kind !== 'emblem'
    updateSteps()
  }

  /* ------------------------------------------------------------------
   * 流程条状态同步（方案 C · 纯视觉引导）
   *
   * 重要：这里**只改CSS class，不改任何行为**——不拦截点击，不禁用按钮，
   * 允许用户任意顺序操作。流程条回答的是「我现在走到哪了」，
   * 而不是「我不许你做下一步」。
   *
   * 判定完全依据真实 state，与updateSaveEnabled() 同一数据源：
   *   第 1 步 成立：已选中院校（state.selectedId）
   *   第 2 步 成立：已载入图片（state.bitmap）
   *   第 3 步 成立：可保存（同 btnSave 的启用条件）
   * 「当前步」= 第一个尚未成立的步骤；三步都成立时停在第 3 步。
   */
  function updateSteps() {
    const done = [!!state.selectedId, !!state.bitmap, !!(state.bitmap && state.selectedId)]
    // 全部未成立 → 第 1 步；否则取第一个未成立项；全成立 → 第 3 步
    let current = done.findIndex((v) => !v)
    if (current === -1) current = 2

    for (const node of el.steps) {
      const i = Number(node.dataset.step) - 1
      // ★ 两个类互斥，绝不同时挂载。
      //   若同挂，样式表里 .is-current 定义在 .is-done 之后（同权重后者胜），
      //   就会把「当前步」渲染成绿色完成态 —— 初始态三步全灰即由此而来。
      //   靠 CSS 顺序兜底不够，这里从源头保证互斥。
const isCurrent = i === current
 node.classList.toggle('is-current', isCurrent)
      node.classList.toggle('is-done', !isCurrent && done[i])
      // ★ 流程条原先是纯视觉（只切 class），读屏完全感知不到进度。
      //   aria-current="step" 是 WAI-ARIA 对「当前步骤」的标准标记。
      if (isCurrent) node.setAttribute('aria-current', 'step')
      else node.removeAttribute('aria-current')
    }
    el.stepsNow.textContent = '当前：第 ' + (current + 1) + ' 步'
  }

  function setMsg(text, cls) {
    el.saveMsg.textContent = text || ''
    el.saveMsg.className = 'save-msg' + (cls ? ' ' + cls : '')
  }

  // ------------------------------------------------------------ 自动框选

  /** 从 ImageBitmap 提取完整 RGBA → Uint8Array（长度 width*height*4，供 AC.alphaFromImage 用）。 */
  function extractRgba(bitmap) {
    const cv = document.createElement('canvas')
    cv.width = bitmap.width
    cv.height = bitmap.height
    const c2 = cv.getContext('2d')
    c2.drawImage(bitmap, 0, 0)
    return c2.getImageData(0, 0, bitmap.width, bitmap.height).data
  }

  /**
   * 「自动框选」：不依赖 AI 抠图，从当前图快速框出校徽主体（透明通道 / 背景色检测，毫秒级）。
   * 唯一副作用是写 state.crop —— 画布 / 双预览 / 导出自动继承，无需额外同步。
   */
  function runAutoCrop() {
    if (!state.bitmap || state.kind !== 'emblem') return

    // 超大图保护：相机原图（如 6000×4000）getImageData 会一次性抽 ~96MB RGBA，
    // 先在离屏 canvas 降采样到长边 1024 再算掩膜，误差对「包围盒」无感。
    const MAX_EDGE = 1024
    let w = state.natW
    let h = state.natH
    let source = state.bitmap
    if (Math.max(w, h) > MAX_EDGE) {
      const scale = MAX_EDGE / Math.max(w, h)
      const dw = Math.max(1, Math.round(w * scale))
      const dh = Math.max(1, Math.round(h * scale))
      const cv = document.createElement('canvas')
      cv.width = dw
      cv.height = dh
      const c2 = cv.getContext('2d')
      c2.drawImage(state.bitmap, 0, 0, dw, dh)
      source = cv
      w = dw
      h = dh
    }

    const rgba = extractRgba(source)
    const alpha = AC.alphaFromImage(rgba, w, h, {})
    const crop = AC.autoCrop(alpha, w, h, {})

    // 掩膜全 0（纯色无主体）时 autoCrop 会退回「整图最大居中 1:1」，明确告知而非谎称成功
    let sawForeground = false
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] !== 0) { sawForeground = true; break }
    }

    // 把降采样坐标换算回 natural 坐标（scale 为 1 时等价于原坐标）
    const scaleBack = state.natW / w
    state.crop = {
      x: Math.round(crop.x * scaleBack),
      y: Math.round(crop.y * scaleBack),
      w: Math.round(crop.w * scaleBack),
      h: Math.round(crop.h * scaleBack)
    }
    zoomToCrop()
    requestDraw()

    if (sawForeground) {
      setMsg('已自动框选校徽，可拖手柄微调', 'ok')
    } else {
      setMsg('未能识别主体，已退回整图居中框选', 'warn')
    }
  }

  // A missing JPEG callback must not leave Save disabled indefinitely.
  // Both paths encode the same captured pixels. Only the winner reaches IPC.
  function encodeSnapshot(cv, o) {
    if (o.mime !== 'image/jpeg') {
      return new Promise(resolve => cv.toBlob(resolve, o.mime, o.quality))
    }
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (blob, error) => {
        if (settled) return
        settled = true
        clearTimeout(retry)
        clearTimeout(deadline)
        if (error) reject(error)
        else resolve(blob)
      }
      const deadline = setTimeout(() => finish(null, new Error('JPEG 编码超时，请重试')), 6000)
      const retry = setTimeout(async () => {
        if (settled || typeof OffscreenCanvas !== 'function') return
        try {
          const copy = new OffscreenCanvas(cv.width, cv.height)
          copy.getContext('2d').drawImage(cv, 0, 0)
          const blob = await copy.convertToBlob({ type: o.mime, quality: o.quality })
          if (blob.type === o.mime && blob.size > 0) finish(blob)
        } catch (error) {
          // The original encoder can still complete before the deadline.
          if (!settled) console.warn('JPEG 备用编码失败', error)
        }
      }, 1200)
      try {
        cv.toBlob(blob => finish(blob), o.mime, o.quality)
      } catch (error) {
        finish(null, error)
      }
    })
  }

  let saving = false
  async function save() {
    if (saving || !state.bitmap || !state.selectedId) return
    const { selectedId: id, kind } = state
    // Freeze the target before the asynchronous encoder yields to input.
    const seq = kind === 'photo' ? Number(el.photoSeq && el.photoSeq.value) || null : null
    saving = true
    const o = OUT[kind]
    el.btnSave.disabled = true
    setMsg('正在导出…')

    try {
      const cv = document.createElement('canvas')
      cv.width = o.w
      cv.height = o.h
      const c2 = cv.getContext('2d')
      if (o.fill) {
        // ★ 必须先铺白：否则透明像素会被 JPEG 编码成黑色
        c2.fillStyle = o.fill
        c2.fillRect(0, 0, o.w, o.h)
      }
      c2.imageSmoothingEnabled = true
      c2.imageSmoothingQuality = 'high'
      const c = state.crop
      c2.drawImage(state.bitmap, c.x, c.y, c.w, c.h, 0, 0, o.w, o.h)

      const blob = await encodeSnapshot(cv, o)
      if (!blob) throw new Error('编码失败')
      const data = await blob.arrayBuffer()

      // 背景支持同一院校多张：带上序号（校徽为单张，不带序号）
      const res = await api.saveCrop({ id, kind, ext: o.ext, seq, data })
      setMsg(
        `已保存 ${res.fileName}（${(res.bytes / 1024).toFixed(1)} KB）→ 回到主应用点「重新读取图片」即可生效；` +
          (kind === 'photo' ? '同一院校多张背景可用「刷新背景」逐张切换' : ''),
        'ok'
      )
      await refreshStatus()
    } catch (e) {
      setMsg('保存失败：' + e.message, 'err')
      console.error(e)
    } finally {
      saving = false
      updateSaveEnabled()
    }
  }

  // ------------------------------------------------------------ go

  window.addEventListener('DOMContentLoaded', init)
})()
