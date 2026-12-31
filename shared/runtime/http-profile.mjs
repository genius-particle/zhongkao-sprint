import { activityList } from './activities.mjs';
import { countdown } from '../../catalog/cockpit.mjs';
import { paperLinks } from '../../planner/detail.mjs';
import { reply } from './http-reply.mjs';

// 考点状态事件旧字段映射（对照旧 profile 服务口径）：label/tone 与北京时间展示。
const pointLabels = { learning: '标了在学', lit: '标了拿下', weak: '标了薄弱', none: '清回没学' };
const pointTones = { learning: 'gold', lit: 'green', weak: 'red', none: 'gray' };

function formatWhen(at) {
  const time = Date.parse(at);
  if (!Number.isFinite(time)) return String(at ?? '');
  const local = new Date(time + 8 * 3600000);
  const now = new Date(Date.now() + 8 * 3600000);
  const clock = local.getUTCHours().toString().padStart(2, '0') + ':' +
    local.getUTCMinutes().toString().padStart(2, '0');
  const day = (local.getUTCFullYear() !== now.getUTCFullYear() ? local.getUTCFullYear() + '年' : '') +
    (local.getUTCMonth() + 1) + '月' + local.getUTCDate() + '日';
  return day + ' ' + clock;
}

// 动态存档旧字段映射：nick 为真实会话本人，演示用户不冒用他人；回链只给在册考点；
// first_transfer 用反馈模块的真实首达值；新字段与旧别名同源同值。
function archiveView(archive, feedback, catalog, member) {
  const href = pid => catalog?.knowledgePages?.includes(pid) ? '/knowledge/' + pid : null;
  const link = row => ({ id: row.pid, pid: row.pid, name: row.name, subject: row.subject,
    href: href(row.pid), is_math: row.subject === 'math' });
  return {
    ...archive,
    feedback,
    nick: member?.nickname ?? '',
    first_transfer: feedback?.firstTransfer ?? null,
    // 年卷错问按原题位/分问回链，pid 只取 selfTests 明确映射；多考点关联不重复计次。
    mistakes: paperLinks(catalog, archive.mistakes),
    point_events: archive.pointEvents.map(row => ({
      pid: row.pid, name: row.name, action: row.action, from: row.from,
      label: pointLabels[row.action] ?? row.action, tone: pointTones[row.action] ?? 'gray',
      when: formatWhen(row.at), when_iso: row.at, href: href(row.pid),
    })),
    learning_items: archive.learningItems.map(row => ({ ...link(row), why: '标为在学' })),
    suggested_items: archive.suggestedItems.map(row => ({ ...link(row), why: '标为薄弱' })),
    signal_note: '',
    legacy_key: 'profile.v1',
  };
}

export function studyReply(snapshot, catalog) {
  return reply(200, {
    ...snapshot, subjects: catalog?.summaries, dday: countdown(snapshot.date, true), activities: activityList,
    archive: { ...snapshot.archive, mistakes: paperLinks(catalog, snapshot.archive.mistakes) },
  });
}

export function handleArchive(practice, user, catalog, member) {
  const snapshot = practice.study(user, false);
  return reply(200, archiveView(snapshot.archive, snapshot.feedback, catalog, member));
}

export function readProfile(practice, user) {
  if (!practice.hasProfile(user)) return reply(404, { error: 'not found' });
  return reply(200, practice.profileSnapshot(user), 'raw');
}
