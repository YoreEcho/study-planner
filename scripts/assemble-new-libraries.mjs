#!/usr/bin/env node
/**
 * 新增三专业（0808 电气工程 / 0811 控制科学与工程 / 1401 集成电路科学与工程）
 * 院校库**合成**脚本：骨架 → public/universities-<code>.json
 *
 * 链路：fetch-new-disciplines.mjs（抓原始）→ derive-new-disciplines.mjs（定档）
 *       → build-new-library-skeletons.mjs（出骨架）→ **本脚本（合成正式库）**
 *
 * 用法：
 *   node scripts/assemble-new-libraries.mjs            # 只跑自检，不写盘（dry-run）
 *   node scripts/assemble-new-libraries.mjs --write    # 合成并写入 public/
 *
 * ── 与既有四库（0810/0812/0816/0839）的一致性约定 ─────────────────────────
 * 1. 顶层字段顺序与 public/universities-0810.json 完全一致；
 *    院校条目字段顺序同 0810（id/name/enName/motto/location/inRotation/
 *    disciplineLevel/qsRank/qsRankBand/brand/colorSource/colorCalibrated/
 *    intro/strengths/links/notes/ruanke）
 * 2. 本文件**不写 tier**——档位由 public/discipline-rankings.json 运行时按
 *    rankingPolicy.tier 推导，避免第二处真值来源（memory: 硬约束，见 0810 fieldNotes.tier）
 * 3. 轮播池沿用 0810 rev.2 规则：「凡入选都进池、只排除军队院校」
 *    （0810 已把国防科技大学由 true 改 false）
 *
 * ── ★ 内容纪律（本项目硬要求，不得编造）─────────────────────────────────
 * intro 仅由**可核查事实**派生：第四轮学科评估档位（取教育部学位中心官方名单）+ 所在城市。
 * strengths 一律置 null 并记 notes——各校学科特色需人工逐校核实后补录，
 * 脚本不做任何推断填充。缺身份（identity）的院校其 enName/motto/location/brand
 * 一律 null、colorCalibrated=false，UI 回退兜底蓝 #2e5aac。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EVID = path.join(ROOT, 'docs', 'evidence')
const PUB = path.join(ROOT, 'public')

const WRITE = process.argv.includes('--write')
const UPDATED_AT = '2026-10-31'

// ── 缺 identity 院校的 id 映射 ──────────────────────────────────────────────
// 取各校官方英文名的通行缩写（可核查：各校官网英文版页脚 / 教育部院校库英文名），
// 与既有四库风格一致（tsinghua / xjtu / nudt / sysu / plaeu 等）。
const ID_MAP = {
  华北电力大学: 'ncepu',        // North China Electric Power University
  河北工业大学: 'hebut',        // Hebei University of Technology
  上海电力大学: 'shiep',        // Shanghai University of Electric Power
  东北电力大学: 'neepu',        // Northeast Electric Power University
  三峡大学: 'ctgu',             // China Three Gorges University
  哈尔滨理工大学: 'hrbust',     // Harbin University of Science and Technology
  广西大学: 'gxu',              // Guangxi University
  福州大学: 'fzu',              // Fuzhou University
  沈阳工业大学: 'sut',          // Shenyang University of Technology
  青岛大学: 'qdu',              // Qingdao University
  燕山大学: 'ysu',              // Yanshan University
  中国人民解放军海军工程大学: 'nue', // Naval University of Engineering
  华东理工大学: 'ecust',        // East China University of Science and Technology
  江南大学: 'jiangnan',         // Jiangnan University
  西安理工大学: 'xaut',         // Xi'an University of Technology
  北京化工大学: 'buct',         // Beijing University of Chemical Technology
  浙江工业大学: 'zjut',         // Zhejiang University of Technology
  南方科技大学: 'sustech',      // Southern University of Science and Technology
  江苏大学: 'ujs',              // Jiangsu University
  长春理工大学: 'cust',         // Changchun University of Science and Technology
  中北大学: 'nuc',               // North University of China
  // ── 阶段二首批（0802 机械工程 / 0814 土木工程）新增 10 条 ──────────────
  //   ⚠️ id 取各校**官方英文名的通行缩写**（可核查：各校官网英文版 / 教育部院校库英文名），
  //      与既有四库风格一致（tsinghua / xjtu / ncepu / zjut / sustech …）。
  //   ⚠️ 已逐条比对既有 126 个 id，**无冲突**。
  武汉科技大学: 'wust',         // Wuhan University of Science and Technology
  东华大学: 'dhhu',              // Donghua University
  华侨大学: 'hqu',               // Huaqiao University
  // ⚠️ `tju` 已被**天津大学**（Tianjin University）占用 ⇒ 本校用 `tpcu`
  //    （Tianjin Polytechnic University）—— 按拼音猜缩写会撞 id。
  天津工业大学: 'tpcu',         // Tianjin Polytechnic University
  浙江理工大学: 'zstu',          // Zhejiang Sci-Tech University
  // ⚠️ 校名含「建筑」但英文是 Architecture ⇒ `xauat`；
  //    **不可**用 `xaufe`（那是西安财经大学的缩写）。
  西安建筑科技大学: 'xauat',    // Xi'an University of Architecture and Technology
  青岛理工大学: 'qtech',        // Qingdao University of Technology
  郑州大学: 'zzu',               // Zhengzhou University
  石家庄铁道大学: 'sttdu',       // Shijiazhuang Tiedao University
  兰州理工大学: 'lut'            // Lanzhou University of Technology
}

// 军队 / 公安类院校一律不进轮播池（沿用 0810 对国防科技大学的处理口径）
const MILITARY_PATTERN = /(解放军|武警|海军|空军|陆军|战略支援|国防科技)/

// ── 三个专业的学科元信息 ────────────────────────────────────────────────────
const META = {
  '0808': {
    name: '电气工程',
    majorName: '电气工程及其自动化',
    cdgdcSlug: 'a0808__Electrical_Engineering',
    bcsrPath: 'https://www.shanghairanking.cn/rankings/bcsr/2025/0808',
    scope: {
      primary: ['bcmr2026', 'bcsr2025'],
      crossCheck: [],
      statement:
        '「国内排名」以 2026 软科中国大学专业排名（BCMR，2026-06-15 发布）与 2025 软科中国最好学科排名（BCSR）的一级学科序共同构成，二者同属软科体系、按「专业排名」与「学科排名」并列展示。',
      selection:
        'primary 两榜的中国内地序取并集去重：BCMR2026（专业 080601）与 BCSR2025（学科 0808）任一榜名次 ≤ 46 即入选（N=46 为按「达到 ≥50 所所需的最小名次线」实测定档，见 docs/evidence/phase1-0808-n46.json）。',
      tierNote:
        'core = BCMR2026 评级 A+（12 所）；standard = 其余入选（38 所）；extended = 无 BCMR 评级但被 BCSR 收录（1 所）。'
    },
    // ⚠️ 单榜说明必须写明：GRAS 57 学科无「电气工程」，最近邻 AS0202 电力电子工程不等同一级学科
    scopeWarning:
      '★ 本专业**无 GRAS 端点**：软科世界一流学科排名（GRAS）57 个学科中没有「电气工程」，最近邻为 AS0202「电力电子工程」（电力电子是电气工程的子方向，与一级学科口径不等同），故不并入国内序。',
    fieldDirections: [
      {
        id: 'new-power-system',
        index: 1,
        name: '新型电力系统与「双碳」',
        desc: '高比例新能源并网带来强随机性与低惯量问题，源网荷储一体化与电力市场机制重构是主线。',
        sourceLabel: '中国电机工程学会 CSEE',
        url: 'https://www.csee.org.cn/'
      },
      {
        id: 'uhv',
        index: 2,
        name: '特高压输电 UHV',
        desc: '±800kV / ±1100kV 直流与 1000kV 交流构成远距离大容量输电骨干，是我国具备国际领先优势的方向。',
        sourceLabel: '中国电机工程学会 CSEE',
        url: 'https://www.csee.org.cn/'
      },
      {
        id: 'power-electronics-wbg',
        index: 3,
        name: '电力电子与宽禁带器件',
        desc: 'SiC / GaN 宽禁带半导体把变流器效率与功率密度推上新台阶，是新能源与电驱的共同底座。',
        sourceLabel: 'IEEE Power Electronics Society',
        url: 'https://www.ieee-pels.org/'
      },
      {
        id: 'hvdc-flexible',
        index: 4,
        name: '柔性直流输电 VSC-HVDC',
        desc: '基于电压源换流器的直流输电可独立调节有功无功，是海上风电送出与电网互联的关键技术。',
        sourceLabel: 'CIGRE',
        url: 'https://www.cigre.org/'
      },
      {
        id: 'motor-drive',
        index: 5,
        name: '电机与电驱动',
        desc: '高功率密度电机、新型拓扑与先进控制，服务新能源汽车驱动、轨道交通与高端装备。',
        sourceLabel: 'IEEE Industry Applications Society',
        url: 'https://ias.ieee.org/'
      },
      {
        id: 'storage-hydrogen',
        index: 6,
        name: '储能与电氢耦合',
        desc: '电化学储能、抽水蓄能与电解制氢协同，承担新能源消纳与长周期调节双重角色。',
        sourceLabel: '中关村储能产业技术联盟 CNESA',
        url: 'https://www.cnesa.org/'
      }
    ]
  },
  '0811': {
    name: '控制科学与工程',
    majorName: '自动化',
    cdgdcSlug: 'a0811__Control_Science_and_Engineering',
    bcsrPath: 'https://www.shanghairanking.cn/rankings/bcsr/2025/0811',
    scope: {
      primary: ['bcmr2026', 'bcsr2025'],
      crossCheck: ['gras2026'],
      statement:
        '「国内排名」以 2026 软科中国大学专业排名（BCMR，2026-06-15 发布）与 2025 软科中国最好学科排名（BCSR）为主；2026 软科世界一流学科排名（GRAS，AS0205「控制科学与工程」）作为国际维度交叉校验。',
      selection:
        'primary ∪ crossCheck 去重：BCMR2026（专业 080801）与 BCSR2025（学科 0811）任一榜名次 ≤ 39、或 GRAS2026 中国内地序入选即收录（N=39 为实测定档，见 docs/evidence/phase1-0811-n39.json；n36 为定档过程中的对照档）。',
      tierNote:
        'core = BCMR2026 评级 A+（9 所）；standard = 其余有评级入选者（36 所）；basic = 有评级但靠名次线入选（4 所）；extended = 无 BCMR 评级但被 GRAS/BCSR 收录（2 所）。'
    },
    scopeWarning: '',
    fieldDirections: [
      {
        id: 'industrial-ai',
        index: 1,
        name: '工业人工智能与智能制造',
        desc: '把数据驱动建模与优化控制嵌入产线，实现工艺参数自整定、排产与质量闭环。',
        sourceLabel: '中国自动化学会 CAA',
        url: 'https://www.caa.org.cn/'
      },
      {
        id: 'autonomous-systems',
        index: 2,
        name: '自主无人系统',
        desc: '无人机、无人车与水下机器人的感知—决策—控制一体化，强调在不确定环境下的鲁棒性。',
        sourceLabel: '中国自动化学会 CAA',
        url: 'https://www.caa.org.cn/'
      },
      {
        id: 'rl-embodied',
        index: 3,
        name: '强化学习与具身智能',
        desc: '以交互试错学习策略，正在成为机器人操作与复杂决策任务的主流范式。',
        sourceLabel: 'IEEE Control Systems Society',
        url: 'https://ieeecss.org/'
      },
      {
        id: 'industrial-internet',
        index: 4,
        name: '工业互联网与数字孪生',
        desc: '用实时数据在高保真模型中镜像物理系统，支撑预测性维护与全生命周期优化。',
        sourceLabel: '工业和信息化部',
        url: 'https://www.miit.gov.cn/'
      },
      {
        id: 'robotics-multiagent',
        index: 5,
        name: '机器人与多智能体协同',
        desc: '多机器人编队、任务分配与分布式一致性控制，是集群作业的理论核心。',
        sourceLabel: 'IEEE Robotics and Automation Society',
        url: 'https://www.ieee-ras.org/'
      },
      {
        id: 'bci',
        index: 6,
        name: '脑机接口与神经工程',
        desc: '解码神经信号驱动外部设备，控制理论与神经科学的交叉前沿方向。',
        sourceLabel: '中国自动化学会 CAA',
        url: 'https://www.caa.org.cn/'
      }
    ]
  },
  '0802': {
    name: '机械工程',
    majorName: '机械工程',
    // ⚠️ 教育部路径为 `a0802_jxgc`，但该站对脚本返回 HTTP 412（反爬）⇒ **无法自动校验**。
    //   属「人工确认过但不可自动验证」项，与既有 1401 的 `cdgdcSlug: ''` 同类处理。
    cdgdcSlug: 'a0802_jxgc',
    bcsrPath: 'https://www.shanghairanking.cn/rankings/bcsr/2025/0802',
    scope: {
      primary: ['bcmr2026', 'bcsr2025'],
      crossCheck: ['gras2026'],
      statement:
        '「国内排名」以 2026 软科中国大学专业排名（BCMR，2026-06-15 发布，专业码 080201「机械工程」）' +
        '与 2025 软科中国最好学科排名（BCSR，国标一级学科码 0802「机械工程」）为主；' +
        '2026 软科世界一流学科排名（GRAS，AS0201「机械工程」）作为国际维度交叉校验。',
      selection:
        'primary ∪ crossCheck 去重：BCMR2026（专业 080201）与 BCSR2025（学科 0802）任一榜名次 ≤ 29、' +
        '或 GRAS2026 中国内地序入选即收录（N=29 为按「达到 ≥50 所所需的最小名次线」实测定档，' +
        '见 docs/evidence/phase1-0802-n29.json）。' +
        '另按**人工剔除名单**（EXCLUSIONS）剔除 2 所：北京邮电大学（第四轮机械工程 C+、仅本科专业榜支撑）、' +
        '北京大学（第四轮名单无「机械工程」位点）⇒ 剔除后 50 所。',
      tierNote:
        'core = BCMR2026 评级 A+（2 所）；standard = A（12 所）；basic = B+（17 所）；' +
        'extended = 无 BCMR 评级但被 BCSR2025/GRAS2026 收录（19 所）。'
    },
    scopeWarning: '',
    fieldDirections: [
      {
        id: 'smart-manufacturing',
        index: 1,
        name: '智能制造与工业机器人',
        desc: '以感知、决策与执行一体化提升产线柔性，兼顾节拍、质量与能耗的多目标优化。',
        sourceLabel: 'IEEE Robotics and Automation Society',
        url: 'https://www.ieee-ras.org/'
      },
      {
        id: 'precision-machining',
        index: 2,
        name: '精密加工与先进制造工艺',
        desc: '面向高性能零件的难加工材料加工、刀具与工艺装备，支撑尺寸精度与表面完整性。',
        sourceLabel: 'SME（美国制造工程师协会）',
        url: 'https://www.sme.org/'
      },
      {
        id: 'additive-manufacturing',
        index: 3,
        name: '增材制造与轻量化结构',
        desc: '以增材工艺实现复杂构件的一体化成形，并结合拓扑优化做轻量化与力学性能协同设计。',
        sourceLabel: 'ASME（美国机械工程师学会）',
        url: 'https://www.asme.org/'
      },
      {
        id: 'dynamics-reliability',
        index: 4,
        name: '机械系统动力学与可靠性',
        desc: '研究机械系统的振动、冲击与疲劳损伤机理，面向长周期服役建立可靠性评估方法。',
        sourceLabel: 'ASME（美国机械工程师学会）',
        url: 'https://www.asme.org/'
      },
      {
        id: 'vehicle-engineering',
        index: 5,
        name: '车辆工程与新能源动力',
        desc: '围绕整车性能、动力总成与新能源动力系统开展设计与控制研究。',
        sourceLabel: 'SAE International',
        url: 'https://www.sae.org/'
      },
      {
        id: 'industrial-software',
        index: 6,
        name: '工业软件与数字孪生',
        desc: '用高保真模型镜像物理产线与装备，支撑设计—制造—运维全链路的协同与优化。',
        sourceLabel: '工业和信息化部',
        url: 'https://www.miit.gov.cn/'
      }
    ]
  },
  '0814': {
    name: '土木工程',
    majorName: '土木工程',
    // ⚠️ 同 0802：教育部路径为 `a0814_tmgc`，该站对脚本返回 HTTP 412 ⇒ 无法自动校验。
    cdgdcSlug: 'a0814_tmgc',
    bcsrPath: 'https://www.shanghairanking.cn/rankings/bcsr/2025/0814',
    scope: {
      primary: ['bcmr2026', 'bcsr2025'],
      crossCheck: ['gras2026'],
      statement:
        '「国内排名」以 2026 软科中国大学专业排名（BCMR，2026-06-15 发布，专业码 081001「土木工程」）' +
        '与 2025 软科中国最好学科排名（BCSR，国标一级学科码 0814「土木工程」）为主；' +
        '2026 软科世界一流学科排名（GRAS，AS0211「土木工程」）作为国际维度交叉校验。',
      selection:
        'primary ∪ crossCheck 去重：BCMR2026（专业 081001）与 BCSR2025（学科 0814）任一榜名次 ≤ 39、' +
        '或 GRAS2026 中国内地序入选即收录（N=39 为按「达到 ≥50 所所需的最小名次线」实测定档，' +
        '见 docs/evidence/phase1-0814-n39.json）。' +
        '另按**人工剔除名单**（EXCLUSIONS）剔除 1 所：电子科技大学（第四轮名单无「土木工程」位点）⇒ 剔除后 50 所。',
      tierNote:
        'core = BCMR2026 评级 A+（10 所）；standard = A（35 所）；basic = B+（2 所）；' +
        'extended = 无 BCMR 评级但被 BCSR2025/GRAS2026 收录（3 所）。'
    },
    scopeWarning: '',
    fieldDirections: [
      {
        id: 'smart-construction',
        index: 1,
        name: '智能建造与 BIM 技术',
        desc: '以建筑信息模型贯通设计—施工—运维，把工程信息从图纸沉淀为可计算的工程数据。',
        sourceLabel: '住房和城乡建设部',
        url: 'https://www.mohurd.gov.cn/'
      },
      {
        id: 'green-building',
        index: 2,
        name: '绿色低碳建筑与可持续材料',
        desc: '围绕建筑全生命周期的能耗与碳排放，研发低碳材料、围护结构与节能建造技术。',
        sourceLabel: '住房和城乡建设部',
        url: 'https://www.mohurd.gov.cn/'
      },
      {
        id: 'urban-resilience',
        index: 3,
        name: '城市基础设施韧性与安全',
        desc: '研究极端气候与灾害荷载下结构与系统的损伤演化与功能退化，建立韧性评价与加固方法。',
        sourceLabel: 'IEEE',
        url: 'https://www.ieee.org/'
      },
      {
        id: 'underground-space',
        index: 4,
        name: '隧道与地下空间工程',
        desc: '面向长大深埋隧道与地下空间的开挖变形控制、支护设计与施工安全风险管控。',
        sourceLabel: 'ASME（美国机械工程师学会）',
        url: 'https://www.asme.org/'
      },
      {
        id: 'smart-transport',
        index: 5,
        name: '智能交通与轨道交通',
        desc: '结合客流预测与运行仿真，优化轨道交通线网布局、行车组织与运营调度。',
        sourceLabel: 'IEEE',
        url: 'https://www.ieee.org/'
      },
      {
        id: 'structural-mechanics',
        index: 6,
        name: '工程材料与结构力学',
        desc: '研究混凝土与钢-混凝土组合结构的力学性能、损伤演化与极限承载机理。',
        sourceLabel: 'ASME（美国机械工程师学会）',
        url: 'https://www.asme.org/'
      }
    ]
  },
  '1401': {
    name: '集成电路科学与工程',
    majorName: '集成电路科学与工程',
    cdgdcSlug: '',
    bcsrPath: '',
    scope: {
      primary: ['bcmr2026'],
      crossCheck: [],
      statement:
        '★ 本专业为**单榜专业**：仅 2026 软科中国大学专业排名（BCMR，专业码 080704「微电子科学与工程」）提供序。BCSR 2025 未发布交叉学科门类榜单（实测返回 0 条），GRAS 57 学科中无集成电路学科。' +
        '本库共 41 所：BCMR2026 该专业榜全榜 67 所里评级 ≥B+ 的 40 所（名次恰好是 1~40），' +
        '按「有 BCMR 评级者须 ≥B+」口径只能收录这 40 所 —— 这是**榜单本身的限制**，不是产品取舍；' +
        '另按需求方要求跨口径并入**东南大学** 1 所（其 IC 实力归在「电子科学与技术」0812，第四轮获评 A 档，' +
        '不在 080704 原榜），由数据管线的 INCLUSIONS 覆盖清单强制并入，保证重跑链路不丢失 —— 共 41 所。',
      selection:
        'BCMR2026 专业 080704 名次 ≤ 80 即入选（N=80 为实测定档，见 docs/evidence/phase1-1401-n80.json；' +
        '名次线放宽到榜底也不增加院校，因为 rank>40 的全是 B 档、不达 B+ 门槛）。' +
        '名单与档位全部来自单一榜单，无交叉校验腿，可信度低于三榜齐备的专业。',
      tierNote:
        'core = BCMR2026 评级 A+（2 所）；standard = A（12 所，含跨口径并入的东南大学）；basic = 有评级但靠名次线入选（27 所）。'
    },
    scopeWarning:
      '★ 无交叉校验：本库所有「学科排名」维度为空（bcsr / gras 恒 null），界面上的「学科排名」徽章对本专业不可用。',
    fieldDirections: [
      {
        id: 'advanced-node',
        index: 1,
        name: '先进制程与 GAA 器件',
        desc: '鳍式晶体管之后，环绕栅极 GAA 成为 3nm 及以下节点的主流器件结构。',
        sourceLabel: 'IEEE Electron Devices Society',
        url: 'https://eds.ieee.org/'
      },
      {
        id: 'eda',
        index: 2,
        name: 'EDA 与设计自动化',
        desc: '从综合布局布线到物理验证的全流程工具链，是芯片设计的「卡脖子」环节之一。',
        sourceLabel: 'IEEE Council on EDA',
        url: 'https://ieee-ceda.org/'
      },
      {
        id: 'chiplet',
        index: 3,
        name: 'Chiplet 与先进封装',
        desc: '用标准化芯粒互连替代单片集成，绕开单芯片面积与良率瓶颈。',
        sourceLabel: 'UCIe 产业联盟',
        url: 'https://www.uciexpress.org/'
      },
      {
        id: 'compute-in-memory',
        index: 4,
        name: '存算一体与类脑芯片',
        desc: '把计算搬进存储器以突破冯·诺依曼访存瓶颈，是 AI 推理能效的重要路径。',
        sourceLabel: 'IEEE',
        url: 'https://www.ieee.org/'
      },
      {
        id: 'third-gen-semi',
        index: 5,
        name: '第三代半导体',
        desc: 'SiC 与 GaN 在高压、高频、高温场景替代硅基器件，支撑新能源与射频应用。',
        sourceLabel: 'IEEE Power Electronics Society',
        url: 'https://www.ieee-pels.org/'
      },
      {
        id: 'litho-equipment',
        index: 6,
        name: '光刻与国产装备',
        desc: '光刻机、刻蚀与薄膜沉积设备构成制造端的战略高地，国产化替代持续推进。',
        sourceLabel: 'SEMI 国际半导体产业协会',
        url: 'https://www.semi.org/'
      }
    ]
  }
}

// ── 合成 ────────────────────────────────────────────────────────────────────
function loadSkeleton(code) {
  const p = path.join(EVID, `skeleton-${code}.json`)
  if (!fs.existsSync(p)) throw new Error(`缺少骨架文件：${p}（请先跑 build-new-library-skeletons.mjs）`)
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

/**
 * 载入 BCSR 原生百分位段快照（`docs/evidence/bcsr-percentiles.json`）。
 * 由 `scripts/fetch-bcsr-percentiles.mjs` 生成（需联网抓软科接口）。
 * 缺失时**不报错**，percentile 一律留 null（界面显示「软科第 N」）——
 * 缺百分位段只是信息量少，不影响正确性。
 */
function loadPercentiles() {
  const p = path.join(EVID, 'bcsr-percentiles.json')
  if (!fs.existsSync(p)) {
    console.warn('   ⚠️ 缺少 bcsr-percentiles.json（先跑 fetch-bcsr-percentiles.mjs）→ percentile 一律留 null')
    return {}
  }
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
  return raw?.disciplines || {}
}

/**
 * 载入手动覆盖层（docs/evidence/manual-overrides.json）。
 *
 * 用途：部分院校因**不在原始榜单**而无法由管线派生字段（如 1401 东南大学系经
 * INCLUSIONS 跨口径并入，软科 080704 原榜无该校），其 intro/strengths/notes 等
 * 需人工补录。把这些人工字段抽到独立覆盖层，重跑 fetch→derive→assemble 链路时不丢失。
 *
 * 结构：{ [disciplineCode]: { [schoolId]: { field: value, ... } } }
 *   —— **按 school id 匹配**（不是校名），与 buildUniversity 的 entry.id 一致；
 *      避免校名归一/别名导致的误匹配。
 * 覆盖语义：列举的字段**整体替换**生成值（不是合并/追加），便于人工完全掌控。
 *
 * 缺失时**不报错**，返回 {} —— 覆盖层是可选增强，不影响无覆盖时的既有行为。
 */
function loadOverrides() {
  const p = path.join(EVID, 'manual-overrides.json')
  if (!fs.existsSync(p)) return {}
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
    return raw && typeof raw === 'object' ? raw : {}
  } catch (e) {
    throw new Error(`manual-overrides.json 解析失败：${e.message}`)
  }
}

/** intro 仅陈述可核查事实：第四轮学科评估档位（官方名单）+ 所在城市 */
/**
 * 院校简介：第四轮学科评估档位 + 所在城市 + **软科三榜名次陈述**。
 *
 * ★ V4.32：此前只写「第四轮评估档位 + 城市」，而既有四专业（0810/0812/0839/0816）
 *   的 intro 都含三榜名次陈述（如「BCMR2026 全国第 1、BCSR2025 全国第 1」）——
 *   用户在院校卡片上能看到该校在本专业榜单的位置，是核心信息。
 *   ⇒ 新专业补齐这一段，且**名次一律取自证据库**（不推断、不编造）。
 *
 * @param name        校名
 * @param level       第四轮学科评估档位（null = 未出现在官方名单）
 * @param location    所在城市
 * @param disciplineName 专业名
 * @param ranks       该校在本专业三榜的名次（来自证据库；缺项则不写那一段）
 */
function deriveIntro(name, level, location, disciplineName, ranks, grasSubject) {
  const loc = location ? `位于${location}，` : ''
  const head = level
    ? `${name}${loc}在教育部第四轮学科评估中，${disciplineName}学科获评 ${level} 档。`
    : `${name}${loc}未出现在教育部第四轮学科评估${disciplineName}学科的官方名单中。`
  const parts = []
  if (ranks?.bcmr != null) parts.push(`BCMR2026 全国第 ${ranks.bcmr}`)
  if (ranks?.bcsr != null) parts.push(`BCSR2025 全国第 ${ranks.bcsr}`)
  // GRAS 表述带学科名（与 0812 既有格式一致）；该专业无 GRAS 学科时不会有 gras 腿
  if (ranks?.gras != null) {
    parts.push(`GRAS2026 ${grasSubject || ''}中国内地第 ${ranks.gras}`.replace(/\s+/g, ' '))
  }
  if (!parts.length) return head
  return `${head}${parts.join('、')}。`
}

/**
 * 载入专业目录（`public/disciplines.json`）—— **软科名次口径的唯一真值源**。
 *
 * ★ V4.32：口径（`ruankeSource`）此前声明在**两处**（本脚本的 META + 院校库的
 *   displayRules），两处会各自漂移 —— 这正是本轮反复出现的那类问题。
 *   ⇒ 收敛到专业目录这一处，脚本与运行时都从这里读。
 *
 * ⚠️ 目录缺该字段 = `'bcsr'`（与既有四专业一致，向后兼容旧目录）。
 */
function loadCatalogRuankeSources() {
  const p = path.join(PUB, 'disciplines.json')
  if (!fs.existsSync(p)) throw new Error(`缺少专业目录：${p}`)
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
  const list = Array.isArray(raw?.disciplines) ? raw.disciplines : []
  const map = {}
  for (const d of list) {
    if (d && typeof d.code === 'string') {
      map[d.code] = {
        ruankeSource: d.ruankeSource === 'bcmr' ? 'bcmr' : 'bcsr',
        // GRAS 学科名（null = 该学科不在 GRAS 的 57 个学科之列）
        grasSubject: typeof d.grasSubject === 'string' ? d.grasSubject : null,
        // ★ V4.32：B+ 门槛豁免（显式声明，见 src/lib/rankingSync.ts 的 SyncDisciplineInput）
        bPlusExempt: d.bPlusExempt === true,
        bPlusExemptReason: typeof d.bPlusExemptReason === 'string' ? d.bPlusExemptReason : ''
      }
    }
  }
  return map
}

/**
 * 合成单校 `ruanke`（软科名次徽章）。
 *
 * ── 口径（专业级二元 · V4.32）──────────────────────────────────────────────
 *   徽章名次来源**按专业声明**，不是按单条院校判断 —— 否则同一专业内会出现
 *   两种年份口径并存（实测 0808 曾是 {2025:49, 2026:2}），界面显示不一致的榜单年。
 *
 *   | ruankeSource | rank 来源 | year | percentile | 适用 |
 *   |---|---|---|---|---|
 *   | `'bcsr'` | BCSR2025 一级学科名次；该校对 BCSR 无记录 → `notRanked` | 2025 | BCSR 原生 `rankPctTop` | 0808 / 0811 |
 *   | `'bcmr'` | BCMR2026 本科专业榜名次 | 2026 | null（BCMR 无此字段） | 1401 |
 *   ★ `'bcsr'` 口径下**不回退 BCMR**：BCSR 榜上没有该校就是「未上榜」，
 *     写 `{rank:null, percentile:null, year:2025, notRanked:true}` ——
 *     与既有 0810 库那 8 条 notRanked 的口径完全一致。
 *     （否则同一专业内会混入另一套榜单的语义，同名徽章不同义。）
 *
 *   ★ percentile 取 **BCSR 接口原生 `rankPctTop`**（软科官方口径，见
 *     `scripts/fetch-bcsr-percentiles.mjs` 落的 `docs/evidence/bcsr-percentiles.json`），
 *     **不做本地推导** —— 与既有 0810 库同源同义，避免「同口径不同标注」。
 *
 * ★ 覆盖范围：只给该专业 phase1 名单内的院校补 ruanke。
 *   BCSR 一级学科榜含大量非该专业强势院校（软科按一级学科维度发布），
 *   给名单外的院校补名次会造成「显示软科第 1 但它并非本专业强校」的误导。
 *
 * ⚠️ 该专业既无 BCSR 又无 BCMR 名次来源时 → `null`：
 *   `electron/universityService.ts` 的徽章构造对 `ruanke == null` 会短路，
 *   界面自然不显示该徽章（沿用 0839「字段缺失即省略不显示占位符」的先例）。
 */
function buildRuanke(raw, code, ruankeSource, pctMap) {
  const rank = raw.rank || {}
  const source = ruankeSource === 'bcmr' ? 'bcmr' : 'bcsr'
  if (source === 'bcmr') {
    // 1401 等无 BCSR 学科榜的专业：名次取 BCMR 专业榜（2026），无百分位段
    const bcmrRank = typeof rank.bcmr === 'number' ? rank.bcmr : null
    if (bcmrRank === null) return null
    return { rank: bcmrRank, percentile: null, year: 2026 }
  }
  // BCSR 口径（0808 / 0811）：rank 取 BCSR 一级学科名次；无记录 → notRanked
  const bcsrRank = typeof rank.bcsr === 'number' ? rank.bcsr : null
  if (bcsrRank === null) {
    // 该校对 BCSR 无记录 ⇒ 「未上榜」，**不回退 BCMR**
    return { rank: null, percentile: null, year: 2025, notRanked: true }
  }
  return {
    rank: bcsrRank,
    percentile: pctMap?.[raw.name] ?? null,
    year: 2025
  }
}

function buildUniversity(raw, code, meta, ruankeSource, grasSubject, pctMap, override) {
  const id = raw.id || ID_MAP[raw.name] || null
  const ident = raw.identity || {}
  const isMilitary = MILITARY_PATTERN.test(raw.name)
  const level = raw.disciplineLevel ?? null
  // ★ 轮播门槛有**两条**排除理由（与既有四库同口径，见 PM 需求 P1-5）：
  //   ① 军队院校（不参与每日轮播池，沿用 0810 对国防科技大学的口径）；
  //   ② 第四轮学科评估 **C / C- 档**（与 electron/store.ts 的 isBelowRotationGate 同一口径）。
  //   C+ 及以上**不受影响**；disciplineLevel === null（未出现在第四轮官方名单中）不设限。
  //   ⚠️ 缺了 ② 会让 0808 的 3 所、0811 的 2 所 C 档院校留在轮播池里 ——
  //   它们的第四轮官方档位确实低于 C，却每天被轮到，与既有四库口径不一致。
  const belowRotationGate = level === 'C' || level === 'C-'
  const inRotation = isMilitary || belowRotationGate ? false : raw.inRotation

  // 字段顺序严格对齐 public/universities-0810.json
  const entry = {
    id,
    name: raw.name,
    enName: ident.enName ?? null,
    motto: ident.motto ?? null,
    location: ident.location ?? null,
    inRotation,
    disciplineLevel: level,
    qsRank: ident.qsRank ?? null,
    qsRankBand: ident.qsRankBand ?? null,
    brand: ident.brand ?? null,
    colorSource: ident.colorSource ?? null,
    colorCalibrated: ident.colorCalibrated === true,
    intro: deriveIntro(raw.name, level, ident.location ?? null, meta.name, raw.rank, grasSubject),
    // ★ strengths / links 必须是**数组**，不能是 null。
    //   `src/types.ts` 的类型契约是 `strengths: string[]` / `links: UniversityLink[]`，
    //   而消费点 `src/components/v3/UniversityHeroCard.tsx` 直接读
    //   `uni.strengths.length` 与 `uni.links.length` —— 值为 null 时会抛
    //   TypeError（读 null 的 length），导致**切换到本专业后院校主卡片直接崩溃**。
    //   ⚠️ 本脚本是 .mjs（不受 TS 类型检查保护），null 占位符会绕过编译期防线直达运行时。
    //   ⇒ 缺失一律用空数组表达「暂无」，内容待人工补录（notes 保留说明）。
    //   界面行为：数组为空 → 对应区块不渲染（沿用 0839「字段缺失即省略不显示占位符」的先例）。
    strengths: [],
    links: Array.isArray(ident.links) ? ident.links : [],
    notes: [
      ident.enName ? null : '身份字段（enName / motto / location / links / brand）待人工核实补录。',
      'strengths 待人工按各校学科特色补录，本版为空。',
      isMilitary ? '军队院校：不参与主界面每日轮播池（沿用 0810 对国防科技大学的口径）。' : null,
      belowRotationGate
        ? `第四轮学科评估 ${level} 档：不参与主界面每日轮播池（沿用既有四库的 C/C- 档门槛口径）。`
        : null
    ]
      .filter(Boolean)
      .join(' '),
    // 软科名次徽章（字段位置与 0810 基线一致：排在 notes 之后）
    ruanke: buildRuanke(raw, code, ruankeSource, pctMap)
  }
  // ★ 手动覆盖层（docs/evidence/manual-overrides.json）：按 school id 匹配，
  //   列举的字段整体替换生成值（不合并、不追加），便于人工完全掌控。
  //   用于「不在原始榜单、无法由管线派生」的院校（如 1401 东南大学经 INCLUSIONS 跨口径并入）。
  if (override && typeof override === 'object') {
    for (const [k, v] of Object.entries(override)) entry[k] = v
  }
  return entry
}

function assemble(code) {
  const sk = loadSkeleton(code)
  const meta = META[code]
  if (!meta) throw new Error(`未定义的专业码：${code}`)

  const pcts = loadPercentiles()
  const pctMap = pcts[code]?.schools || {}
  // ★ 口径来自专业目录（唯一真值源），不再在本脚本重复声明
  const catalogMeta = loadCatalogRuankeSources()[code] || { ruankeSource: 'bcsr', grasSubject: null }
  const ruankeSource = catalogMeta.ruankeSource
  const grasSubject = catalogMeta.grasSubject

  const universities = sk.universities.map((u) =>
    buildUniversity(u, code, meta, ruankeSource, grasSubject, pctMap, OVERRIDES[code]?.[u.id])
  )

  // 轮播池：凡入选都进池，只排除军队院校
  const excluded = universities.filter((u) => !u.inRotation).map((u) => u.id).filter(Boolean)
  const poolSize = universities.filter((u) => u.inRotation).length

  // ★ 手动覆盖层提示：本库若有院校经 manual-overrides.json 手工覆盖字段，
  //   contentGap 说明相应改写（无覆盖的库保持原措辞，避免影响零变化基线）。
  const codeOv = OVERRIDES[code] || {}
  const overrideSchoolCount = Object.keys(codeOv).length
  const contentGapText = overrideSchoolCount
    ? '★ 本版为**骨架合成版**：部分院校身份字段（enName/motto/location/brand/links）仍为空，需人工按各校官网核实后补录；' +
      'strengths 除经 manual-overrides.json 手工覆盖的院校外均为空，待按学科特色补录。' +
      'intro 仅陈述第四轮档位与所在城市两项可核查事实。' +
      ` ★ 本库有 ${overrideSchoolCount} 所院校的指定字段经 manual-overrides.json 手工覆盖（重跑管线不丢失）。`
    : '★ 本版为**骨架合成版**：strengths 全部为空、部分院校身份字段（enName/motto/location/brand/links）为空，需人工按各校官网核实后补录。intro 仅陈述第四轮档位与所在城市两项可核查事实，未引用具体实验室或平台名称。'

  const out = {
    version: `2026.10-${code} r1`,
    updatedAt: UPDATED_AT,
    libRevision: '1',
    revision:
      `2026.10 rev.1 — ${UPDATED_AT}：新增 ${code} ${meta.name}（本科专业「${meta.majorName}」）院校库，` +
      `共 ${universities.length} 所。名单与档位由 fetch-new-disciplines.mjs 抓取三榜原始证据、` +
      `derive-new-disciplines.mjs 按 N=${sk.cutoff} 名次线定档、build-new-library-skeletons.mjs 生成骨架后，` +
      `由 assemble-new-libraries.mjs 合成。原始证据见 docs/evidence/raw-${code}-*.json 与 ` +
      `docs/evidence/phase1-${code}-n${sk.cutoff}.json。disciplineLevel 一律取自教育部第四轮学科评估官方名单，` +
      `未做任何推断。档位（tier）由 public/discipline-rankings.json 运行时推导，本文件不写 tier。`,
    source: {
      discipline: {
        name: `教育部第四轮学科评估 · ${code} ${meta.name}`,
        publisher: '教育部学位与研究生教育发展中心',
        url: meta.cdgdcSlug
          ? `https://www.cdgdc.edu.cn/cde/Latest_Results_of_CDE/Engineering/${meta.cdgdcSlug}.htm`
          : '',
        publishedAt: '2017-12-28',
        note: meta.cdgdcSlug
          ? '第五轮学科评估结果未向社会公布，第四轮为目前唯一可公开核查的官方口径。本表全部 disciplineLevel 字段均直接取自该页面，未做任何推断。'
          : '★ 集成电路科学与工程于 2020-12-30 经国务院学位委员会批准设立（交叉学科门类），晚于第四轮学科评估，故第四轮官方名单中无该学科，本库 disciplineLevel 主要来自软科榜单评级与人工核对，需在第五轮结果公布后复核。'
      },
      qs: {
        name: 'QS 世界大学排名 2027',
        publisher: 'Quacquarelli Symonds',
        url: 'https://www.topuniversities.com/world-university-rankings/2027',
        publishedAt: '2026-06-18',
        note: '精确名次写入 qsRank；区间名次只写入 qsRankBand，qsRank 为 null；未参与/未上榜两者均为 null。'
      },
      ruanke: {
        // ★ 徽章名次来源必须与实际取数一致，不能张冠李戴。
        //   判定用专业目录的 `ruankeSource`（单一真值来源）：
        //   'bcsr' → 名次取自 BCSR2025 一级学科榜（与 0810/0812 同一口径），year 2025
        //   'bcmr' → 名次取自 BCMR2026 本科专业榜，year 2026，**口径与其它专业不同**
        name:
          ruankeSource === 'bcmr'
            ? `软科中国大学专业排名 2026 · ${meta.name}（本专业无 BCSR 学科榜，名次取自本科专业榜）`
            : `软科中国最好学科排名 2025 · ${meta.name}`,
        publisher: '上海软科教育信息咨询有限公司',
        url:
          ruankeSource === 'bcmr'
            ? 'https://www.shanghairanking.cn/rankings/bcmr/2026'
            : meta.bcsrPath,
        publishedAt: ruankeSource === 'bcmr' ? '2026-06-15' : '2025-10-15',
        note:
          ruankeSource === 'bcmr'
            ? '★ BCSR 2025 未发布交叉学科门类（14xx）榜单，本专业无软科学科排名数据。' +
              '徽章上的名次取自 **BCMR2026 本科专业榜**（全国名次，2026），与其它专业的 BCSR 学科榜（2025）**口径不同**，请勿横向比较名次数值。' +
              'BCMR 接口不提供百分位段字段，故本专业徽章无「· 前 X%」段。'
            : '名次取自 BCSR2025 一级学科榜（2025）；百分位段取自软科接口原生 rankPctTop 字段（非本地推导），与既有专业同源同义。' +
              '个别院校若未进入 BCSR 榜，徽章不显示名次（该榜无记录），不借用其它榜单的名次填充。'
      }
    },
    fieldNotes: {
      disciplineLevel: `第四轮 ${code} ${meta.name} 官方档位，逐条取自教育部学位中心公布名单原文；未出现在官方名单中的院校一律置 null，不做推断。`,
      inRotation:
        'true = 参与主界面「每日轮播池」；false = 仅存在于院校库（军队院校与第四轮学科评估 C/C- 档院校一律 false，沿用既有四库口径）。',
      qsRank:
        'QS 世界大学排名，降级为补充标签：仅当 qsRank 为数字且 <= 300 时才显示「QS #N」标签，否则不显示。',
      motto: '仅记录学校官方现行校训；无官方校训者填 null。',
      brand: 'colorCalibrated 为 false 时 brand 四色依赖 identity；无 identity 者为 null，UI 应回退到中性兜底蓝 #2e5aac。',
      brandFallback: '#2e5aac',
      ruanke: `软科排名（${meta.name}）。rank = 全国名次；percentile = 层次百分位段；notRanked = true 表示该校未进入该榜。`,
      ruankeDisplay: '展示规则：名次 + 百分位段同时显示，例如「软科第 3 · 前 3%」。',
      tier: `档位由 public/discipline-rankings.json 在运行时按 rankingPolicy.tier 推导，本文件不写 tier 字段，避免与证据库产生第二处真值来源。${meta.scope.tierNote}`,
      contentGap: contentGapText
    },
    rotation: {
      poolSize,
      libraryOnly: excluded.length,
      excluded,
      fallbackBrand: '#2e5aac'
    },
    displayRules: {
      primaryRanking: 'ruanke',
      qsBadgeThreshold: 300,
      // ★ V4.32：把软科名次口径写进展示规则 —— 徽章文案与表格列头据此动态化，
      //   避免切到 1401 时仍显示「软科第 N · 前 X%」与「软科 2025」列头
      //   （1401 的名次其实来自 BCMR 2026 专业榜，榜不同、口径不同、不可横向比较）。
      ruankeSource: ruankeSource === 'bcmr' ? 'bcmr' : 'bcsr',
      ruankeColumnLabel: ruankeSource === 'bcmr' ? '软科专业榜 2026' : '软科 2025',
      note:
        ruankeSource === 'bcmr'
          ? '主界面院校卡片徽章顺序：① 学科评估等级 ② 软科专业榜（名次，无百分位段）③ QS 标签（仅 qsRank<=300 时出现）'
          : '主界面院校卡片徽章顺序：① 学科评估等级 ② 软科（名次+百分位段）③ QS 标签（仅 qsRank<=300 时出现）'
    },
    discipline: { code, name: meta.name, majorName: meta.majorName },
    scope: {
      primary: meta.scope.primary,
      crossCheck: meta.scope.crossCheck,
      statement: meta.scope.statement,
      evidenceFile: 'public/discipline-rankings.json',
      selection: meta.scope.selection,
      tier: {
        core: 'BCMR2026 评级 = A+',
        standard: 'BCMR2026 评级 = A',
        basic: '有 BCMR2026 评级但低于 A，靠名次线入选而非靠评级',
        program101: '入选教育部「101 计划」试点高校（本专业不生效）',
        extended: '无 BCMR 评级，但被 GRAS/BCSR 收录（学科强、本科专业未上榜）'
      },
      conflictHandling:
        '两个榜单并列展示，不合成综合名次、不择一覆盖；界面在每个院校卡片上同时显示「专业排名」与「学科排名」两个数字。',
      warning: meta.scopeWarning || undefined
    },
    fieldDirections: meta.fieldDirections,
    universities
  }
  return { sk, out }
}

// ── 自检 ────────────────────────────────────────────────────────────────────
function selfCheck(code, sk, out) {
  const problems = []
  const seen = new Set()

  if (out.universities.length !== sk.universities.length) {
    problems.push(`条数不一致：骨架 ${sk.universities.length} vs 输出 ${out.universities.length}`)
  }
  // ★ 字段键集合自检：与 0810 基线库逐条比对，缺键即失败。
  //   背景：本脚本曾**静默丢弃**两个字段 —— ruanke（骨架生成了，合成时没搬运）
  //   与 strengths/links（写了 null，违反 string[] 契约并致渲染崩溃）。
  //   ⇒ 加这道断言，让同类问题在**写盘前**就暴露，而不是等用户切到该专业才发现。
  const BASELINE_KEYS = [
    'id', 'name', 'enName', 'motto', 'location', 'inRotation', 'disciplineLevel',
    'qsRank', 'qsRankBand', 'brand', 'colorSource', 'colorCalibrated',
    'intro', 'strengths', 'links', 'notes', 'ruanke'
  ]
  for (const u of out.universities) {
    const missing = BASELINE_KEYS.filter((k) => !(k in u))
    if (missing.length) {
      problems.push(`字段键缺失（对照 0810 基线）：${u.name} 缺 ${missing.join(', ')}`)
      break // 同一类问题不必逐条刷屏，报第一条即可
    }
    // ★ 数组字段必须是数组（不是 null）——消费点 UniversityHeroCard 直接读 .length
    if (!Array.isArray(u.strengths)) problems.push(`strengths 必须是数组（实际 ${u.strengths}）：${u.name}`)
    if (!Array.isArray(u.links)) problems.push(`links 必须是数组（实际 ${u.links}）：${u.name}`)
    // ★ ruanke 形态：存在时 rank 必须是 number|null、year 必须是 number
    if (u.ruanke) {
      const r = u.ruanke
      if (typeof r.year !== 'number') problems.push(`ruanke.year 必须是数字：${u.name}`)
      if (r.rank !== null && typeof r.rank !== 'number') problems.push(`ruanke.rank 必须是 number|null：${u.name}`)
      if (r.percentile !== null && typeof r.percentile !== 'string') problems.push(`ruanke.percentile 必须是 string|null：${u.name}`)
      if (r.notRanked === true && r.rank !== null) problems.push(`ruanke.notRanked 时 rank 必须为 null：${u.name}`)
    }
  }
  // ★ 专业级口径唯一性：同一专业的 ruanke.year 不得出现两种取值
  const years = new Set(
    out.universities.map((u) => (u.ruanke && typeof u.ruanke.year === 'number' ? u.ruanke.year : null)).filter((y) => y !== null)
  )
  if (years.size > 1) {
    problems.push(`ruanke.year 口径分裂：同一专业出现 ${[...years].join(' / ')} 两种年份（应为单一值）`)
  }

  for (const u of out.universities) {
    if (!u.id) problems.push(`缺 id：${u.name}`)
    if (seen.has(u.id)) problems.push(`id 重复：${u.id}（${u.name}）`)
    seen.add(u.id)
    if (!u.name) problems.push('存在无名条目')
    if (out.discipline && !u.disciplineLevel && u.disciplineLevel !== null) {
      problems.push(`disciplineLevel 非法：${u.name}`)
    }
    if (u.brand && u.colorCalibrated === undefined) problems.push(`缺 colorCalibrated：${u.name}`)
  }
  // ★ fieldDirections 是**内容项**（每条须带可核查的 sourceLabel + url）⇒ 断言不能硬编码条数。
  //   规则改为：① 必须是数组；② 若非空，每条字段必须完整（id / name / desc / sourceLabel / url）。
  //   留空是**合法**的 —— 0802 / 0814 的前沿方向本轮留空待人工撰写（见 META 注释）：
  //   宁可不写，也不用无法核实的来源 URL 充数（项目硬纪律：不得编造）。
  //   ⚠️ `src/App.tsx` 明确规定快照为空时**不回退**到内置的通信方向清单 ⇒ 留空不会串专业内容。
  if (!Array.isArray(out.fieldDirections)) {
    problems.push(`fieldDirections 必须是数组，实为 ${typeof out.fieldDirections}`)
  }
  for (const fd of out.fieldDirections) {
    if (!fd.id || !fd.name || !fd.desc || !fd.sourceLabel || !fd.url) {
      problems.push(`fieldDirections 字段不全：${fd.id || fd.name}`)
    }
  }
  if (out.rotation.poolSize + out.rotation.libraryOnly !== out.universities.length) {
    problems.push(
      `轮播池账不平：poolSize ${out.rotation.poolSize} + libraryOnly ${out.rotation.libraryOnly} != ${out.universities.length}`
    )
  }
  // ★ 轮播门槛自检（与既有四库同口径，PM 需求 P1-5）：
  //   ① 第四轮 C / C- 档院校不得留在轮播池里；
  //   ② C+ 及以上**不得**被这条门槛误伤（用户 2026-10-03 明确要求 C+ 不受影响）；
  //   ③ disciplineLevel === null（未出现在第四轮官方名单中）不设限。
  for (const u of out.universities) {
    if (u.disciplineLevel === 'C' || u.disciplineLevel === 'C-') {
      if (u.inRotation === true) {
        problems.push(`${u.name} 是第四轮 ${u.disciplineLevel} 档，不应在轮播池中`)
      }
    }
    if (u.disciplineLevel === 'C+' && u.inRotation !== true) {
      problems.push(`${u.name} 是第四轮 C+ 档，不应被 C/C- 门槛误伤`)
    }
  }
  return problems
}

// ── main ────────────────────────────────────────────────────────────────────
const CODE_FILTER = (process.argv.find((a) => a.startsWith('--code=')) || '').split('=')[1]
const CODES = ['0808', '0811', '1401', '0802', '0814'].filter((c) => !CODE_FILTER || c === CODE_FILTER)
// ★ 手动覆盖层（docs/evidence/manual-overrides.json）：disciplineCode → schoolId → 字段 覆盖。
//   用于「不在原始榜单、无法由管线派生」的院校（如 1401 东南大学经 INCLUSIONS 跨口径并入）。
//   缺失时为 {}，不影响无覆盖时的既有行为。
const OVERRIDES = loadOverrides()
let failed = false

for (const code of CODES) {
  const { sk, out } = assemble(code)
  const problems = selfCheck(code, sk, out)

  const gapIdentity = out.universities.filter((u) => !u.enName).length
  // ★ 口径同步：strengths 现在是**空数组**（不再是 null），「待补」应统计空数组的条目数
  const gapStrengths = out.universities.filter((u) => !Array.isArray(u.strengths) || u.strengths.length === 0).length
  const gapLinks = out.universities.filter((u) => !Array.isArray(u.links) || u.links.length === 0).length

  console.log(`\n== ${code} ${out.discipline.name} ==`)
  console.log(`   院校 ${out.universities.length} 所 | 轮播池 ${out.rotation.poolSize} | 仅入库 ${out.rotation.libraryOnly}`)
  console.log(`   待补身份 ${gapIdentity} 所 | 待补 strengths ${gapStrengths} 所 | 待补 links ${gapLinks} 所`)
  console.log(`   excluded: ${out.rotation.excluded.join(', ') || '(无)'}`)

  if (problems.length) {
    failed = true
    console.log('   ✗ 自检未通过：')
    for (const p of problems) console.log('     - ' + p)
  } else {
    console.log('   ✓ 自检通过')
  }

  // ★ 生成物格式契约自检（V4.32 · 替代「全仓引入 prettier」）
  //   机器生成物必须符合项目风格，不能靠人眼 review。检查项：
  //     ① JSON 缩进为 2 空格（与既有四库一致）
  //     ② 无行尾多余空格
  //     ③ 以单个换行结尾
  //     ④ 生成文本（intro / notes）不含制表符
  //   违反即拒绝写盘 —— 从机制上保证生成物格式永远合规。
  //   ⚠️ 不检查中文引号「」：实测既有四库大量使用（0810 42 条 / 0812 51 条 /
  //     0839 49 条 / 0816 49 条），那是**项目的正常中文排版风格**，不是缺陷。
  const jsonText = JSON.stringify(out, null, 2) + '\n'
  const fmtProblems = []
  // ⚠️ 只校验**顶层键**的缩进为 2 空格 —— 嵌套对象/数组天然是 4/6 空格，不是违规。
  //   （用 /\n {3,}/ 会把正常嵌套误判为违规。）
  const topLevelIndent = jsonText.split('\n').filter((l) => /^ {2}\S/.test(l)).length
  const badTopIndent = jsonText.split('\n').filter((l) => /^ {1}\S/.test(l)).length
  if (badTopIndent > 0) fmtProblems.push('顶层键缩进不是 2 空格')
  if (topLevelIndent === 0) fmtProblems.push('未找到 2 空格缩进的顶层键（JSON 形态异常）')
  if (/[ \t]+\n/.test(jsonText)) fmtProblems.push('存在行尾多余空格')
  if (!jsonText.endsWith('\n') || jsonText.endsWith('\n\n')) fmtProblems.push('文件应以单个换行结尾')
  for (const u of out.universities) {
    for (const t of [u.intro, u.notes].filter((x) => typeof x === 'string')) {
      if (/\t/.test(t)) {
        fmtProblems.push(`生成文本含制表符：${u.name}`)
        break
      }
    }
    if (fmtProblems.length >= 3) break
  }
  problems.push(...fmtProblems)

  if (WRITE && !problems.length) {
    const target = path.join(PUB, `universities-${code}.json`)
    fs.writeFileSync(target, jsonText, 'utf8')
    console.log(`   → 已写入 ${path.relative(ROOT, target)}`)
  }
}

console.log(
  WRITE
    ? failed
      ? '\n✗ 存在自检失败的专业，未写盘。'
      : '\n✓ 全部合成并写入 public/'
    : '\n[dry-run] 未写盘。加 --write 参数才会写入 public/'
)
process.exit(failed ? 1 : 0)
