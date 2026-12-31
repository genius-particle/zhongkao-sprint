import { join, resolve } from 'node:path';

export const repoUrl = new URL('../', import.meta.url);
export const repoRoot = resolve(import.meta.dirname, '..');
export const repoPath = (...parts) => join(repoRoot, ...parts);
