/**
 * 只读脚本：给 9 个专业库中的 136 所院校打「院校层次」标签。
 * 数据源（权威，可追溯）：
 *  - 985（39 所）/ 211（116 所）：微言教育（教育部官方号）转载 https://app.gaokaozhitongche.com/news/h/p2NMn6Vw
 *  - 双一流（147 所，第二轮 2022）：教育部原文照录 https://www.tianfuluopan.com/gaokao/double-first-class
 *    教育部原文 http://www.moe.gov.cn/srcsite/A22/s7065/202202/t20220211_598710.html
 * 输出到 stdout，不写任何数据文件；生成清单交用户过目后再决定是否落盘。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PUB = path.join(ROOT, 'public');
const CODES = ['0810', '0812', '0839', '0816', '0808', '0811', '1401', '0802', '0814'];

// ---------- 1. 985 名单（39 所，微言教育）----------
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

// ---------- 2. 211 名单（116 所，微言教育）----------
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

// ---------- 3. 双一流 147 所：从权威页面原文解析 ----------
const DUALLIST_SRC = 'C:/Users/32573/AppData/Local/Temp/dsh-spill-6bOAVy/session-b028b42d6814/1b23bf67631d-web_fetch.txt';
const raw = fs.readFileSync(DUALLIST_SRC, 'utf8');
const dualSet = new Set();
// 页面格式：**[学校名](/gaokao/schools/NNNNN)** —— 只取带高校链接的条目
for (const m of raw.matchAll(/\*\*\[([^\]]+)\]\(\/gaokao\/schools\/\d+\)\*\*/g)) {
  const name = m[1].trim();
  if (name.length > 1 && name.length < 20) dualSet.add(name);
}
// 军校三条（页面正文无 /gaokao/schools/ 链接，手工补入，均为双一流）
for (const n of ['国防科技大学', '海军军医大学', '空军军医大学']) dualSet.add(n);

// ---------- 4. 读 9 库去重院校 ----------
const allSchools = new Set();
for (const c of CODES) {
  const j = JSON.parse(fs.readFileSync(path.join(PUB, `universities-${c}.json`), 'utf8'));
  for (const u of j.universities) allSchools.add(u.name);
}
const schools = [...allSchools].sort((a, b) => a.localeCompare(b, 'zh'));

// ---------- 5. 打标签 ----------
const s985 = new Set(JIAOYU_985), s211 = new Set(JIAOYU_211);
const tierOf = (n) => {
  const is985 = s985.has(n), is211 = s211.has(n), isDual = dualSet.has(n);
  const tier = is985 ? '985' : is211 ? '211(非985)' : isDual ? '双一流(非985/211)' : '其他';
  return { n, is985, is211, isDual, tier };
};
const tagged = schools.map(tierOf);

// ---------- 6. 输出 ----------
console.log(`=== 名单规模核对 ===`);
console.log(`985=${s985.size} 211=${s211.size} 双一流(解析)=${dualSet.size}`);
console.log(`9 库去重院校=${schools.length}`);
console.log(`\n=== 层次分布 ===`);
const dist = {};
for (const t of tagged) dist[t.tier] = (dist[t.tier] || 0) + 1;
for (const [k, v] of Object.entries(dist)) console.log(`${k}: ${v}`);

console.log(`\n=== 136 所逐校标签（tier | 985/211/双一流 标志）===`);
for (const t of tagged) {
  console.log(`${t.tier.padEnd(18)} | ${t.n} | ${t.is985 ? '985 ' : ''}${t.is211 ? '211 ' : ''}${t.isDual ? '双一流' : ''}`);
}

console.log(`\n=== 存疑/需人工确认 ===`);
const suspicious = tagged.filter(t => !t.is985 && !t.is211 && !t.isDual);
console.log(`无标签（既非985/211/双一流）共 ${suspicious.length} 所：`);
for (const t of suspicious) console.log(`  ${t.n}`);
// 军校特殊：不在教育部普通高校名单，但部分属双一流
console.log(`\n军校类（教育部普通高校名单外，需单独判断）：`);
for (const t of tagged) {
  if (/军|兵|舰艇|工程大学|信息工程大学/.test(t.n)) console.log(`  ${t.n} -> ${t.tier}`);
}
