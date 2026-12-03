import { execFileSync } from 'child_process';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FULL_SHA = /^[0-9a-f]{40}$/;
const VITE_TEMP = /^\?\? (?:.*\/)?vite\.config\.[a-z]+\.timestamp-\d+-[0-9a-f]+\.mjs$/;

const gitIn =
  (cwd) =>
  (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

export const readBuildSha = (env = process.env, run = gitIn(REPO_DIR)) => {
  const explicit = (env.BUILD_SHA ?? '').trim();
  const validExplicit = FULL_SHA.test(explicit) ? explicit : null;
  try {
    const head = run('rev-parse', 'HEAD').trim();
    if (!FULL_SHA.test(head)) return validExplicit ?? 'unknown';
    const dirty = run('status', '--porcelain', '-uall', '--', '.')
      .split('\n')
      .some((l) => l.trim() !== '' && !VITE_TEMP.test(l));
    return dirty ? `${head}-dirty` : head;
  } catch {
    return validExplicit ?? 'unknown';
  }
};

export const buildShaPlugin = (sha = readBuildSha()) => ({
  name: 'ratatoskr-build-sha',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { name: 'build-sha', content: sha }, injectTo: 'head-prepend' },
  ],
});
