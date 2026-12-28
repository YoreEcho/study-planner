# 院校身份字段核校记录（2026-12-23）

范围：九个学科种子库 `public/universities-{0802,0808,0810,0811,0812,0814,0816,0839,1401}.json`
（每库 35 所、合计 315 条、去重后 101 所院校）；以及渲染层英文简称表 `src/data/universityAbbr.ts`。

口径：`fieldNotes.motto` ——「仅记录学校官方现行校训；无官方校训者填 null」。
英文名取学校官方英文名；英文简称取学校官方缩写 / 英文品牌。

## 一、结果总览

| 字段 | 写盘前 | 写盘后 |
|---|---|---|
| `enName` | 17 所全缺、1 所（ecust）部分库缺 → 共 20 条 null | 101 所 315 条全部非空、跨库一致 |
| `motto` | 18 所全缺、4 所（cqu/njupt/ecust 部分库缺，szu 两种写法） | 100 所非空且跨库一致；**仅 `pku`（北京大学）保持 `null`**（见 §三） |
| 英文简称 | 表 63 条，其中 57 个对应当前院校、6 个为已退库历史条目；当前院校缺 44 个 | 新增 44 条 → 107 条（当前 101 所全部有显式登记 + 6 条历史保留） |

元信息：发生字段变化的 8 个库（除 0839 外）均 `libRevision` +1、`version` 的 `rN` 同步 +1、
`updatedAt` 置为 `2026-12-23`、`revision` 追加本批说明；0839 无字段变化故不递增。
递增 `libRevision` 是为了让已安装用户的库在下次读取时走 `electron/store.ts` 的
`migrateLibraryFromSeedIfNewer` 种子升级通道拿到补齐后的字段（`readUniversityLibrary` → 比较版本 → 整库覆盖并保留 userAdded、重算 rotation）。

## 二、补齐 / 统一后的官方英文名（18 所）

来源：各校官网英文站、官方章程英文名条。表中同时列出最终写入值。

| id | 学校 | enName |
|---|---|---|
| ysu | 燕山大学 | Yanshan University |
| zstu | 浙江理工大学 | Zhejiang Sci-Tech University |
| ujs | 江苏大学 | Jiangsu University |
| zjut | 浙江工业大学 | Zhejiang University of Technology |
| ncepu | 华北电力大学 | North China Electric Power University |
| neepu | 东北电力大学 | Northeast Electric Power University |
| hebut | 河北工业大学 | Hebei University of Technology |
| hrbust | 哈尔滨理工大学 | Harbin University of Science and Technology |
| ctgu | 三峡大学 | China Three Gorges University |
| sut | 沈阳工业大学 | Shenyang University of Technology |
| ecust | 华东理工大学 | East China University of Science and Technology（统一补齐） |
| jiangnan | 江南大学 | Jiangnan University |
| qtech | 青岛理工大学 | Qingdao University of Technology |
| xauat | 西安建筑科技大学 | Xi'an University of Architecture and Technology |
| gxu | 广西大学 | Guangxi University |
| fzu | 福州大学 | Fuzhou University |
| sttdu | 石家庄铁道大学 | Shijiazhuang Tiedao University |
| sustech | 南方科技大学 | Southern University of Science and Technology |

其余 83 所写盘前已有非空英文名，本次未改动。

## 三、校训补齐 / 统一与「北京大学保持 null」的说明

### 3.1 本次写入 / 统一的 22 所

| id | 学校 | 现行校训（写入值） | 依据 |
|---|---|---|---|
| cqu | 重庆大学 | 耐劳苦，尚俭朴，勤学业，爱国家 | 重庆大学官网（5 个库原有此值，3 个库缺，统一补齐） |
| hfut | 合肥工业大学 | 厚德、笃学、崇实、尚新 | [官方章程](https://www.hfut.edu.cn/xxgk/xxzc.htm) 第七条 |
| gdut | 广东工业大学 | 团结、勤奋、求是、创新 | [校徽校训校歌](https://www.gdut.cn/xxgk/xhxxxg.htm) |
| neepu | 东北电力大学 | 勤奋、严谨、求实、创新 | [校方思政网引校训](https://sxjy.neepu.edu.cn/info/1048/3719.htm)；校章 PDF |
| hrbust | 哈尔滨理工大学 | 知行统一 博厚悠远 | [校训页](https://www.hrbust.edu.cn/info/1378/12121.htm)（校训图片题字；通行写法为空格分隔） |
| csust | 长沙理工大学 | 博学、力行、守正、拓新 | [官方章程](https://www.csust.edu.cn/xxgk/xxzc.htm) 第九十三条 |
| tyut | 太原理工大学 | 求实、创新 | [学校概况](https://www.tyut.edu.cn/xxgk1.htm)「秉承“求实、创新”的校训」 |
| ahu | 安徽大学 | 至诚至坚，博学笃行 | [校训页](https://www.ahu.edu.cn/149/)（页面以「至诚 至坚 博学 笃行」分字排版，此处按通行标点连写） |
| njupt | 南京邮电大学 | 厚德 弘毅 求是 笃行 | 校方通行写法；写盘前 3 库有值、2 库为 null，统一为既有非空值 |
| cuhksz | 香港中文大学（深圳） | 博文约礼 | 学校官方招生页 |
| ecust | 华东理工大学 | 勤奋求实，励志明德 | 写盘前 6 库有值、1 库为 null，统一为既有非空值；[部委章程公开页](http://www.moe.gov.cn/srcsite/A02/zfs_gdxxzc/201503/t20150317_189403.html) |
| szu | 深圳大学 | 自立、自律、自强 | 写盘前两种写法（空格 / 顿号），统一为顿号写法（4 库采用，其余库一致） |
| qtech | 青岛理工大学 | 严谨、勤奋、求实、创新 | [官方英文页 Motto&Spirit](http://english.qut.edu.cn/About_QUT/Motto_Spirit.htm)（Preciseness Diligence Integrity Innovation）；注意「百折不挠 刚毅厚重 勇承重载」是 QUT Spirit 不是校训 |
| cqjtu | 重庆交通大学 | 明德行远，交通天下 | [学校历史 / 校训](https://www.cqjtu.edu.cn/xxgk/lnsb.htm) |
| sdau | 山东建筑大学 | 厚德博学 筑基建业 | [校训释义页](https://www.sdjzu.edu.cn/aboutus/jdbs.htm)（id `sdau` 为旧称，**不是**山东农业大学；官方页面校训原文空格分隔） |
| glut | 桂林理工大学 | 厚德笃学 惟实励新 | [学校标识页](https://glut.edu.cn/xxgk/xxbs.htm)「校训：厚德笃学 惟实励新」 |
| cdut | 成都理工大学 | 穷究于理，成就于工 | [四川省教育厅介绍](http://edu.sc.gov.cn/scedu/c100495/2015/1/13/839b587a175041e2bef45f493b5e5fb0.shtml) |
| gzu | 贵州大学 | 明德至善，博学笃行 | [标识校训页](https://www.gzu.edu.cn/24/list.htm) |
| kmust | 昆明理工大学 | 明德任责，致知力行 | [校训碑刻页](https://www.kmust.edu.cn/xywh/sbkg.htm) |
| lntu | 辽宁工程技术大学 | 诚朴求是，博学笃行 | [官方校训页](https://www.lntu.edu.cn/info/1268/8144.htm) |
| nanjing-tech | 南京工业大学 | 明德、厚学、沉毅、笃行 | [学校简介](https://www.njtech.edu.cn/xxgk/xxjj.htm) |
| njfu | 南京林业大学 | 诚朴雄伟，树木树人 | [官方校训启用文](https://www.njfu.edu.cn/nlgk/xxzc/20261108/i366505.html)「我校启用校训“诚朴雄伟，树木树人”」 |

### 3.2 北京大学（pku）为什么保持 null

- 北京大学官方校史馆专文[《北大校训》](https://www.xsg.pku.edu.cn/details/1563.html)本身在讨论北大并无经正式确立的校训；
  常见的「爱国 进步 民主 科学」是五四新文化运动的精神 / 校风表述，并非官方认定的“校训”。
- 按库内 `fieldNotes.motto` 的既定口径（「仅记录学校官方现行校训；无官方校训者填 null」），
  `pku` 的 `motto` 保持 `null`，没有用通行口号冒充官方校训。若用户希望放宽口径（例如以「常用校风表述」收录），
  需要另行确认后追加。
- 其他学校写盘前已有的非空 motto 本次全部保留未改（仅 §3.1 列出的 22 所被写入或统一）。

## 四、英文简称（`src/data/universityAbbr.ts` 新增 44 条）

原表 63 条；新增后共 107 条（101 条对应当前 9 库全部院校 + 6 条历史条目 nudt/ucas/ruc/upc/plsie/xust 保留不删）。

### 4.1 依据等级 A：学校官方章程明文 / 官方英文站 / 官方英文校名页

| id | 简称 | 依据（摘要） |
|---|---|---|
| nwpu | NPU | [学校章程](https://xxgk.nwpu.edu.cn/info/1051/1951.htm)（英文缩写 NPU） |
| ysu | YSU | [官方英文站](https://english.ysu.edu.cn/) 使用 YSU |
| zstu | ZSTU | 官网英文标题 ZSTU / E-ZSTU（浙江理工大学） |
| ujs | JSU | 江苏大学章程：英文名 Jiangsu University，缩写 JSU（**不是 UJS**） |
| zjut | ZJUT | 浙江工业大学章程：简称 ZJUT |
| ncepu | NCEPU | [华北电力大学章程](https://www.ncepu.edu.cn/xxgk/xxzc/index.htm) |
| heu | HEU | [哈尔滨工程大学章程](https://www.hrbeu.edu.cn/xxgk/dxzc.htm) |
| hfut | HFUT | 合肥工业大学官方章程 |
| gdut | GDUT | 广东工业大学官方章程 / 官网 |
| ustb | USTB | 北京科技大学官方章程 |
| bjut | BJUT | 北京工业大学官方章程 |
| hebut | HEBUT | 河北工业大学官方章程 |
| hrbust | HUST | 哈尔滨理工大学官方章程（**官方即 HUST**，见 §五） |
| shiep | SUEP | 上海电力大学官方章程 PDF：缩写 SUEP |
| csust | CSUST | [长沙理工大学章程](https://www.csust.edu.cn/xxgk/xxzc.htm) |
| ctgu | CTGU | 三峡大学官方 |
| tyut | TYUT | 太原理工大学官方 |
| sut | SUT | [学校章程 / 新闻网](https://xkxw.sut.edu.cn/info/1331/2471.htm)：缩写 SUT |
| ahu | AHU | [安徽大学章程](https://www.ahu.edu.cn/2023/1117/c15046a322681/page.htm) |
| cuc | CUC | [中国传媒大学章程](http://www.moe.gov.cn/srcsite/A02/zfs_gdxxzc/201506/t20150630_191860.html) |
| ecust | ECUST | [华东理工大学章程](http://www.moe.gov.cn/srcsite/A02/zfs_gdxxzc/201503/t20150317_189403.html) |
| ecjtu | ECJTU | [华东交通大学章程 PDF](https://www.ecjtu.edu.cn/huadongjiaotongdaxuezhangcheng20211029.pdf) |
| jiangnan | JU | [江南大学英文站](https://english.jiangnan.edu.cn/) 使用 JU（brand 口径，不取 JNU） |
| qtech | QUT | 青岛理工大学官方章程：英文缩写 QUT |
| xauat | XAUAT | [西安建筑科技大学章程](https://www.xauat.edu.cn/jdgk/dxzc.htm) |
| gxu | GXU | [广西大学章程 PDF](https://www.gxu.edu.cn/__local/F/41/9C/0CAFEF4BC2071953A8817B8204C_C146738C_5ECA6.pdf) |
| fzu | FZU | [福州大学章程](https://www.fzu.edu.cn/info/1041/3746.htm) |
| cqjtu | CQJTU | [重庆市政府英文站](http://english.cq.gov.cn/services/studyinchongqing/Schools/202606/t20260612_15750278.html) 学校条目 |
| gzu | GZU | [贵州大学英文站](https://www.gzu.edu.cn/en/11028/list.htm) 使用 GZU |
| kmust | KUST | [昆明理工大学章程](https://xxgk.kust.edu.cn/info/1070/1147.htm)：英文缩写 KUST（**不是 KMUST**） |
| lntu | LNTU | 辽宁工程技术大学官方 |
| nanjing-tech | NJTech | [南京工业大学英文站](https://en.njtech.edu.cn/) 使用 NJTech |
| njfu | NJFU | [南京林业大学章程](https://www.njfu.edu.cn/nlgk/xxzc/20261108/i366505.html) |
| fjnu | FNU | [福建省教育厅《福建师范大学章程修正案》](https://jyt.fujian.gov.cn/xxgk/zywj/202301/t20230119_6097417.htm)：FNU |
| hainu | HNU | 海南大学官方章程（**官方即 HNU**，见 §五） |
| xmu | XMU | [厦门大学章程](https://xmu.edu.cn/sdgl/smdxzc.htm) |
| sustech | SUSTech | [官方英文站](https://www.sustech.edu.cn/en/) 品牌写法 SUSTech |
| neepu | NEEPU | 东北电力大学官方英文 / 章程（Northeast Electric Power University） |
| qlu | QLU | 齐鲁工业大学官方英文站标题 QLU；百科亦记缩写 QLU（旧菜单偶见 QLUT） |
| cdut | CDUT | [四川省教育厅](http://edu.sc.gov.cn/scedu/c100495/2015/1/13/839b587a175041e2bef45f493b5e5fb0.shtml)：英文名 Chengdu University of Technology，CDUT |
| glut | GUT | [桂林理工大学章程](https://xxgk.glut.edu.cn/info/1008/2307.htm)：英文缩写 GUT（**不是 GLUT**） |

### 4.2 依据等级 B：官方域名 / 常用学术缩写，但本次未取得官方章程明文

| id | 简称 | 说明 |
|---|---|---|
| guet | GUET | 桂林电子科技大学。官方章程 PDF 为扫描件无法抽出文字；官方域名 guet.edu.cn、百科记 GUET。按常用官方缩写登记 |
| sttdu | STDU | 石家庄铁道大学。校名英文 Shijiazhuang Tiedao University + 域名 stdu.edu.cn；未取得明文缩写条款 |
| sdau | SDJZU | 山东建筑大学（官网域名 sdjzu.edu.cn 与通行缩写 SDJZU）；官网章程 PDF 需验证码下载，本次未能核对到原文条款 |

（以上三所已在代码注释中正常登记，但对外表述时应说明依据强度；若用户要求“仅章程明文”，可改为 null/待查。）

## 五、重名 / 易混缩写（按官方原样保留，不改写）

| 官方缩写 | 院校 | 说明 |
|---|---|---|
| HNU | hnu 湖南大学 / hainu 海南大学 | 两校官方缩写均为 HNU；映射表以 id 为键，不冲突 |
| HUST | hust 华中科技大学 / hrbust 哈尔滨理工大学 | 两校官方缩写均为 HUST；同理按 id 查表互不影响 |
| HEBUT | hebut 河北工业大学 | — |
| QUT / QLU | qtech 青岛理工大学 / qlu 齐鲁工业大学 | 拼写相近，注意不要混用 |
| JSU / UJS | ujs 江苏大学 → JSU | 不能按 id 直接大写为 UJS |
| KUST / KMUST | kmust 昆明理工大学 → KUST | 不能按 id 大写为 KMUST |
| GUT / GLUT | glut 桂林理工大学 → GUT | — |
| FNU / FJNU | fjnu 福建师范大学 → FNU | — |
| SDJZU / SDAU | sdau → SDJZU（山东建筑大学） | SDAU 是山东农业大学，本校不是 |

## 六、种子元信息变化

| 库 | version（写盘后） | libRevision | 变更摘要 |
|---|---|---|---|
| 0802 | 2026.10-0802 r2 | 2 | enName +4 条、motto +3 条 |
| 0808 | 2026.10-0808 r3 | 3 | enName +7 条、motto +7 条 |
| 0810 | 2026.10-0810 r3 | 3 | motto +2 条、统一 szu 1 条 |
| 0811 | 2026.10-0811 r2 | 2 | enName +2 条、motto +2 条 |
| 0812 | 2026.10-0812 r3 | 3 | motto +2 条 |
| 0814 | 2026.10-0814 r3 | 3 | enName +5 条、motto +3 条、统一 szu 1 条 |
| 0816 | 2026.10-0816 r5 | 5 | motto +13 条、统一 szu 1 条 |
| 0839 | 2026.10-0839 r3 | 3 | 无字段变化，不递增 |
| 1401 | 2026.10-1401 r2 | 2 | enName +2 条、motto +1 条、统一 szu 1 条 |

（各库 `revision` 末尾已追加同一批说明。）

## 七、校验方式

- 数据回归：`tests/data/university-identity.test.ts`（覆盖：101 所 enName 全非空且跨库一致、motto 仅 pku 允许 null、universityAbbr 对 101 个 id 均有显式条目、跨库 motto/enName 不冲突、9 库 `version` 的 `rN` 与 `libRevision` 同步）。
- 写盘后自检（临时脚本 `.identity-audit.mjs`）：`total 101 / missEn [] / missMo [["pku","北京大学","[null]"]] / conflicts 无`。
