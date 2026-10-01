/**
 * 通信前沿方向（V3 §A3 / §3.1 N07）
 * 6 个跨校通用方向：名称 + 一句话说明 + 权威来源外链。
 * 不随院校轮换变化；点击标题经 uni:openLink → shell.openExternal 用系统浏览器打开。
 */
import type { FieldDirection } from '../types'

export const fieldDirections: FieldDirection[] = [
  {
    id: '6g-terahertz',
    index: 1,
    name: '6G 与太赫兹通信',
    desc: '面向 2030 的下一代移动通信，峰值速率与频谱效率再提升一个量级，太赫兹频段是关键的增量频谱。',
    sourceLabel: 'IMT-2030',
    url: 'https://www.imt2030.org.cn/'
  },
  {
    id: 'integrated-network',
    index: 2,
    name: '空天地海一体化网络',
    desc: '卫星、高空平台、地面蜂窝与海洋通信统一组网与统一协议，实现全域无缝覆盖。',
    sourceLabel: '3GPP NTN',
    url: 'https://www.3gpp.org/'
  },
  {
    id: 'isac',
    index: 3,
    name: '通感一体化 ISAC',
    desc: '通信与感知共用一套波形与硬件，让基站同时具备雷达般的探测与成像能力。',
    sourceLabel: 'IEEE ComSoc',
    url: 'https://www.comsoc.org/'
  },
  {
    id: 'leo-satellite',
    index: 4,
    name: '卫星互联网与低轨星座',
    desc: '大规模低轨星座提供全球宽带接入，星间链路、星上处理与相控阵天线是核心技术。',
    sourceLabel: 'CCSA',
    url: 'https://www.ccsa.org.cn/'
  },
  {
    id: 'ris',
    index: 5,
    name: '智能超表面 RIS',
    desc: '用可编程电磁表面主动重构无线信道，以极低成本突破覆盖盲区与能耗瓶颈。',
    sourceLabel: 'IEEE Xplore',
    url: 'https://ieeexplore.ieee.org/'
  },
  {
    id: 'qkd',
    index: 6,
    name: '量子通信与 QKD',
    desc: '基于量子密钥分发的无条件安全通信，正从城域骨干向星地链路规模化演进。',
    sourceLabel: '中科院量子院',
    url: 'https://www.quantumcas.ac.cn/'
  }
]

export default fieldDirections
