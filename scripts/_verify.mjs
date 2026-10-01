import { readFileSync, writeFileSync } from 'node:fs';
const base = 'D:/ForeEcho/WorkBuddy/2026-09-29-16-41-32/study-planner';
const d = JSON.parse(readFileSync(base + '/public/universities.json', 'utf8'));
const h = readFileSync(base + '/docs/配色方案总览.html', 'utf8');
const out = [];
const say = (s) => out.push(s);

for (const t of ['html', 'head', 'body', 'style']) {
  const o = (h.match(new RegExp('<' + t + '[ >]', 'g')) || []).length;
  const c = (h.match(new RegExp('</' + t + '>', 'g')) || []).length;
  say(`tag ${t}: ${o}/${c} ${o === c ? 'OK' : 'MISMATCH'}`);
}
say(`div: ${(h.match(/<div[ >]/g) || []).length}/${(h.match(/<\/div>/g) || []).length}`);
say(`article: ${(h.match(/<article[ >]/g) || []).length}/${(h.match(/<\/article>/g) || []).length}`);
say(`tr: ${(h.match(/<tr>/g) || []).length}`);
say(`cards: ${(h.match(/id="card-/g) || []).length}`);
say(`external refs: ${(h.match(/(src|href)="https?:/g) || []).length}`);
say(`bytes: ${Buffer.byteLength(h, 'utf8')}`);

const want = { tsinghua:'A', bupt:'A+', sjtu:'A', uestc:'A+', xidian:'A', nudt:'A', bjtu:'A-', seu:'A-', bit:'A-', hit:'A-', beihang:'A-', ucas:'A', zju:'B+', pku:'B+', ustc:'B+', hust:'B+', njupt:'B+', whu:'B', tju:'B+', sysu:'B-' };
const bad = [];
for (const u of d.universities) {
  const head = `lib=${u.disciplineLevel} expect=${want[u.id]}`;
  bad.push(`${u.id} ${u.name}: ${head} ${want[u.id] === u.disciplineLevel ? 'OK' : '<< MISMATCH'}`);
}
say('--- disciplineLevel reconciliation ---');
say(bad.join('\n'));

const pending = d.universities.filter((u) => !u.brand || u.brand.primary === null);
say('--- pending list ---');
say(pending.map((u) => `${u.id} ${u.name} ${u.disciplineLevel}`).join('\n'));
say('pending are all <= B+? ' + pending.every((u) => !['A+', 'A', 'A-'].includes(u.disciplineLevel)));

writeFileSync(base + '/docs/_verify.txt', out.join('\n'), 'utf8');
