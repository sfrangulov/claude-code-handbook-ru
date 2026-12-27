#!/usr/bin/env node
// Refresh data/recent.json: which curated entries were added last, and when.
//
// Usage:
//   node scripts/refresh-recent.mjs            # dry-run, prints the list
//   node scripts/refresh-recent.mjs --write    # rewrite data/recent.json
//
// The date is taken from git: the first commit on the main line where the URL
// appeared in data/*.json. Merge commits are read as one change (--first-parent),
// so an entry from a long-lived PR gets the day it was merged.
//
// Not counted as additions: a moved entry, an edited one, a renamed repository
// (same description, new URL in the same commit).
//
// Needs full history: in CI use actions/checkout with fetch-depth: 0.

import { execFileSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA_DIR = join(REPO, 'data');
const OUT = join(DATA_DIR, 'recent.json');
const KEEP = 40;

// skills-top.json is refreshed from skills.sh by a robot, recent.json is ours.
const SKIP = new Set(['skills-top.json', 'recent.json']);

const git = (...args) =>
  execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 });

// Entries are one-line objects, so a diff line is a whole entry.
function parseEntry(line) {
  const text = line.slice(1).trim().replace(/,$/, '');
  if (!text.startsWith('{') || !text.endsWith('}')) return null;
  try {
    const e = JSON.parse(text);
    const url = e.url ?? e.link?.url;
    return url ? { url, desc: e.desc ?? '' } : null;
  } catch {
    return null;
  }
}

function addedDates() {
  const log = git(
    'log', '--first-parent', '-m', '--reverse', '--format=@@commit %cs', '-p', '-U0',
    '--', 'data/*.json', ':(exclude)data/catalog', ':(exclude)data/skills-top.json', ':(exclude)data/recent.json',
  );
  const dates = new Map();
  for (const chunk of log.split('@@commit ').slice(1)) {
    const lines = chunk.split('\n');
    const date = lines[0].trim();
    const removed = lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).map(parseEntry).filter(Boolean);
    const added = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).map(parseEntry).filter(Boolean);
    for (const { url, desc } of added) {
      if (dates.has(url)) continue;
      const before = removed.find((r) => r.url === url || (desc && r.desc.slice(0, 40) === desc.slice(0, 40)));
      dates.set(url, (before && dates.get(before.url)) || date);
    }
  }
  return dates;
}

async function currentUrls() {
  const urls = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const url = v.url ?? v.link?.url;
      if (typeof url === 'string' && /^https?:/.test(url)) urls.add(url);
      Object.values(v).forEach(walk);
    }
  };
  for (const f of (await readdir(DATA_DIR)).filter((x) => x.endsWith('.json') && !SKIP.has(x)).sort()) {
    walk(JSON.parse(await readFile(join(DATA_DIR, f), 'utf8')));
  }
  return urls;
}

async function main() {
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
    process.stderr.write('error: shallow clone, dates would be wrong. Use fetch-depth: 0\n');
    process.exit(1);
  }
  const dates = addedDates();
  const items = [...(await currentUrls())]
    .filter((url) => dates.has(url))
    .map((url) => ({ url, added: dates.get(url) }))
    .sort((a, b) => b.added.localeCompare(a.added)) // stable: file order within a day
    .slice(0, KEEP);

  const out = `{\n  "items": [\n${items.map((i) => `    ${JSON.stringify(i)}`).join(',\n')}\n  ]\n}\n`;
  if (process.argv.includes('--write')) {
    await writeFile(OUT, out);
    process.stderr.write(`wrote data/recent.json (${items.length} entries)\n`);
  } else {
    for (const i of items) console.log(`${i.added}  ${i.url}`);
  }
}

main().catch((err) => {
  process.stderr.write((err.stack || err.message) + '\n');
  process.exit(1);
});
