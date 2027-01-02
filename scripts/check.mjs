import { examArchive, examDir, examIndex, readExamFile } from './lib/exam-pack.mjs';
import { repoRoot } from './paths.mjs';
import { isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkItem } from '../catalog/quality.mjs';
import { buildIcons } from './generate-pwa-icons.mjs';
import {
  normalizeDocText, validateAgentsDoc, validateClaudeEntrypoint, validateClaudeSkillStub, validateDocRefs,
} from './lib/onboarding-docs.mjs';

export const generated = new Set(['.local', '.tanstack', '.cloudflare', 'node_modules']);

export const files = new Set([
  '.gitattributes', 'AGENTS.md', 'CLAUDE.md',
  'scripts/lib/exam-pack.mjs', 'tests/scripts/exam-pack.test.mjs',
  examDir + 'index.json', examDir + examArchive,
  'DEPLOYMENT.md', 'scripts/deploy.mjs', 'scripts/deployment.mjs', 'tests/scripts/deployment.test.mjs',
  'src/studyFetch.ts', 'src/AccessNotice.tsx', 'tests/browser/access.test.mjs',
  'shared/runtime/access.mjs', 'tests/runtime/access.test.mjs',
  'LICENSE', 'CONTENT-LICENSE.md', 'STUDY.md', 'CONTRIBUTING.md', 'SECURITY.md', '.github/workflows/ci.yml',
  'scripts/check-node.mjs', 'scripts/lib/route-tree.mjs',
  'scripts/lib/onboarding-docs.mjs', 'tests/scripts/onboarding.test.mjs',
  '.agents/skills/content-change/SKILL.md', '.agents/skills/dual-host-check/SKILL.md',
  '.claude/skills/content-change/SKILL.md', '.claude/skills/dual-host-check/SKILL.md',
  'biome.json', 'scripts/source-check.mjs', 'scripts/app-check.mjs', 'scripts/brand-sync.mjs', 'scripts/bundle-budget.mjs',
  'tests/scripts/brand-sync.test.mjs',
  'shared/product-title.mjs',
  'scripts/browser/fixture-check.mjs',
  'scripts/browser/fixtures.mjs',
  'scripts/browser/full.mjs',
  'scripts/browser/public-smoke.mjs',
  'scripts/browser/http-check.mjs',
  'scripts/browser/managed-hosts.mjs',
  'scripts/browser/position-check.mjs',
  'scripts/browser/progress.mjs',
  'scripts/browser/pwa-check.mjs',
  'scripts/browser/routes-check.mjs',
  'scripts/browser/synthetic-lessons.mjs',
  'scripts/browser/web-check.mjs',
  'tests/browser/full.test.mjs',
  'scripts/browser/dual-host.mjs', 'tests/quality/quality-cases.mjs',
  'scripts/browser/common.mjs', 'tests/scripts/browser-common.test.mjs',
  'scripts/paths.mjs', 'tests/layout.test.mjs',
  'shared/runtime/activities.mjs', 'shared/runtime/attempts.mjs', 'tests/runtime/attempts.test.mjs', 'scripts/browser/activity-check.mjs',
  'shared/board.mjs', 'shared/device.mjs', 'tests/runtime/board.test.mjs',
  'src/Workshop.tsx', 'src/SceneBoard.tsx', 'src/workshop.css',
  'shared/runtime/player.mjs', 'tests/runtime/player.test.mjs', 'scripts/browser/player-check.mjs',
  'PLAYER-DESIGN.md', 'tests/runtime/personal-photo.test.mjs',
  'shared/runtime/player-ref.mjs', 'tests/runtime/player-ref.test.mjs',
  'shared/runtime/personal-core.mjs', 'tests/runtime/personal-core.test.mjs',
  'src/personal/store.ts', 'src/personal/image.ts', 'src/personal/PersonalQuestions.tsx', 'src/personal.css',
  'src/player/PlayerStage.tsx', 'src/routes/personal.tsx', 'scripts/browser/personal-check.mjs',
  'src/routes/item.$id.tsx', 'src/QuestionMedia.tsx', 'src/player.css',
  'catalog/concepts.json', 'catalog/lessons.json', 'planner/detail.mjs', 'tests/planner/detail.test.mjs',
  'src/routes/knowledge.$topic.tsx',
  'catalog/catalog.mjs', 'tests/catalog/catalog.test.mjs', 'scripts/generate.mjs',
  'catalog/quality.mjs', 'scripts/quality.mjs', 'tests/catalog/quality.test.mjs',
  'catalog/cockpit.mjs', 'tests/catalog/cockpit.test.mjs',
  'planner/point-state.mjs', 'catalog/point-progress.mjs', 'src/Identity.tsx', 'src/offline.ts',
  'shared/runtime/identity.mjs', 'tests/runtime/identity.test.mjs', 'scripts/invite.mjs', 'tests/browser/offline.test.mjs',
  'catalog/exam-tags.json', 'catalog/exams.mjs', 'tests/catalog/exams.test.mjs',
  'catalog/paper-practice.json', 'scripts/browser/exam-check.mjs',
  'papers/math.mjs', 'tests/papers/math.test.mjs', 'src/routes/solve_.$year.tsx',
  'src/routes/solve_.$year.index.tsx',
  'papers/math-steps.json', 'tests/papers/math-http.test.mjs',
  'scripts/browser/math-paper-check.mjs', 'scripts/browser/contrast.mjs',
  'scripts/browser/ui-check.mjs', 'tests/browser/ui.test.mjs',
  'src/MathPaper.tsx', 'src/math-paper.css', 'src/paper-shell.css',
  'src/answerSubmission.ts', 'tests/browser/answer-submission.test.mjs',
  'src/positionSave.ts', 'tests/browser/position-save.test.mjs',
  'src/ExamDocs.tsx', 'src/PaperPractice.tsx', 'src/exams.css',
  'src/routes/solve_.$year.$q.tsx', 'src/routes/solve_.chem.$year.tsx',
  'src/routes/solve_.chem.tsx', 'src/routes/solve_.physics.tsx', 'src/routes/solve_.physics.$year.tsx',
  'src/routes/solve_.chem.index.tsx', 'src/routes/solve_.physics.index.tsx',
  'papers/science.mjs', 'tests/papers/science.test.mjs', 'tests/papers/science-http.test.mjs',
  'papers/chemistry-samples.json', 'papers/physics-samples.json', 'src/SciencePaper.tsx', 'src/science-paper.css',
  'scripts/browser/science-paper-check.mjs',
  'src/cockpitOrigin.ts', 'src/PointState.tsx',
  'catalog/subjects.json', 'catalog/topics.json', 'catalog/manifest.json', 'catalog/mounts.json',
  'catalog/news.json', 'catalog/contents.json', 'catalog/slices.json', 'catalog/README.md',
  'shared/runtime/explain.mjs', 'tests/runtime/explain.test.mjs', 'tests/runtime/explanation-flow.test.mjs', 'scripts/recovery.mjs', 'tests/scripts/recovery.test.mjs',
  'planner/time.mjs', 'tests/planner/time.test.mjs', 'src/useStudyTime.ts',
  'planner/parts.mjs', 'tests/planner/parts.test.mjs', 'tests/runtime/reports.test.mjs',
  'catalog/news.mjs', 'src/Reports.tsx', 'src/reports.css', 'src/routes/news.tsx', 'src/routes/cockpit.parts.tsx',
  'planner/review.mjs', 'tests/planner/review.test.mjs', 'src/Review.tsx', 'src/review.css',
  'scripts/replay.mjs', 'tests/scripts/replay.test.mjs',
  'scripts/export-local.mjs', 'tests/scripts/export-local.test.mjs',
  'scripts/release/lib.mjs', 'scripts/release/cli.mjs', 'tests/release/release.test.mjs', 'scripts/release/rehearsal.mjs', 'tests/release/rehearsal.test.mjs',
  'shared/notation.mjs', 'tests/shared/notation.test.mjs',
  'shared/runtime/item-assets.mjs', 'shared/lessons/legacy-lessons.mjs', 'tests/lessons/legacy-lessons.test.mjs', 'shared/lessons/lesson-wiring.mjs',
  'shared/lessons/legacy-math.mjs', 'shared/lessons/legacy-grade.mjs', 'shared/lessons/legacy-units.mjs',
  'shared/lessons/exam-bindings.json', 'shared/lessons/original-exam.mjs', 'scripts/import-exams.mjs', 'tests/lessons/original-exam.test.mjs',
  'shared/lessons/legacy-question.mjs', 'shared/lessons/legacy-boards.mjs',
  'scripts/legacy-quality.mjs', 'tests/lessons/legacy-quality.test.mjs',
  'scripts/lib/legacy-quality-item.mjs', 'scripts/lib/legacy-quality-rules.mjs',
  'shared/lessons/lesson-runtime.mjs', 'tests/lessons/lesson-runtime.test.mjs', 'shared/lessons/staged-lessons.mjs', 'scripts/browser/legacy-lesson-check.mjs',
  '.gitignore', 'README.md', 'SPEC.md', 'NOTICE.md', 'THIRD_PARTY_NOTICES.txt', 'scripts/check.mjs', '.gitea/workflows/ci.yml',
  'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'product.config.json', 'tsconfig.json', 'vite.config.ts', 'cloudflare.config.ts', 'scripts/server.mjs', 'tests/scripts/test.mjs',
  'public/manifest.webmanifest', 'public/sw.js', 'public/offline.html', 'scripts/generate-pwa-icons.mjs', 'tests/browser/pwa.test.mjs',
  'public/icons/icon-192.png', 'public/icons/icon-512.png',
  'public/icons/icon-maskable-192.png', 'public/icons/icon-maskable-512.png', 'public/icons/apple-touch-icon.png',
  'tests/content/phys.test.mjs', 'tests/content/chem.test.mjs', 'tests/content/math.test.mjs', 'tests/content/integrated.test.mjs', 'tests/content/multipart.test.mjs',
  'shared/runtime/bank-graphs.mjs', 'tests/content/bank-graphs.test.mjs', 'src/BankGraph.tsx', 'src/Formula.tsx', 'src/keyed.ts', 'src/useRefresh.ts', 'src/formula.css',
  'src/Bank.tsx', 'src/bank.css',
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/chem-classification-' + s + '.json'),
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/chem-conservation-' + s + '.json'),
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/chem-element-' + s + '.json'),
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/chem-solution-' + s + '.json'),
  ...['basic', 'next', 'retest', 'transfer'].map(s => 'bank/integrated-linear-' + s + '.json'),
  ...['basic', 'next', 'retest', 'transfer'].map(s => 'bank/integrated-probability-' + s + '.json'),
  ...['basic', 'next', 'retest', 'transfer'].map(s => 'bank/integrated-quadratic-' + s + '.json'),
  'bank/math-mt7b-ch8-001-root-check.json',
  'bank/math-mt8a-ch16-004-square-check.json',
  ...['next', 'transfer'].map(s => 'bank/math-mt8b-ch23-001-concept-' + s + '.json'),
  ...['next', 'transfer'].map(s => 'bank/math-mt8b-ch23-002-formula-' + s + '.json'),
  ...['next', 'retest', 'transfer'].map(s => 'bank/math-mt8b-ch23-002-intercept-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'transfer', 'variant'].map(s => 'bank/math-mt8b-ch23-003-equation-' + s + '.json'),
  ...['equation', 'inequality', 'system'].map(s => 'bank/math-mt8b-ch23-003-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'transfer', 'variant'].map(s => 'bank/math-mt8b-ch23-003-inequality-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'transfer', 'variant'].map(s => 'bank/math-mt8b-ch23-003-system-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt8b-ch23-004-domain-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt8b-ch23-004-model-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-001-form-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-001-method-' + s + '.json'),
  'bank/math-mt9a-ch21-002-advanced-variant.json',
  'bank/math-mt9a-ch21-002-basic-fill.json',
  'bank/math-mt9a-ch21-002-complete-basic.json',
  ...['next', 'transfer'].map(s => 'bank/math-mt9a-ch21-002-' + s + '.json'),
  'bank/math-mt9a-ch21-002-retest-reserved.json',
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-002-square-' + s + '.json'),
  'bank/math-mt9a-ch21-002-standard-solve.json',
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-003-delta-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-003-formula-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-004-common-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-004-factor-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch21-005-apply-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch25-001-event-' + s + '.json'),
  'bank/math-mt9a-ch25-001-prob-check.json',
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch25-002-equal-' + s + '.json'),
  ...['basic', 'key', 'next', 'prize', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch25-002-remove-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch25-002-replace-' + s + '.json'),
  ...['basic', 'next', 'retest', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch25-002-space-' + s + '.json'),
  ...['archery', 'basic', 'next', 'retest', 'sprout', 'standard', 'start', 'transfer', 'variant'].map(s => 'bank/math-mt9a-ch25-003-frequency-' + s + '.json'),
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/phys-circuit-' + s + '.json'),
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/phys-density-' + s + '.json'),
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/phys-motion-' + s + '.json'),
  ...['basic', 'next', 'recovery', 'retest', 'transfer'].map(s => 'bank/phys-power-' + s + '.json'),
  'shared/runtime/practice.mjs', 'tests/runtime/practice.test.mjs', 'tests/content/retained.test.mjs', 'shared/runtime/http.mjs',
  'shared/runtime/practice-tasks.mjs', 'shared/runtime/study-snapshot.mjs',
  'shared/runtime/http-reply.mjs', 'shared/runtime/http-lessons.mjs',
  'shared/runtime/http-papers.mjs', 'shared/runtime/http-profile.mjs',
  'planner/today.mjs', 'tests/planner/today.test.mjs', 'planner/archive.mjs', 'tests/planner/archive.test.mjs',
  'planner/archive-papers.mjs', 'tests/planner/archive-http.test.mjs',
  'scripts/archive-upgrade.mjs', 'tests/scripts/archive-upgrade.test.mjs', 'planner/archive-upgrade.mjs',
  'src/ArchiveView.tsx', 'src/archive.css', 'src/LegacyLessonView.tsx', 'src/legacy-lesson.css', 'scripts/browser/archive-check.mjs',
  'src/lessons/types.ts', 'src/lessons/suggestion.ts', 'src/lessons/FrameSvg.tsx', 'src/lessons/LessonMedia.tsx',
  'src/lessons/WiringBoard.tsx', 'src/lessons/InteractiveBoard.tsx', 'src/lessons/StepBoard.tsx', 'src/lessons/LessonPlayer.tsx',
  'src/Knowledge.tsx', 'src/knowledge.css', 'planner/knowledge.mjs', 'tests/planner/knowledge.test.mjs',
  'planner/proof.mjs', 'tests/planner/proof.test.mjs',
  'scripts/browser/skill-check.mjs',
  'planner/pilot.mjs', 'planner/feedback.mjs', 'tests/planner/feedback.test.mjs',
  'src/TodayProgress.tsx', 'src/today-progress.css', 'scripts/browser/today-check.mjs',
  'tests/content/drills.test.mjs', 'drills/math-mt8b-ch23-002-intercept-basic.json',
  ...['001-concept', '002-slope', '002-formula', '002-intercept'].flatMap(skill =>
    ['start', 'standard', 'variant'].map(stage => 'drills/math-mt8b-ch23-' + skill + '-' + stage + '.json')),
  ...['7b-ch9-001-coord', '8b-ch22-001-change', '8b-ch22-002-axis-value', '8b-ch23-001-constant-term']
    .map(check => 'drills/math-mt' + check + '-check.json'),
  'src/StudyHome.tsx', 'src/study-home.css',
  'src/subject.ts', 'src/routeSearch.ts', 'src/lazyView.tsx', 'src/questionTools.ts',
  'tests/quality/route-boundaries.mjs',
  'src/Subjects.tsx', 'src/StudyPage.tsx', 'scripts/browser/navigation-check.mjs',
  'src/Cockpit.tsx', 'src/cockpit.css', 'scripts/browser/cockpit-check.mjs',
  'src/routes/subjects.tsx', 'src/routes/subject.$id.tsx', 'src/routes/map.tsx',
  'src/routes/solve.tsx', 'src/routes/archive.tsx', 'src/routes/today.tsx', 'src/routes/login.tsx',
  'src/server.ts', 'src/router.tsx', 'src/routes/__root.tsx', 'src/routes/index.tsx', 'src/routeTree.gen.ts',
  'src/base.css',
  'shared/grade.mjs', 'shared/expr.mjs', 'shared/model.mjs',
  'planner/mastery.mjs', 'planner/sample.mjs', 'tests/planner/mastery.test.mjs',
  'scripts/browser/first-draft.mjs', 'tests/runtime/study.test.mjs', 'content-v2/math-mt8b-ch23-002-slope-next.json',
  'content-v2/math-mt8b-ch23-002-slope-transfer.json',
  ...['001-concept', '002-slope', '002-formula'].flatMap(skill =>
    ['basic', 'retest'].map(stage => 'content-v2/math-mt8b-ch23-' + skill + '-' + stage + '.json')),
]);

const rules = new Map([
  ['凭据', /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-)[\w-]{16,}|AKIA[A-Z0-9]{16}|\bBearer\s+[\w.-]{12,}/i],
  ['密钥或部署配置', /(?:password|api[_-]?key|secret|token|database[_-]?id|account[_-]?id)["']?\s*[:=]\s*["']?[\w./+~-]{6,}|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/i],
  ['个人信息', /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dx](?!\d)|(?:姓名|手机号|学号|学生姓名)["']?\s*[:：=]/i],
  ['本地路径或内网地址', /\b[a-z]:[\\/]|\/(?:Users|home)\/[^/]+\/|\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/i],
  ['外部地址', /https?:\/\/(?!127\.0\.0\.1(?=[:/"'\s]|$)|localhost(?=[:/"'\s]|$))/i],
]);

const licenseSha256 = new Map([
  ['LICENSE', '861f428bb853345a14488ca9cc02dce56d1a3bbe3bd828e45b7a3a30940905eb'],
  ['CONTENT-LICENSE.md', 'e95c1b485227d4845b619ae13e60c119e65fa73db7951acdb2c829ee1d686ead'],
  ['THIRD_PARTY_NOTICES.txt', '8a2ed6b9e23e1b5568b6c09465395580d84dd8fc259a4683cabb383d89ced3f8'],
]);

// 受管指令文件防本机同名替换：按 BOM 与换行归一后的 SHA-256 锁定内容，清单检查与导出前强制核对。
// 改动 AGENTS.md 或 CLAUDE.md 后必须重读全文并更新摘要（先例同 THIRD_PARTY_NOTICES.txt）。
const managedDocSha256 = new Map([
  ['AGENTS.md', '689168c08397fbaa7958454517f362b8474ae0401ee95f1d93dc2b1bca3d130e'],
  ['CLAUDE.md', '1b101f3a5b52ec49b029220fc0c2ea65f7978514b482c517fd3d383caff4516f'],
]);

// .claude/skills/<name>/SKILL.md 与 .agents/skills/<name>/SKILL.md 的共通形状。
const instructionSkillRe = /^(?:\.agents|\.claude)\/skills\/([^/]+)\/SKILL\.md$/;

function isPinnedManagedDoc(path, raw) {
  if (!managedDocSha256.has(path) || !isUtf8(raw)) return false;
  const normalized = Buffer.from(normalizeDocText(raw), 'utf8');
  return createHash('sha256').update(normalized).digest('hex') === managedDocSha256.get(path);
}

// 许可文件只归一 LF 与 CRLF。变更前须核对原文及允许的外链。
function isPinnedLicense(path, raw) {
  if (!isUtf8(raw)) return false;
  const normalized = Buffer.from(raw.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
  return createHash('sha256').update(normalized).digest('hex') === licenseSha256.get(path);
}

function inspect(path, text, raw, root) {
  if (text.includes('\0')) throw new Error(path + ' 包含二进制内容');
  if (licenseSha256.has(path) && !isPinnedLicense(path, raw)) throw new Error(path + ' 许可声明摘要不匹配');
  for (const [label, rule] of rules) {
    if (path === 'CONTENT-LICENSE.md' && label === '外部地址') continue;
    if (path === 'THIRD_PARTY_NOTICES.txt' && (label === '个人信息' || label === '外部地址')) continue;
    if (rule.test(text)) throw new Error(path + ' 可能包含' + label);
  }
  if (path.startsWith('bank/') || path.startsWith('content-v2/') || path.startsWith('drills/')) {
    let item;
    try {
      item = JSON.parse(text);
    } catch {
      throw new Error(path + ' 题目无法解析');
    }
    try {
      if (checkItem(item) !== 'CC-BY-SA-4.0') throw new Error('source.license 须明确授权 CC-BY-SA-4.0');
    } catch (error) {
      throw new Error(path + ' ' + error.message);
    }
    if (path.split('/')[1] !== item.id + '.json') throw new Error(path + ' 请核对题号');
  }
  const skillMatch = instructionSkillRe.exec(path);
  if (skillMatch) {
    if (path.startsWith('.claude/')) validateClaudeSkillStub(text, skillMatch[1], path);
    validateDocRefs(text, root, path);
  } else if (path === 'AGENTS.md' || path === 'CLAUDE.md') {
    validateDocRefs(text, root, path);
  }
}

function isWorktreePointer(root) {
  try {
    const gitDir = execFileSync('git', ['rev-parse', '--resolve-git-dir', '.git'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trimEnd();
    const backlink = join(gitDir, 'gitdir');
    if (!lstatSync(backlink).isFile()) return false;
    const target = resolve(gitDir, readFileSync(backlink, 'utf8').trimEnd());
    return relative(realpathSync(join(root, '.git')), target) === '';
  } catch {
    return false;
  }
}

// 总控树的本机专用指令例外：仅当 allowGit、真实 Git 工作树根目录、普通非链接单链接文件、
// git check-ignore 证实被忽略且未跟踪时接受；永不进入导出清单，嵌套、链接或已跟踪一律拒绝。
// 不修改 .gitignore 或 Git 配置，忽略规则只在需要的树上本地启用。
function acceptLocalOverride(root, entry, allowGit) {
  if (!allowGit) throw new Error('AGENTS.override.md 是本机专用文件，不得进入导出或非 Git 目录检查');
  if (!isRealGitWorktree(root)) throw new Error('AGENTS.override.md 只接受于真实 Git 工作树根目录');
  const source = join(root, entry.name);
  const stat = lstatSync(source, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || realpathSync(source) !== source) {
    throw new Error('AGENTS.override.md 必须是根目录的普通单链接文件');
  }
  const tracked = execFileSync('git', ['ls-files', '--', entry.name], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (tracked.length) throw new Error('AGENTS.override.md 已被 Git 跟踪，不得作为本机专用例外');
  try {
    execFileSync('git', ['check-ignore', '-q', '--', entry.name], {
      cwd: root, stdio: ['ignore', 'ignore', 'ignore'],
    });
  } catch {
    throw new Error('AGENTS.override.md 未被 Git 忽略，忽略规则只在总控树本地启用');
  }
}

// 真实 Git 工作树根：show-toplevel 结果必须就是 root 本身，排除假 .git 外观和父仓误判。
function isRealGitWorktree(root) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!top) return false;
    return relative(realpathSync(root), realpathSync(top)) === '';
  } catch {
    return false;
  }
}

// 清单检查与导出前的强制项：受管指令文件必须存在、摘要匹配并通过预算与关键约束契约。
function validateManagedDocs(root) {
  for (const name of managedDocSha256.keys()) {
    const stat = lstatSync(join(root, name), { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new Error('缺少受管文件或非普通文件 ' + name);
    const raw = readFileSync(join(root, name));
    if (!isPinnedManagedDoc(name, raw)) throw new Error(name + ' 与受管摘要不一致，疑似本机同名替换');
    const text = normalizeDocText(raw);
    if (name === 'AGENTS.md') validateAgentsDoc(text, null);
    else validateClaudeEntrypoint(text);
  }
}

export function check(root, allowGit = false) {
  validateManagedDocs(root);
  const missing = new Set(files);
  let index;
  const expectedIcons = new Map(Object.entries(buildIcons()).map(([name, bytes]) => ['public/icons/' + name, bytes]));
  function visit(prefix) {
    for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (allowGit && generated.has(path) && entry.isDirectory()) continue;
      if (allowGit && path === '.git') {
        if (entry.isDirectory() || (entry.isFile() && isWorktreePointer(root))) {
          if (execFileSync('git', ['ls-files', '--', ...generated], { cwd: root }).length) {
            throw new Error('生成目录含已跟踪文件');
          }
          continue;
        }
      }
      if (prefix === '' && entry.name === 'AGENTS.override.md') {
        acceptLocalOverride(root, entry, allowGit);
        continue;
      }
      if (entry.isDirectory() && [...files].some(name => name.startsWith(path + '/'))) {
        visit(path + '/');
      } else if (entry.isFile() && missing.delete(path)) {
        if (path.startsWith(examDir)) {
          index ??= examIndex(root);
          if (path !== examDir + 'index.json') readExamFile(root, path.slice(examDir.length), index);
        } else if (expectedIcons.has(path)) {
          const bytes = readFileSync(join(root, path));
          if (!bytes.equals(expectedIcons.get(path))) throw new Error(path + ' 与生成脚本确定的图标字节不一致');
        } else {
          const raw = readFileSync(join(root, path));
          inspect(path, raw.toString('utf8'), raw, root);
        }
      } else {
        throw new Error('发现清单外的文件、目录或链接，请核对目录内容');
      }
    }
  }
  visit('');
  if (missing.size) throw new Error('缺少 ' + [...missing].join(', '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    check(repoRoot, true);
    console.log('文件清单、受管指令摘要和敏感信息规则检查通过。仍需人工核对内容和授权。');
  } catch (error) {
    console.error(error.code ? '文件读取失败' : error.message);
    process.exitCode = 1;
  }
}
