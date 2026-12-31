import { repoUrl } from './paths.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseEnv } from 'node:util';

const nickname = process.argv[2]?.trim();
if (!nickname || nickname.length > 40 || /[\p{Cc}'\\]/u.test(nickname)) throw new Error('请提供 1 至 40 字的昵称');
const directory = new URL('./.local/', repoUrl);
const path = new URL('.dev.vars', directory);
mkdirSync(directory, { recursive: true });
const prior = existsSync(path) ? readFileSync(path, 'utf8') : '';
const settings = parseEnv(prior);
if (Object.keys(settings).some(key => key !== 'STUDY_INVITES') || prior.trim().split('\n').length > 1) {
  throw new Error('本机配置文件有其他设置，请单独管理 STUDY_INVITES');
}
const invites = JSON.parse(settings.STUDY_INVITES ?? '[]');
const member = invites.find(row => row.nickname === nickname);
if (member && process.argv[3] !== '--rotate') throw new Error('昵称已使用。使用 --rotate 可更换该昵称的邀请码');
if (process.stdin.isTTY) process.stderr.write('粘贴随机邀请码后回车，输入不会显示。\n');
const terminal = createInterface({ input: process.stdin, terminal: Boolean(process.stdin.isTTY) });
const code = await terminal.question('');
terminal.close();
if (!/^[a-zA-Z0-9_-]{22,128}$/.test(code)) throw new Error('请使用 22 至 128 位随机字母、数字、短横线或下划线');
const digest = createHash('sha256').update(code).digest('hex');
if (invites.some(row => row.digest === digest)) throw new Error('请使用不同的邀请码');
if (member) member.digest = digest;
else invites.push({ id: randomUUID(), nickname, digest });
const temporary = new URL(randomUUID() + '.tmp', directory);
writeFileSync(temporary, "STUDY_INVITES='" + JSON.stringify(invites) + "'\n", { flag: 'wx', mode: 0o600 });
renameSync(temporary, path);
console.log('已保存邀请摘要。请重新启动本地服务。');
