# 校训官方来源核验记录 · 2026-12-21

本轮只补 `motto`：逐校抓取学校官网的学校简介、学校章程、大学文化或校训释义页面，下载返回 HTTP 200 后再登记。没有据此推断英文名、主色、优势方向、排名或录取数据。每条被修改的院校记录都在 `notes` 追加了核验戳；同一学校出现在多个专业库时同步写入并在下方标明记录数。

| 学校 | 写入校训 | 官网证据 URL（HTTP 200） | 官网原文摘录 | 写入记录数 |
| --- | --- | --- | --- | --- |
| 河北工业大学 | 勤慎公忠 | https://www.hebut.edu.cn/gdgk/xxjj/index.htm | 秉承“勤慎公忠”校训精神 | 2 |
| 上海电力大学 | 爱国、勤学、务实、奋进 | https://www.shiep.edu.cn/about_suep/list.htm | 学校的校训是“爱国、勤学、务实、奋进” | 1 |
| 三峡大学 | 求索 | https://www.ctgu.edu.cn/xxgk2/dxzc.htm | 第八十二条 校训为“求索” | 1 |
| 广西大学 | 勤恳朴诚，厚学致新 | https://www.gxu.edu.cn/xdgl1/xxbs1.htm | 广西大学校训 / 校训释义：勤恳朴诚；厚学致新 | 2 |
| 福州大学 | 明德至诚，博学远志 | https://www.fzu.edu.cn/xxgk/xxzc.htm | 第一百一十六条 学校校训是“明德至诚，博学远志” | 3 |
| 华东理工大学 | 勤奋求实，励志明德 | https://www.ecust.edu.cn/2022/1012/c617a168667/page.htm | 逐步形成了“勤奋求实，励志明德”的校训 | 1 |
| 江南大学 | 笃学尚行，止于至善 | https://www.jiangnan.edu.cn/info/1906/11172.htm | 江南大学校训：笃学尚行 止于至善 | 2 |
| 西安理工大学 | 祖国、荣誉、责任 | https://www.xaut.edu.cn/xxgk/xxxf.htm | 校 训：祖国 荣誉 责任；“祖国、荣誉、责任” | 1 |
| 北京化工大学 | 宏德博学，化育天工 | https://www.buct.edu.cn/xx/list.htm | 校训释义：“宏德博学”“化育天工” | 1 |
| 浙江工业大学 | 厚德健行 | https://www.zjut.edu.cn/4471/list.htm | 秉承“厚德健行”的校训 | 2 |
| 南方科技大学 | 明德求是、日新自强 | https://www.sustech.edu.cn/zh/about.html | 践行“明德求是、日新自强”的校训精神 | 3 |
| 江苏大学 | 博学、求是、明德 | https://www.ujs.edu.cn/xxgk/xxgk.htm | 秉承“博学、求是、明德”校训 | 2 |
| 长春理工大学 | 明德、博学、求是、创新 | https://www.cust.edu.cn/xxgk2026/xxjj2026/index.htm | 在“明德、博学、求是、创新”的校训……引领下 | 1 |
| 沈阳工业大学 | 自强、笃行 | https://www.sut.edu.cn/info/1008/1503.htm | “自强、笃行”校训 | 1 |
| 青岛大学 | 明德，博学，守正，出奇 | https://www.qdu.edu.cn/xxgk/xhxx.htm | 青岛大学的校训：明德，博学，守正，出奇 | 2 |
| 燕山大学 | 厚德、博学、求是 | https://www.ysu.edu.cn/xxgk/xxzc1.htm | 第四十六条 校训为“厚德、博学、求是” | 3 |
| 武汉科技大学 | 厚德博学、崇实去浮 | https://www.wust.edu.cn/xxgk/xxjj.htm | 始终秉持“厚德博学、崇实去浮”的校训精神 | 1 |
| 东华大学 | 崇德博学，砺志尚实 | https://www.dhu.edu.cn/xxzc/list.htm | 第十条 学校的校训：崇德博学，砺志尚实 | 1 |
| 华侨大学 | 会通中外、并育德才 | https://www.hqu.edu.cn/whcc/xmxb.htm | 华侨大学校训：会通中外、并育德才 | 1 |
| 浙江理工大学 | 厚德致远、博学敦行 | https://www.zstu.edu.cn/xxgk/xxjj.htm | 践行“厚德致远、博学敦行”的校训精神 | 1 |
| 西安建筑科技大学 | 自强、笃实、求源、创新 | https://www.xauat.edu.cn/jdgk/xxjj.htm | 凝练了“自强、笃实、求源、创新”的校训 | 1 |
| 郑州大学 | 求是 担当 | https://www.zzu.edu.cn/xxgk/xxjj.htm | 以“求是 担当”校训 | 1 |
| 石家庄铁道大学 | 慎思明辨、知行合一 | https://www.stdu.edu.cn/index.php/about/xxjj.html | 形成了“慎思明辨、知行合一”的校训 | 1 |

## 汇总与明确未补

- 本轮写入校训的院校记录：35 条，覆盖 23 所学校；加上第一轮已写入的华北电力大学，共 24 所学校。
- 东北电力大学、天津工业大学、青岛理工大学：本次抓到的官网首页/学校概况/文化栏目或学校简介页面中没有可核实的校训原文，保持 `motto: null`，不根据记忆或第三方资料补写。

## 相关产物

- 本记录与数据写入由 `scripts/verify-mottos-20261221.mjs` 生成；首轮链接/英文名/华北电力校训见 `docs/data-verification-20261221.md`。
- 缺口清单：`node scripts/audit-data-gaps.mjs`。
