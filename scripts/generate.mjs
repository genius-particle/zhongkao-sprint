import { repoUrl } from './paths.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { buildKnowledge } from '../planner/knowledge.mjs';
import { publish } from '../catalog/catalog.mjs';

function load(folder) {
  const root = new URL('./' + folder + '/', repoUrl);
  return readdirSync(root).filter(name => name.endsWith('.json')).sort()
    .map(name => JSON.parse(readFileSync(new URL(name, root), 'utf8')));
}

const { catalog, items, drills, bank } = publish({
  items: load('content-v2'), drills: load('drills'), bank: load('bank'),
});
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(catalog));
} else {
  const { topics } = buildKnowledge({ items: [...items, ...drills, ...bank] });
  for (const map of Object.values(catalog.subjects)) {
    const points = Object.values(map.map_data.t);
    const count = topics.filter(p => p.subject === map.subject_id && p.skills.length).length;
    console.log(map.subject_name, {
      考点: points.length,
      领域: map.map_data.domains.length,
      先修: map.map_data.d.length,
      辅助诊断: map.map_data.auxiliary.length,
      后续: points.flatMap(p => p.unlocks).length,
      有课点: points.filter(p => p.courseCount).length,
      参考课程关联: points.reduce((n, p) => n + p.courseCount, 0),
      可选专项考点: count,
      有可见题考点: points.filter(p => p.courses.length).length,
      可见题数: new Set(points.flatMap(p => p.courses)).size,
    });
  }
}
