// 只描述题目用途和所属技能。每次回放都使用合成记录，与浏览器的练习进度无关。
export const MASTERY_TRACKS = [{ topic: 'line', skill: '判断增减性' }];

function drill(item_id, title, purpose) {
  return {
    item_id, title, purpose, ...MASTERY_TRACKS[0],
    subject: 'math', grading: 'server', href: '#' + item_id,
  };
}

export const KNOWLEDGE = {
  line: {
    topic_id: 'line',
    topic_name: '一次函数',
    coursewares: [],
    practice: [drill('practice', '独立练习', 'practice')],
    retest: [
      drill('next', '隔日巩固', 'retest'),
      drill('retry', '巩固补测', 'retest'),
      drill('transfer', '延迟变式', 'retest'),
    ],
  },
};

export const RETEST_STAGES = { next: 'next', retry: 'next', transfer: 'transfer' };
