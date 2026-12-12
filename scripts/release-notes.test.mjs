// Unit tests for scripts/release-notes.mjs (run: node --test scripts/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVersion,
  pickPreviousTag,
  parseLog,
  extractChanges,
  buildFallback,
  findNotesFile,
  readNotesFile,
} from './release-notes.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REPO_URL = 'https://github.com/lumoryxr/lumo-task-web';

test('parseVersion strips v/V and marks pre-releases as not official', () => {
  assert.deepEqual(parseVersion(' v3.1.9 '), { version: '3.1.9', tag: 'v3.1.9', official: true });
  assert.deepEqual(parseVersion('V3.2.0'), { version: '3.2.0', tag: 'v3.2.0', official: true });
  assert.equal(parseVersion('3.1.9-rc.1').official, false);
  assert.equal(parseVersion('3.1.9+build.5').official, false);
  assert.equal(parseVersion('not-a-version'), null);
});

test('pickPreviousTag picks the highest official tag below the new one', () => {
  const tags = ['v3.1.10', 'v3.1.8', 'v3.1.9', 'v3.2.0-rc.1', 'v2026.05.27-975361f', 'v3.1.7', 'nightly'];
  assert.equal(pickPreviousTag(tags, 'v3.2.0'), 'v3.1.10');
  assert.equal(pickPreviousTag(tags, 'v3.1.9'), 'v3.1.8'); // re-run: the tag itself is ignored
  assert.equal(pickPreviousTag(tags, 'v3.1.7'), null);
});

const LOG = [
  ['82f99aa1', 'Merge pull request #601 from lumoryxr/feat/website-mac-download', 'feat(website): 首页加上 Mac 版下载按钮\n'],
  ['4ac7d27b', 'Merge pull request #600 from lumoryxr/chore/keep-alive', 'ci: keep the free Render backend awake\n'],
  ['aaaa1111', 'fix(desktop): tidy the about page (#599)', ''],
  ['bbbb2222', 'docs: fix a typo in README', ''],
  ['cccc3333', "Merge branch 'main' into feat/x", ''],
]
  .map(([h, s, b]) => `${h}\x1f${s}\x1f${b}\x1e`)
  .join('\n');

test('parseLog reads sha, subject and body records', () => {
  const commits = parseLog(LOG);
  assert.equal(commits.length, 5);
  assert.equal(commits[0].subject, 'Merge pull request #601 from lumoryxr/feat/website-mac-download');
  assert.equal(commits[0].body.trim(), 'feat(website): 首页加上 Mac 版下载按钮');
});

test('extractChanges finds merged and squashed PRs, keeps direct commits, drops branch merges', () => {
  const { prs, others } = extractChanges(parseLog(LOG));
  assert.deepEqual(prs, [
    { number: 601, title: 'feat(website): 首页加上 Mac 版下载按钮' },
    { number: 600, title: 'ci: keep the free Render backend awake' },
    { number: 599, title: 'fix(desktop): tidy the about page' },
  ]);
  assert.deepEqual(others, ['docs: fix a typo in README']);
});

test('buildFallback lists the PRs in Chinese structure with a compare link', () => {
  const md = buildFallback({
    tag: 'v3.1.9',
    prevTag: 'v3.1.8',
    prs: [{ number: 601, title: 'feat(website): Mac 下载' }],
    others: ['docs: typo'],
    repoUrl: REPO_URL,
  });
  assert.match(md, /^## ✨ 本版更新（v3\.1\.9）/);
  assert.match(md, /\*\*本次合并的 PR（v3\.1\.8 → v3\.1\.9）\*\*\n- #601 feat\(website\): Mac 下载/);
  assert.match(md, /- docs: typo/);
  assert.ok(md.endsWith(`完整改动：${REPO_URL}/compare/v3.1.8...v3.1.9\n`));
});

test('findNotesFile finds release-notes/<tag>.md, with or without the v', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'notes-'));
  writeFileSync(path.join(dir, 'v3.1.9.md'), '## ✨ 本版更新（v3.1.9）\n');
  writeFileSync(path.join(dir, '3.2.0.md'), '## ✨ 本版更新（v3.2.0）\n');
  assert.equal(findNotesFile(dir, 'v3.1.9'), path.join(dir, 'v3.1.9.md'));
  assert.equal(findNotesFile(dir, 'v3.2.0'), path.join(dir, '3.2.0.md'));
  assert.equal(findNotesFile(dir, 'v3.1.10'), null);
  assert.equal(findNotesFile(path.join(dir, 'missing'), 'v3.1.9'), null);
});

test('readNotesFile keeps the text as written and ignores an empty file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'notes-'));
  const good = path.join(dir, 'good.md');
  writeFileSync(good, '\uFEFF## ✨ 本版更新（v3.1.9）\r\n\r\n**核心变化**\r\n- 一条\r\n\r\n\r\n');
  assert.equal(readNotesFile(good), '## ✨ 本版更新（v3.1.9）\n\n**核心变化**\n- 一条\n');
  const empty = path.join(dir, 'empty.md');
  writeFileSync(empty, '  \n\n');
  assert.equal(readNotesFile(empty), null);
});
