// 历史数学试点只含最初的 12 点 24 条路径。汇总和回放共用边界。
const laterSkills = new Set(['mt_8b_ch23_004/分段计算用量与时间',
  'mt_9a_ch21_005/根据面积还原尺寸', 'mt_9a_ch25_002/按不同条件筛选有序结果']);

export function inMathPilot(subject, topic, name) {
  return subject === 'math' && !laterSkills.has(topic + '/' + name);
}
