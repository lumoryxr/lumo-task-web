// Unit tests for scripts/release-notes.mjs (run: node --test scripts/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVersion,
  pickPreviousTag,
  parseLog,
  extractChanges,
  buildFallback,
  buildMessages,
  normalizeAiNotes,
  chatCompletionsUrl,
} from './release-notes.mjs';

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

test('buildMessages caps very long PR descriptions', () => {
  const long = 'x'.repeat(5000);
  const messages = buildMessages({
    tag: 'v3.1.9',
    prevTag: 'v3.1.8',
    prs: [{ number: 1, title: 't', body: `<!-- template -->${long}` }],
    others: [],
  });
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /核心变化/);
  assert.ok(messages[1].content.length < 2000);
  assert.doesNotMatch(messages[1].content, /template/);
});

test('normalizeAiNotes accepts a well-formed answer and appends the compare link', () => {
  const answer = [
    '```markdown',
    '## ✨ 本版更新（v3.1.9）',
    '',
    '**核心变化**',
    '- 官网可以下载 Mac 版',
    '',
    '**本次合并的 PR（v3.1.8 → v3.1.9）**',
    '- #601 官网加 Mac 下载按钮',
    '```',
  ].join('\n');
  const md = normalizeAiNotes(answer, { tag: 'v3.1.9', prevTag: 'v3.1.8', prs: [{ number: 601 }], repoUrl: REPO_URL });
  assert.ok(md.startsWith('## ✨ 本版更新（v3.1.9）'));
  assert.doesNotMatch(md, /```/);
  assert.ok(md.endsWith(`完整改动：${REPO_URL}/compare/v3.1.8...v3.1.9\n`));
});

test('normalizeAiNotes rejects answers missing the heading or a PR', () => {
  const ctx = { tag: 'v3.1.9', prevTag: 'v3.1.8', prs: [{ number: 601 }, { number: 600 }], repoUrl: REPO_URL };
  assert.equal(normalizeAiNotes('', ctx), null);
  assert.equal(normalizeAiNotes('Here are your notes: #601 #600', ctx), null);
  assert.equal(normalizeAiNotes('## ✨ 本版更新\n**本次合并的 PR**\n- #601 只写了一个', ctx), null);
});

test('chatCompletionsUrl accepts a base with or without /v1', () => {
  assert.equal(chatCompletionsUrl('https://relay.example.com'), 'https://relay.example.com/v1/chat/completions');
  assert.equal(chatCompletionsUrl('https://relay.example.com/v1/'), 'https://relay.example.com/v1/chat/completions');
  assert.equal(
    chatCompletionsUrl('https://relay.example.com/v1/chat/completions'),
    'https://relay.example.com/v1/chat/completions',
  );
});
