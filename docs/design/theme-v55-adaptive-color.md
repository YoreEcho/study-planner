# V5.5 明暗主题与自适应配色（方案 A）

> 范围：这轮只改主题系统与界面颜色，不改业务数据和事件写入逻辑；所有改动仍留在本地工作区，未 commit、未 push。浅色主题保持原有院校配色，深色采用用户确认的方案 A。

## 1. 用户确认的方向

- **显示模式**：浅色 / 深色 / 跟随系统，默认浅色；旧 `ui-prefs.json` 无 `themeMode` 时回落为浅色，不报错。
- **方案 A（深色）**：中性深石墨底，由当前院校主色轻染约 6%–8% 的色相，不是纯黑也不是“更暗的学校蓝/紫”；卡片比底抬一层灰；院校色只用于选中、焦点、图标、细线和小面积光晕。标题栏与 Hero 使用中性深色玻璃为主，按钮文字按对比度自动选深/浅。极端色保留色相并提高到可读。
- **独立维度**：显示模式与「跟随今日院校 / 固定色卡」相互独立；无论浅色还是深色，品牌色仍来自 `resolveEffectiveBrand`。
- 浅色主题不改变原有视觉方向，同时修复了审计发现的浅色对比度问题。

## 2. 数据流与同步

1. **偏好**：`src/types.ts` 的 `UiPrefs.themeMode: 'light' | 'dark' | 'system'`；`electron/uiPrefs.ts` 的 `normalizeUiPrefs` 调用 `normalizeThemeMode`，非法值回落 `light`。`electron/ipc.ts` 的 `ui:setPrefs` 写入偏好后，把系统主题源设为 `nativeTheme.themeSource = next.themeMode`。
2. **系统信号**：`electron/main.ts` 启动时读取 `uiPrefs`，先设置 `nativeTheme.themeSource`，再用 `resolveThemeMode` 选择启动背景色（避免首帧白闪）。`electron/ipc.ts` 监听 `nativeTheme.on('updated', broadcastSystemTheme)`，通过 `theme:changed` 向主窗口与已存在的挂件广播 `nativeTheme.shouldUseDarkColors`；`theme:getSystem` 供首次挂载获取初值。Windows 上仅监听渲染层 `matchMedia` 可能不随 `themeSource` 改变，因此以主进程信号为准，`matchMedia` 只作兜底。
3. **渲染层**：`src/ipc.ts` 暴露类型化的 `themeGetSystem` / `onSystemThemeChanged`；`electron/preload.ts` 白名单加入两个通道。`src/App.tsx` 与 `src/widgetV53.tsx` 都订阅主进程信号，并用 `resolveThemeMode(prefs.themeMode, systemDark)` 合成实际明暗，再通过 `applyThemeAttribute` 写 `document.documentElement.dataset.theme` 与 `style.colorScheme`。
4. **入口**：
   - 设置 → 外观 → 显示模式：`role="radiogroup"` 的三个 `data-theme-choice` 按钮，选择后保存 `ui-prefs`；提示“主界面与桌面挂件同步切换；配色仍跟随所选的院校主题色”。
   - 标题栏月亮/太阳按钮：调用 `nextThemeMode` 按**实际生效外观**取反（`system` 下也会退出跟随，落为明确的 light/dark），保存偏好并通知主窗口，随后广播到挂件。
5. **文件**：`src/lib/themeMode.ts`（纯函数：`normalizeThemeMode` / `resolveThemeMode` / `nextThemeMode` / `applyThemeAttribute`）、`electron/main.ts`、`electron/ipc.ts`、`electron/preload.ts`、`src/ipc.ts`、`src/App.tsx`、`src/widgetV53.tsx`、`src/components/SettingsView.tsx`。

## 3. 深色自适应配色

- 核心模块：`src/theme/darkPalette.ts`，纯函数 `deriveDarkPalette(brand: ResolvedBrand): DarkPalette`。
- **底色**：`DARK_BASE = #090D14`；`bg = mix(DARK_BASE, primary, 7.5%)`；`surface = mix(bg, white, 5.5%)`；`raised = mix(bg, white, 9%)`；`inset` 向深压 32%；`titlebar = mix(bg, primary, 7.5%)`（几乎中性）；`deep` 14% 用于 Hero 遮罩。
- **文字**：`DARK_INK #EEF2F8`、`DARK_INK_2 #C9D2DF`、`DARK_MUTED #97A3B6`；测试断言主/次文字对底 ≥7:1，弱文字对 raised ≥4.5:1。
- **强调色**：`readableAccent(hex, background, minContrast)` 保色相、饱和度上限 0.60、只提高亮度直到达标；`accent/accent2/accentAlt` 对 `raised` ≥4.8:1；`onTint*` 对 tint 底 ≥4.6:1；`onAccent*` 在深字 `#081018` 与白字间选对比更高者，均 ≥4.5:1。`DARK_WARN_COLOR #F2B56B` 保持考试语义色不随院校色变化。
- **注入**：`src/theme/brand.ts` 的 `applyBrandTheme(brand, mode='light')` 与 `createAppTheme(brand, mode='light')`；深色时由 `deriveDarkPalette` 写 `--dm-*` 等变量与 MUI 调色板。浅色仍走原有 `brand.primary/secondary/accent` 与 `brand.tint`。
- **组件覆盖**：`src/theme/modes.css` 以 `html[data-theme="dark"]` 覆盖 v3/apple 中硬编码的浅色；颜色尽量引用 `var(--dm-*)` / 通用 token。`src/main.tsx` 引入该文件。

## 4. 浅色对比修复（来自 deep-light 审计）

以下为真实低对比问题（已修改并加回归测试 `tests/ui/light-contrast.test.ts`）：

| 位置 | 原状态 | 修复 |
| --- | --- | --- |
| 警告文字 `--warn-fg` | `#B9770E`：白底 3.68、灰底 3.09、warn 底 3.40 | `#965600`：白底 5.79、`#EBEBED` 4.86、警告浅底 ≥5.1；同步 `qa-design-tokens` 断言 |
| `.badge.warn` | 使用 `var(--warn)`（#E0852B） | 改 `var(--warn-fg)` |
| `.credit` 课程学分徽标 | 半透明深底上白字，对浅背景可读性不稳 | 背景加深至 `rgba(20,10,26,0.64)`；`.credit.dark` `rgba(31,36,48,0.72)` |
| 正在上课/高亮日程行 | 标题与备注用 `--muted` 在品牌浅底上约 4.22 | 改用 `var(--ink-2)` |
| 课表表头日期/时间 `.dt` / `.pt` | `--muted` 在灰色网格上 3.31 | `var(--ink-2)`（约 7.1） |
| 表中“第 N 周” `.wk` | 硬编码 `#C87A12` 在浅粉/浅紫/浅蓝格上 2.83–2.99 | `var(--warn-fg)`，≥5.0 |
| 设置侧栏底部、分组标题与非选中计数、面板行尾 `›` | `--muted` 在浅灰/浅底上 ≈4.2 | `var(--ink-2)`；保留当前选中项计数色 |
| 设置院校缺失提示 `.uni-missing` | 橙色在白底偏淡 | 浅/深均用 `var(--warn-fg)` |
| 深色旧 `--warn` 混用 | 部分组件用 `--warn` 当文字色 | `.badge { color: inherit }` 等深色覆盖统一改用 `--warn-fg` |

## 5. 验证记录

### 自动化命令

- `npm run typecheck`：通过（2026-12-21 11:53 再跑一次）。
- `npm test`：**118 files / 2583 tests 全部通过**（2026-12-21 11:52；修复 `tests/electron-stub.ts` 中缺失的 `nativeTheme.on` 后重新全量运行）。
- `npm run build`：通过（2026-12-21 11:53；Vite `dist/assets/index-*.css` 107.71 kB，主/挂载包生成正常）。

### 主题系统回归（自动测试）

- `tests/ui/dark-palette.test.ts`：多院校主色（含极端饱和度/亮度）下，底与抬升层对比 >1.05；accent 对 raised ≥4.8；tint 文字 ≥4.6；onAccent ≥4.5；断言 MUI 调色板消费 `deriveDarkPalette`。
- `tests/ui/theme-system-sync.test.ts`：8 个用例覆盖 `normalizeThemeMode` / `resolveThemeMode` / `nextThemeMode` / `applyThemeAttribute`，以及主进程 `theme:getSystem`、`theme:changed` 白名单、类型化封装、主窗口/挂件订阅和初值。
- `tests/ui/light-contrast.test.ts`：5 个用例；`qa-design-tokens.test.ts` 同步语义色。
- 其余主题相关：`brand-contrast.test.ts`、`theme-brand-sync.test.ts`、`theme.test.ts`、`theme-image-policy.test.ts`、`reminder-theme.test.ts`、`theme-typography.test.ts`、`widget-accent.test.ts`、`qa-v2-theme.test.ts` 等，全部纳入全量通过结果。

### 真实 Electron 探针（本地临时 profile，应用真实几何与 CSS）

1. **明暗切换 & 双窗口同步**（`probe-v55-theme.cjs` → `out-v55-theme/theme-result.json`）：
   - 初始浅色 → 标题栏切换深色 → 重启后保持深色 → 设置切换浅色 → 跟随系统（OS 浅色）→ 模拟系统深色 → 模拟系统浅色。
   - 7 个步骤中主窗口与挂件的 `data-theme` 均一致；`errors: []`。探针中挂件浅色对比告警来自把透明挂件默认叠在深底（初始 `rgb(12,19,31)`）上的估算误差，真实挂件为半透明白色玻璃；深色步骤 0 问题，浅色挂件截图正常。
2. **深色逐页/逐状态审计**（`probe-v55-deep2.cjs` → `out-v55-deep/deep-result.json`）：
   - 基于结构检查与可见文本对比度计算，覆盖主界面今日/课表、前沿/专注/侧栏、新建计划对话框、设置 7 页（含滚动到底）、专业弹窗（打开、搜索 `081`、空搜索结果 `zzzz`）、滚轮弹层；`collected.issues` 为 **0**，`errors` 为 **0**。
   - `lights` 3 项是探测脚本标记的已知浅色底元素（校徽承托白底、MUI Switch thumb、皮肤预览浅色卡），属于有意设计，非文字对比失败；`gradients` 12 项为 Hero/品牌渐变上的审计条目，已按排除/人工判定。
3. **浅色深审计**（`probe-v55-deep-light.cjs` → `out-v55-deep-light/deep-result.json`）：
   - 修复前 58 条；修复后剩 **18 条**，全部 `img:true`（Hero 校园图上的白字、皮肤预览渐变卡）属于审计器无法理解图像背景的误报，`img:false` 为 **0**，`errors` 为 **0**。
   - 逐页实拍：主界面（顶部/底部滚动）、7 个设置页、专业弹窗（搜索/空结果）、滚轮弹层、侧栏前沿/专注等，与深色同一场景矩阵。

### 截图

- 深色外观：`docs/screenshots/theme-v55/dark-main-today.png`、`dark-timetable.png`、`dark-settings-appearance.png`、`dark-widget.png`
- 浅色外观：`docs/screenshots/theme-v55/light-main-today.png`、`light-widget.png`
- 最新构建重启后的本机实际窗口：`docs/screenshots/theme-v55/live-main.png`、`live-widget.png`（2026-12-21 12:05，主窗口与桌面挂件均正常打开、可响应）。
- 这轮仍为本地验证，未进行 commit / push；待用户确认后再一起提交。

## 6. 边界与未覆盖项

- 上述对比度数据来自 DOM 计算与截图像素抽样；不能替代所有硬件、系统高对比度、强制颜色和各 DPI 下的逐一人工验收。本轮未声称完成 Windows 高对比度/强制颜色专项验收。
- 背景图上的白字（Hero、皮肤预览）不参与文字对比自动化判定，它们依赖图片遮罩与渐变保证；如后续增加更复杂背景，仍需人工看图确认。
- 「更多来源、更多院校数据补齐」属于 V5.2/V5.3 的数据工作，与本主题改造相互独立；数据核验进度见 `docs/data-verification-20261221*.md` 与缺口清单。
