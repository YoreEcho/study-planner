# 官方来源核验记录 · 2026-12-21

本次只登记能在学校官网直接看到的院校身份字段。没有新增或推断录取数据、排名、优势方向、主色或其它未核实字段。以下逐个 URL 均在 2026-12-21 抓取并返回 HTTP 200；页面标题以抓取时为准。数据文件里对应的院校 `notes` 也追加了核验戳。

| 学校 | 官方 URL（HTTP 200） | 页面标题 | 本次补入 | 证据页面 / 备注 |
| --- | --- | --- | --- | --- |
| 华北电力大学 | https://www.ncepu.edu.cn/ | 华北电力大学 | 学校官网链接；校训 团结、勤奋、求实、创新 | https://www.ncepu.edu.cn/xxgk/xxjj/index.htm（“校训：团结、勤奋、求实、创新”） |
| 河北工业大学 | https://www.hebut.edu.cn/ | 河北工业大学 | 学校官网链接 | 官网首页 |
| 上海电力大学 | https://www.shiep.edu.cn/ | 上海电力大学 Shanghai University of Electric Power | 学校官网链接；英文名 Shanghai University of Electric Power | 官网首页 |
| 东北电力大学 | https://www.neepu.edu.cn/ | 东北电力大学 | 学校官网链接 | 官网首页 |
| 三峡大学 | https://www.ctgu.edu.cn/ | 三峡大学 | 学校官网链接 | 官网首页 |
| 广西大学 | https://www.gxu.edu.cn/ | 广西大学 | 学校官网链接 | 官网首页 |
| 福州大学 | https://www.fzu.edu.cn/ | 福州大学 | 学校官网链接 | 官网首页 |
| 华东理工大学 | https://www.ecust.edu.cn/ | 华东理工大学 | 学校官网链接 | 官网首页 |
| 江南大学 | https://www.jiangnan.edu.cn/ | 江南大学主页 | 学校官网链接 | 官网首页 |
| 西安理工大学 | https://www.xaut.edu.cn/ | 欢迎访问西安理工大学 | 学校官网链接 | 官网首页 |
| 北京化工大学 | https://www.buct.edu.cn/main.htm | 北京化工大学 | 学校官网链接 | 官网首页 |
| 浙江工业大学 | https://www.zjut.edu.cn/ | 浙江工业大学 | 学校官网链接 | 官网首页 |
| 南方科技大学 | https://www.sustech.edu.cn/ | 南方科技大学 | 学校官网链接 | 官网首页 |
| 江苏大学 | https://www.ujs.edu.cn/ | 江苏大学欢迎您！ | 学校官网链接 | 官网首页 |
| 长春理工大学 | https://www.cust.edu.cn/ | 长春理工大学 | 学校官网链接 | 官网首页 |
| 沈阳工业大学 | https://www.sut.edu.cn/ | 沈阳工业大学官方网站 | 学校官网链接 | 官网首页 |
| 青岛大学 | https://www.qdu.edu.cn/ | 青岛大学 QINGDAO UNIVERSITY | 学校官网链接；英文名 Qingdao University | 官网首页 |
| 燕山大学 | https://www.ysu.edu.cn/ | 燕山大学 | 学校官网链接 | 官网首页 |
| 武汉科技大学 | https://www.wust.edu.cn/ | 武汉科技大学 | 学校官网链接 | 官网首页 |
| 东华大学 | https://www.dhu.edu.cn/ | 东华大学 | 学校官网链接 | 官网首页 |
| 华侨大学 | https://www.hqu.edu.cn/ | 华侨大学 | 学校官网链接 | 官网首页 |
| 天津工业大学 | https://www.tiangong.edu.cn/ | 天津工业大学 | 学校官网链接 | 官网首页 |
| 浙江理工大学 | https://www.zstu.edu.cn/ | 浙江理工大学 | 学校官网链接 | 官网首页 |
| 西安建筑科技大学 | https://www.xauat.edu.cn/ | 西安建筑科技大学 | 学校官网链接 | 官网首页 |
| 青岛理工大学 | https://www.qut.edu.cn/ | 青岛理工大学 | 学校官网链接 | 官网首页 |
| 郑州大学 | https://www.zzu.edu.cn/ | 郑州大学 | 学校官网链接 | 官网首页 |
| 石家庄铁道大学 | https://www.stdu.edu.cn/ | 石家庄铁道大学 | 学校官网链接 | 官网首页 |

## 操作影响汇总

- 本次补入学校官网链接的院校记录：41 条（对应 27 所学校）。
- 本次补入英文名的院校记录：3 条。
- 本次补入校训的院校记录：3 条。

## 明确未补的字段

- 哈尔滨理工大学、兰州理工大学：官网在本次抓取中超时 / 返回 HTTP 412，未写入链接。
- 中国人民解放军海军工程大学、海军大连舰艇学院：未找到可核实的公开学校官网，保持 `links: []`。
- 学校主色、软科名次、QS、学科评估、优势方向、前言/简介等未在本次核验范围内，不因确认官网而补写或推断。
- 英文名仅补齐在官网首页标题中直接出现的上海电力大学、青岛大学两校；其余仍保持 `null`，避免用非官方译名填充。

## 产物

- 本记录由 `scripts/verify-official-links-20261221.mjs` 根据同一批 HTTP 200 抓取结果生成，数据文件的修改也由该脚本落盘。
- 缺口清单以更新后的数据重新生成：`node scripts/audit-data-gaps.mjs`。
