#!/usr/bin/env node
// Writes the "✨ 本版更新" section that goes at the top of a desktop release
// (used by .github/workflows/release-desktop.yml).
//
// If release-notes/<tag>.md exists (e.g. release-notes/v3.1.9.md), that file
// is the section, as written. Otherwise, for an official version (X.Y.Z, no
// pre-release suffix), it lists what landed on the release commit since the
// previous official tag: merged / squashed PRs and direct commits. It never
// exits non-zero for a notes problem: a release must never fail because of
// its notes. See release-notes/README.md.
//
// Usage: node scripts/release-notes.mjs --version 3.1.9 [--head <sha>] [--out notes.md]
// In Actions it also writes the notes to $GITHUB_OUTPUT (as `body`) and to the
// job summary.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const OFFICIAL_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const NOTES_MAX = 100_000;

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

/** Used when there is no notes file: a plain list of what was merged. */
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

/** Path of the hand-written notes for `tag`, if there is one. */
export function findNotesFile(dir, tag) {
  for (const name of [`${tag}.md`, `${tag.replace(/^v/, '')}.md`]) {
    const file = path.join(dir, name);
    if (existsSync(file)) return file;
  }
  return null;
}

/** The file's notes ready to publish, or null if the file is empty or too long. */
export function readNotesFile(file) {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r/g, '').trim();
  if (!text || text.length > NOTES_MAX) return null;
  return `${text}\n`;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** Replaces merge-commit titles with each PR's real title from the GitHub API, best effort. */
function addPrTitles(prs, repo) {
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
  const { tag } = parsed;
  const dir = args.dir || 'release-notes';

  const file = findNotesFile(dir, tag);
  if (file) {
    const notes = readNotesFile(file);
    if (notes) {
      console.log(`release-notes: using ${file}`);
      return publish(notes, args.out);
    }
    console.log(`release-notes: ${file} is empty or too long, ignoring it`);
  }
  if (!parsed.official) {
    console.log(`release-notes: ${parsed.version} is a pre-release with no notes file, skipping`);
    return publish('', args.out);
  }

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
  addPrTitles(prs, repo);
  console.log(`release-notes: no ${dir}/${tag}.md, listing ${prs.length} PR(s) and ${others.length} direct commit(s) since ${prevTag}`);
  publish(buildFallback({ tag, prevTag, prs, others, repoUrl }), args.out);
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
