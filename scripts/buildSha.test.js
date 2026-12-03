import { describe, expect, it } from 'vitest';
import { buildShaPlugin, readBuildSha } from './buildSha';

const SHA = 'b6b1d522f1c0a9d3e2b4c5d6e7f8091a2b3c4d5e';
const gitAt = (head, status = '') => (cmd) => cmd === 'rev-parse' ? `${head}\n` : status;

describe('buildSha', () => {
  it('reads HEAD and marks dirty trees while ignoring vite temp config files', () => {
    expect(readBuildSha({}, gitAt(SHA))).toBe(SHA);
    expect(readBuildSha({}, gitAt(SHA, '?? vite.config.js.timestamp-1-ab.mjs\n'))).toBe(SHA);
    expect(readBuildSha({}, gitAt(SHA, ' M src/x.ts\n'))).toBe(`${SHA}-dirty`);
  });

  it('falls back to valid BUILD_SHA or unknown when git is absent', () => {
    const noGit = () => {
      throw new Error('no git');
    };
    expect(readBuildSha({ BUILD_SHA: SHA }, noGit)).toBe(SHA);
    expect(readBuildSha({ BUILD_SHA: 'short' }, noGit)).toBe('unknown');
    expect(readBuildSha({}, noGit)).toBe('unknown');
  });

  it('emits a build-sha meta tag', () => {
    expect(buildShaPlugin(SHA).transformIndexHtml()).toEqual([
      { tag: 'meta', attrs: { name: 'build-sha', content: SHA }, injectTo: 'head-prepend' },
    ]);
  });
});
