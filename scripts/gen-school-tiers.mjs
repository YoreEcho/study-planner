/**
 * 生成 public/school-tiers.json —— 院校层次标签权威表（单一数据源）。
 * 数据源（权威，可追溯）：
 *  - 985（39 所）/ 211（116 所）：微言教育（教育部官方号）转载 https://app.gaokaozhitongche.com/news/h/p2NMn6Vw
 *  - 双一流（147 所，第二轮 2022）：教育部原文 http://www.moe.gov.cn/srcsite/A22/s7065/202202/t20220211_598710.html
 *    名单照录自 https://www.tianfuluopan.com/gaokao/double-first-class
 * 用途：入池回缩至 40 所时的第三顺位「院校层次」并列决胜键。
 * lists = 权威原始名单（可核对/可追溯）；schools = 由 lists 派生的 9 库 136 所查找表（供代码消费）。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PUB = path.join(ROOT, 'public');
const CODES = ['0810', '0812', '0839', '0816', '0808', '0811', '1401', '0802', '0814'];

// 985 名单（39 所，微言教育）
const JIAOYU_985 = `清华大学 北京大学 中国人民大学 北京理工大学 北京航空航天大学 中央民族大学 北京师范大学 中国农业大学
天津大学 南开大学
复旦大学 上海交通大学 同济大学 华东师范大学
重庆大学
四川大学 电子科技大学
湖南大学 国防科技大学 中南大学
厦门大学
中国科学技术大学
南京大学 东南大学
哈尔滨工业大学
浙江大学
西安交通大学 西北农林科技大学 西北工业大学
华中科技大学 武汉大学
中国海洋大学 山东大学
吉林大学
大连理工大学 东北大学
华南理工大学 中山大学
兰州大学`.split(/\s+/).filter(Boolean);

// 211 名单（116 所，微言教育）
const JIAOYU_211 = `清华大学 北京大学 中国人民大学 北京交通大学 北京工业大学 北京航空航天大学 北京理工大学 北京科技大学 北京化工大学 北京邮电大学 中国农业大学 北京林业大学 中国传媒大学 中央民族大学 北京师范大学 中央音乐学院 对外经济贸易大学 北京中医药大学 北京外国语大学 中国地质大学（北京） 中国矿业大学（北京） 中国石油大学（北京） 中国政法大学 中央财经大学 华北电力大学 北京体育大学
复旦大学 海军军医大学 上海外国语大学 华东师范大学 上海大学 东华大学 上海财经大学 华东理工大学 同济大学 上海交通大学
南开大学 天津大学 天津医科大学
重庆大学 西南大学
华北电力大学（保定） 河北工业大学
太原理工大学
内蒙古大学
大连理工大学 东北大学 辽宁大学 大连海事大学
吉林大学 延边大学 东北师范大学
哈尔滨工业大学 哈尔滨工程大学 东北农业大学 东北林业大学
南京大学 东南大学 苏州大学 南京师范大学 中国矿业大学 中国药科大学 河海大学 南京理工大学 江南大学 南京农业大学 南京航空航天大学
浙江大学
中国科学技术大学 安徽大学 合肥工业大学
厦门大学 福州大学
南昌大学
山东大学 中国海洋大学 中国石油大学（华东）
郑州大学
武汉大学 华中科技大学 武汉理工大学 中南财经政法大学 华中师范大学 华中农业大学 中国地质大学（武汉）
湖南大学 中南大学 湖南师范大学 国防科技大学
中山大学 暨南大学 华南理工大学 华南师范大学
广西大学
四川大学 西南交通大学 电子科技大学 四川农业大学 西南财经大学
云南大学
贵州大学
西北大学 西安交通大学 西北工业大学 长安大学 西北农林科技大学 陕西师范大学 西安电子科技大学 空军军医大学
兰州大学
宁夏大学 青海大学 海南大学 西藏大学 新疆大学 石河子大学`.split(/\s+/).filter(Boolean);

// 双一流 147 所：从教育部原文照录页解析（带 /gaokao/schools/ 链接的条目）
const DUALLIST_SRC = 'C:/Users/32573/AppData/Local/Temp/dsh-spill-6bOAVy/session-b028b42d6814/1b23bf67631d-web_fetch.txt';
const raw = fs.readFileSync(DUALLIST_SRC, 'utf8');
const dualList = [];
for (const m of raw.matchAll(/\*\*\[([^\]]+)\]\(\/gaokao\/schools\/\d+\)\*\*/g)) {
  const name = m[1].trim();
  if (name.length > 1 && name.length < 20 && !dualList.includes(name)) dualList.push(name);
}
for (const n of ['国防科技大学', '海军军医大学', '空军军医大学']) {
  if (!dualList.includes(n)) dualList.push(n);
}

const s985 = new Set(JIAOYU_985), s211 = new Set(JIAOYU_211), sDual = new Set(dualList);

// 规模自检（防止名单解析回归）
if (s985.size !== 39) throw new Error(`985 名单应为 39 所，实得 ${s985.size}`);
if (s211.size !== 116) throw new Error(`211 名单应为 116 所，实得 ${s211.size}`);
if (sDual.size !== 147) throw new Error(`双一流名单应为 147 所，实得 ${sDual.size}`);

// 读 9 库去重院校
const allSchools = new Set();
for (const c of CODES) {
  const j = JSON.parse(fs.readFileSync(path.join(PUB, `universities-${c}.json`), 'utf8'));
  for (const u of j.universities) allSchools.add(u.name);
}
const schools = [...allSchools].sort((a, b) => a.localeCompare(b, 'zh'));
if (schools.length !== 136) throw new Error(`9 库去重院校应为 136 所，实得 ${schools.length}`);

// 派生查找表
const schoolsMap = {};
const dist = {};
for (const n of schools) {
  const is985 = s985.has(n), is211 = s211.has(n), isDual = sDual.has(n);
  const tier = is985 ? '985' : is211 ? '211' : isDual ? 'dual' : 'other';
  dist[tier] = (dist[tier] || 0) + 1;
  schoolsMap[n] = { tier, is985, is211, isDual };
}

const out = {
  meta: {
    version: '1.0',
    generatedAt: new Date().toISOString(),
    purpose: '入池回缩至 40 所时第三顺位「院校层次」并列决胜键',
    tierOrder: ['985', '211', 'dual', 'other'],
    tierMeaning: { '985': '985 工程院校', '211': '211 工程院校（非985）', 'dual': '双一流建设高校（非985/211）', 'other': '其他普通院校' },
    sources: [
      { list: '985', count: 39, publisher: '微言教育（教育部官方号）', url: 'https://app.gaokaozhitongche.com/news/h/p2NMn6Vw' },
      { list: '211', count: 116, publisher: '微言教育（教育部官方号）', url: 'https://app.gaokaozhitongche.com/news/h/p2NMn6Vw' },
      { list: 'dual', count: 147, publisher: '教育部（第二轮 2022）', url: 'http://www.moe.gov.cn/srcsite/A22/s7065/202202/t20220211_598710.html', mirror: 'https://www.tianfuluopan.com/gaokao/double-first-class' }
    ],
    schoolCount: schools.length,
    tierDistribution: dist,
    note: '军校（国防科大/海军军医/空军军医）在双一流名单内单列；其余军校与中外合作院校不在 985/211/双一流名单，标 other。'
  },
  lists: {
    '985': JIAOYU_985,
    '211': JIAOYU_211,
    'dual': dualList
  },
  schools: schoolsMap
};

const dest = path.join(PUB, 'school-tiers.json');
const backup = dest + '.bak';
if (fs.existsSync(dest)) fs.copyFileSync(dest, backup);
fs.writeFileSync(dest, JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log(`已写入 ${dest}`);
console.log(`名单规模: 985=${s985.size} 211=${s211.size} 双一流=${sDual.size}`);
console.log(`院校标签: ${schools.length} 所, 分布=${JSON.stringify(dist)}`);
// 回读校验
const back = JSON.parse(fs.readFileSync(dest, 'utf8'));
if (Object.keys(back.schools).length !== 136) throw new Error('回读校验失败：schools 条目数不符');
console.log('回读校验通过：schools=136');
