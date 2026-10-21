/**
 * 测试隔离根 helper（2026-10-21 新增）
 * ------------------------------------------------------------
 * 背景：本文件针对一个**已真实发生并吞掉整轮全量测试**的缺陷。
 *
 *   历史写法是各测试文件顶部直接写：
 *     process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-xxx'
 *   POSIX 风格的 `/tmp/...` 在 Windows 上会被解析成**当前盘符根下的 \tmp**
 *   （本机是 D:\tmp），于是测试产物既不在 os.tmpdir()（系统临时目录）内，
 *   又往盘根堆垃圾。
 *
 *   直接后果一：批量删除守卫只对「系统临时目录内的路径」放行，
 *   每删一个测试文件都要消耗一次额度，累计 50 个就整轮拒绝，
 *   表现为几十个与被测代码毫无关系的 `[safe-delete]...` 失败，
 *   极易被误判成代码回归（且额度若在会话早期被别的操作用掉，就无法稳定复现）。
 *
 *   直接后果二（更隐蔽）：部分测试**自己**用
 *     path.join(process.env.STUDY_PLANNER_TEST_ROOT!, 'public')
 *   拼出目录并往里放夹具，期望被测代码（走 stub 的 getAppPath()）能命中。
 *   一旦只在 stub 内部做路径换算而 env 值保持原样，
 *   夹具与被测代码的查找路径就会**分裂到两个盘**，
 *   被测代码静默退化到回退分支——测试依然全绿，但测的已不是原来那条路径。
 *
 * 因此修法必须是：让 **env 变量本身就持有系统临时目录下的绝对路径**，
 * 而不是在 stub 里偷偷换算。stub 与测试自行拼装的路径由此共享同一个真相，
 * 全链路一致，不存在分裂。
 *
 * 用法（必须在 import 被测模块之前调用，store 在构造时就读 app.getPath）：
 *   const ROOT = setTestRoot('v4-rotation-gate')
 */
import os from 'node:os'
import path from 'node:path'

/**
 * 设置并返回本测试文件独占的隔离根，位于系统临时目录下。
 * @param name 隔离根短名；最终目录 = os.tmpdir()/study-planner-test-<name>
 */
export function setTestRoot(name: string): string {
  const root = path.join(os.tmpdir(), `study-planner-test-${name}`)
  process.env.STUDY_PLANNER_TEST_ROOT = root
  return root
}
