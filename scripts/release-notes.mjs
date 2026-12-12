#!/usr/bin/env node
// Writes the "✨ 本版更新" section that goes at the top of an official desktop
// release (used by .github/workflows/release-desktop.yml).
//
// It looks at what landed on the release commit since the previous official
// tag (vX.Y.Z, no pre-release suffix): merged / squashed PRs and direct
// commits. If an OpenAI-compatible endpoint is configured (AI_BASE_URL +
// AI_API_KEY, optional AI_MODEL), a model writes the summary in Chinese;
// otherwise, or if the model call fails or answers in the wrong shape, it
// falls back to a plain list of the merged PRs. It never exits non-zero for a
// notes problem: a release must never fail because of its notes.
//
// Usage: node scripts/release-notes.mjs --version 3.1.9 [--head <sha>] [--out notes.md]
// In Actions it also writes the notes to $GITHUB_OUTPUT (as `body`) and to the
// job summary.
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const OFFICIAL_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const PR_BODY_MAX = 800;
const PROMPT_MAX = 24000;
const ANSWER_MAX = 20000;
const AI_TIMEOUT_MS = 90_000;
const DEFAULT_MODEL = 'gpt-4o-mini';

export function parseVersion(label) {
  const version = String(label ?? '').trim().replace(/^[vV]/, '');
  if (!/^\d+\.\d+\.\d+([-+].*)?$/.test(version)) return null;
  return { version, tag: `v${version}`, official: /^\d+\.\d+\.\d+$/.test(version) };
}

function versionParts(tag) {
  const m = OFFICIAL_TAG.exec(tag);
  return m ? m.slice(1).map(Number) : null;
}

function compareParts(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** Highest official tag strictly below `tag`, or null. */
export function pickPreviousTag(tags, tag) {
  const current = versionParts(tag);
  if (!current) return null;
  let best = null;
  for (const t of tags) {
    const parts = versionParts(t.trim());
    if (!parts || compareParts(parts, current) >= 0) continue;
    if (!best || compareParts(parts, best.parts) > 0) best = { tag: t.trim(), parts };
  }
  return best ? best.tag : null;
}

/** Parses `git log --format=%H%x1f%s%x1f%b%x1e` output. */
export function parseLog(raw) {
  return raw
    .split('\x1e')
    .map((rec) => rec.replace(/^\n+/, ''))
    .filter((rec) => rec.trim())
    .map((rec) => {
      const [sha, subject = '', body = ''] = rec.split('\x1f');
      return { sha: sha.trim(), subject: subject.trim(), body };
    });
}

/** Splits first-parent commits into PRs (newest first) and direct commits. */
export function extractChanges(commits) {
  const prs = [];
  const others = [];
  const seen = new Set();
  for (const c of commits) {
    const merge = /^Merge pull request #(\d+) from \S+/.exec(c.subject);
    const squash = /\(#(\d+)\)\s*$/.exec(c.subject);
    if (merge) {
      const number = Number(merge[1]);
      const title = c.body.split('\n').map((l) => l.trim()).find(Boolean) || c.subject;
      if (!seen.has(number)) prs.push({ number, title });
      seen.add(number);
    } else if (squash) {
      const number = Number(squash[1]);
      const title = c.subject.replace(/\s*\(#\d+\)\s*$/, '');
      if (!seen.has(number)) prs.push({ number, title });
      seen.add(number);
    } else if (!/^Merge /.test(c.subject)) {
      others.push(c.subject);
    }
  }
  return { prs, others };
}

function compareLine(repoUrl, prevTag, tag) {
  return `完整改动：${repoUrl}/compare/${prevTag}...${tag}\n`;
}

/** The no-AI version: a plain list of what was merged. */
export function buildFallback({ tag, prevTag, prs, others, repoUrl }) {
  const lines = [`## ✨ 本版更新（${tag}）`, ''];
  if (prs.length) {
    lines.push(`**本次合并的 PR（${prevTag} → ${tag}）**`);
    for (const pr of prs) lines.push(`- #${pr.number} ${pr.title}`);
    lines.push('');
  }
  if (others.length) {
    lines.push('**其他提交**');
    for (const s of others) lines.push(`- ${s}`);
    lines.push('');
  }
  lines.push(compareLine(repoUrl, prevTag, tag));
  return lines.join('\n');
}

function cleanBody(body) {
  const text = String(body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > PR_BODY_MAX ? `${text.slice(0, PR_BODY_MAX)}…` : text;
}

const SYSTEM_PROMPT = [
  '你是 Lumo Task（任务管理桌面应用）的发布说明撰写人。根据用户给出的合并 PR 和提交，用简体中文写给最终用户看的发布说明。',
  '只输出 Markdown，不要代码块包裹，不要开场白或结尾语。严格按下面的结构：',
  '## ✨ 本版更新（<新版本>）',
  '',
  '**核心变化**',
  '- **一句话标题**：用户能感受到的变化，1–2 句。',
  '',
  '**其他改进**',
  '- 一行一条，简短。',
  '',
  '**本次合并的 PR（<上一版本> → <新版本>）**',
  '- #编号 中文一句话说明',
  '',
  '要求：核心变化只放 1–3 条用户最能感受到的；文档、CI、内部重构放进其他改进，没有就省略这一段；“本次合并的 PR”必须列出给出的每一个 PR 编号，一个不漏；只写材料里有的内容，不要编造功能、数字或链接；不要写“完整改动”链接。',
].join('\n');

export function buildMessages({ tag, prevTag, prs, others }) {
  const parts = [`新版本：${tag}`, `上一版本：${prevTag}`, '', '合并的 PR：'];
  for (const pr of prs) {
    parts.push(`### #${pr.number} ${pr.title}`);
    const body = cleanBody(pr.body);
    if (body) parts.push(body);
    parts.push('');
  }
  if (others.length) {
    parts.push('直接提交：');
    for (const s of others) parts.push(`- ${s}`);
  }
  let user = parts.join('\n');
  if (user.length > PROMPT_MAX) user = `${user.slice(0, PROMPT_MAX)}\n…（内容过长，已截断）`;
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: user },
  ];
}

/** Returns the model's notes ready to publish, or null if they are unusable. */
export function normalizeAiNotes(answer, { tag, prevTag, prs, repoUrl }) {
  let text = String(answer ?? '').replace(/\r/g, '').trim();
  text = text.replace(/^```[a-zA-Z]*\n/, '').replace(/\n```\s*$/, '').trim();
  const start = text.indexOf('## ✨ 本版更新');
  if (start < 0) return null;
  text = text.slice(start);
  if (!text.includes('本次合并的 PR')) return null;
  for (const pr of prs) {
    if (!new RegExp(`#${pr.number}(?!\\d)`).test(text)) return null;
  }
  if (text.length > ANSWER_MAX) return null;
  text = text.replace(/\n*完整改动[：:].*$/m, '').trimEnd();
  return `${text}\n\n${compareLine(repoUrl, prevTag, tag)}`;
}

export function chatCompletionsUrl(base) {
  const b = String(base).trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(b)) return b;
  if (/\/v1$/.test(b)) return `${b}/chat/completions`;
  return `${b}/v1/chat/completions`;
}

async function askModel(messages, { baseUrl, apiKey, model }) {
  const res = await fetch(chatCompletionsUrl(baseUrl), {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, temperature: 0.3 }),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`model endpoint answered HTTP ${res.status}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** Adds each PR's description (and its real title) from the GitHub API, best effort. */
function addPrDetails(prs, repo) {
  if (!repo || !(process.env.GH_TOKEN || process.env.GITHUB_TOKEN)) return;
  for (const pr of prs) {
    try {
      const raw = execFileSync('gh', ['api', `repos/${repo}/pulls/${pr.number}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 30_000,
      });
      const data = JSON.parse(raw);
      if (data.title) pr.title = data.title;
      pr.body = data.body ?? '';
    } catch {
      // keep the title from the merge commit
    }
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1], i++;
  }
  return args;
}

function publish(notes, outPath) {
  if (outPath) writeFileSync(outPath, notes);
  if (process.env.GITHUB_OUTPUT) {
    const delim = `NOTES_${randomBytes(8).toString('hex')}`;
    appendFileSync(process.env.GITHUB_OUTPUT, `body<<${delim}\n${notes}\n${delim}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY && notes) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `# 发布说明预览\n\n${notes}\n`);
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const parsed = parseVersion(args.version ?? process.env.VERSION_LABEL);
  if (!parsed) {
    console.log('release-notes: no valid version, skipping');
    return publish('', args.out);
  }
  if (!parsed.official) {
    console.log(`release-notes: ${parsed.version} is a pre-release, skipping`);
    return publish('', args.out);
  }
  const { tag } = parsed;
  const head = args.head || process.env.GITHUB_SHA || 'HEAD';
  const repo = args.repo || process.env.GITHUB_REPOSITORY || '';
  const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
  const repoUrl = `${server}/${repo}`;

  const prevTag = pickPreviousTag(git(['tag', '--list', 'v*']).split('\n'), tag);
  if (!prevTag) {
    console.log('release-notes: no previous official tag, skipping');
    return publish('', args.out);
  }
  const commits = parseLog(git(['log', '--first-parent', '--format=%H%x1f%s%x1f%b%x1e', `${prevTag}..${head}`]));
  const { prs, others } = extractChanges(commits);
  if (!prs.length && !others.length) {
    console.log(`release-notes: nothing since ${prevTag}, skipping`);
    return publish('', args.out);
  }
  addPrDetails(prs, repo);
  console.log(`release-notes: ${prevTag} → ${tag}: ${prs.length} PR(s), ${others.length} direct commit(s)`);

  let notes = buildFallback({ tag, prevTag, prs, others, repoUrl });
  const baseUrl = process.env.AI_BASE_URL;
  const apiKey = process.env.AI_API_KEY;
  if (baseUrl && apiKey) {
    const model = process.env.AI_MODEL || DEFAULT_MODEL;
    try {
      const answer = await askModel(buildMessages({ tag, prevTag, prs, others }), { baseUrl, apiKey, model });
      const ai = normalizeAiNotes(answer, { tag, prevTag, prs, repoUrl });
      if (ai) {
        notes = ai;
        console.log(`release-notes: written by ${model}`);
      } else {
        console.log('release-notes: model answer was not in the expected shape, using the PR list');
      }
    } catch (err) {
      console.log(`release-notes: model call failed (${err.message}), using the PR list`);
    }
  } else {
    console.log('release-notes: AI_BASE_URL / AI_API_KEY not set, using the PR list');
  }
  publish(notes, args.out);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    // Never fail the release because of its notes.
    console.log(`release-notes: skipped (${err.message})`);
    try {
      publish('', undefined);
    } catch {
      // ignore
    }
  });
}
