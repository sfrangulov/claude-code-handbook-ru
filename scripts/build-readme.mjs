#!/usr/bin/env node
// Build README.md and catalog/*.md from .template.md siblings + data/*.json.
//
// Usage:
//   node scripts/build-readme.mjs           # regenerate every <X>.md from <X>.template.md
//   node scripts/build-readme.mjs --check   # CI gate: fail if any output is stale
//
// Marker syntax in template files:
//   <!-- @list:<ref> -->                  bullet list of {name, url, desc?, children?, bold?}
//   <!-- @bold-list:<ref> -->             "- **name** — [linkText](linkUrl). desc"
//   <!-- @table:<ref> -->                 markdown table (renderer dispatched by ref)
//   <!-- @count:<ref> -->                 integer count of array length
//   <!-- @count-ru:<ref>[|f1|f2|f3] -->   count + pluralized Russian noun.
//                                         Default forms: запись|записи|записей.
//   <!-- @sum-count:<dir-or-file> -->     sum of all entry arrays under
//                                         data/<dir>/ (every .json) or in
//                                         data/<file>.json. Integer.
//   <!-- @sum-count-ru:<x>[|f1|f2|f3] --> same + pluralized noun.
//   <!-- @recent:<n> -->                  last n curated entries by date from
//                                         data/recent.json (scripts/refresh-recent.mjs)
//
// <ref> is `dir/file.dotted.path` (slash separates directory from file,
// dots navigate JSON keys). Examples:
//   skills.official              -> data/skills.json -> .official
//   catalog/skills.items         -> data/catalog/skills.json -> .items
// If the resolved value is { items: [...] }, the array is auto-extracted.

import { readFile, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(__dirname);
const DATA_DIR = join(REPO, 'data');

const dataCache = new Map();

function refToFilePath(ref) {
  // ref like "catalog/skills.items" or "skills.official" or "skills-top"
  const slashIdx = ref.lastIndexOf('/');
  const dir = slashIdx === -1 ? '' : ref.slice(0, slashIdx);
  const tail = slashIdx === -1 ? ref : ref.slice(slashIdx + 1);
  const [file, ...path] = tail.split('.');
  return { rel: join(dir, `${file}.json`), path };
}

async function loadData(relPath) {
  if (!dataCache.has(relPath)) {
    const raw = await readFile(join(DATA_DIR, relPath), 'utf8');
    dataCache.set(relPath, JSON.parse(raw));
  }
  return dataCache.get(relPath);
}

async function resolveRef(ref) {
  const { rel, path } = refToFilePath(ref);
  const data = await loadData(rel);
  let cur = data;
  for (const key of path) {
    if (cur == null) throw new Error(`ref ${ref}: missing key ${key}`);
    cur = cur[key];
  }
  if (cur === undefined) throw new Error(`ref ${ref} not found`);
  return cur;
}

function asItems(data, ref) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  throw new Error(`ref ${ref}: expected array or { items: [] }`);
}

function renderListItem(item, depth) {
  const indent = '  '.repeat(depth);
  let head;
  if (item.bold) {
    head = `**${item.name}**`;
  } else if (item.url) {
    head = `[${item.name}](${item.url})`;
  } else {
    head = item.name;
  }
  let line = `${indent}- ${head}`;
  if (item.desc) line += ` — ${item.desc}`;
  const out = [line];
  if (item.children) {
    for (const child of item.children) {
      out.push(renderListItem(child, depth + 1));
    }
  }
  return out.join('\n');
}

function renderList(items) {
  return items.map((it) => renderListItem(it, 0)).join('\n');
}

function renderBoldList(items) {
  return items
    .map((it) => `- **${it.name}** — [${it.link.text}](${it.link.url}). ${it.desc}`)
    .join('\n');
}

function fmtInstalls(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

const TABLES = {
  'skills-top': (items) => {
    const out = [
      '| Скилл | Зачем и когда использовать | Установок |',
      '|---|---|---:|',
    ];
    for (const it of items) {
      out.push(`| [${it.slug}](${it.url}) | ${it.desc} | **${fmtInstalls(it.count)}** |`);
    }
    return out.join('\n');
  },
  'subagents.productionCollections': (items) => {
    const out = ['| Репозиторий | Что внутри |', '|---|---|'];
    for (const it of items) {
      out.push(`| [${it.name}](${it.url}) | ${it.desc} |`);
    }
    return out.join('\n');
  },
  'subagents.voltagentCategories': (items) => {
    const out = ['| Категория | Внутри | Когда брать |', '|---|---|---|'];
    for (const it of items) {
      const head = `[${it.emoji} ${it.category} (${it.count})](${it.categoryUrl})`;
      out.push(`| ${head} | ${it.inside} | ${it.when} |`);
    }
    return out.join('\n');
  },
};

const DEFAULT_RU_FORMS = ['запись', 'записи', 'записей'];

function pluralizeRu(n, forms) {
  const [one, few, many] = forms;
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

function sumArrayLengths(value) {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') {
    let sum = 0;
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('_')) continue;
      sum += sumArrayLengths(v);
    }
    return sum;
  }
  return 0;
}

async function resolveSumCount(arg) {
  // arg can be `<dir>` (data/<dir>/*.json) or `<dir>/<file>` (data/<dir>/<file>.json)
  // Try file first; if not found, treat as directory.
  const filePath = join(DATA_DIR, `${arg}.json`);
  try {
    const raw = await readFile(filePath, 'utf8');
    return sumArrayLengths(JSON.parse(raw));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const dirPath = join(DATA_DIR, arg);
  const entries = await readdir(dirPath);
  let total = 0;
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue;
    const raw = await readFile(join(dirPath, entry), 'utf8');
    total += sumArrayLengths(JSON.parse(raw));
  }
  return total;
}

function parseFormsArg(value) {
  // "ref|sing|few|many" or "ref"
  const [ref, ...forms] = value.split('|');
  if (forms.length === 0) return { ref, forms: DEFAULT_RU_FORMS };
  if (forms.length !== 3) {
    throw new Error(`expected 3 forms (sing|few|many), got ${forms.length} in "${value}"`);
  }
  return { ref, forms };
}

// Which README section an entry belongs to: the longest matching prefix wins.
const SECTIONS = {
  'misc.harnessReading': ['Harness', '#harness-обвязка'],
  'misc.orchestration': ['Оркестрация', '#оркестрация-и-параллельные-агенты'],
  'misc.workflowMethodologies': ['Методологии', '#методологии-разработки'],
  'misc.crossModel': ['Методологии', '#методологии-разработки'],
  misc: ['Прочее', '#прочие-ресурсы'],
  evals: ['Evals', '#evals'],
  hooks: ['Hooks', '#hooks'],
  mcp: ['MCP', '#mcp-серверы'],
  mods: ['Mods', '#mods'],
  plugins: ['Plugins', '#plugins'],
  'ru-content': ['На русском', '#гайды-и-контент-на-русском'],
  security: ['Безопасность', '#безопасность-и-корпоративное-использование'],
  skills: ['Skills', '#skills'],
  statuslines: ['Строки состояния', '#строки-состояния'],
  subagents: ['Sub-agents', '#sub-agents'],
  templates: ['Шаблоны', '#шаблоны-claudemd'],
  'terminal-agents': ['Терминал', '#терминал-и-сессии-агентов'],
  'usage-cost': ['Расходы', '#мониторинг-расхода-и-стоимости'],
};

function sectionOf(ref) {
  const key = Object.keys(SECTIONS)
    .filter((k) => ref.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  if (!key) throw new Error(`no README section for "${ref}", add it to SECTIONS`);
  return SECTIONS[key];
}

const MONTHS_RU = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

function firstSentence(desc) {
  const m = desc.match(/^.+?[.!?](?=\s+[А-ЯЁA-Z`«\d]|$)/);
  return m ? m[0] : desc;
}

async function renderRecent(limit) {
  const { items } = await loadData('recent.json');
  const byUrl = new Map();
  const collect = (value, ref) => {
    if (Array.isArray(value)) {
      for (const e of value) {
        const url = e.url ?? e.link?.url;
        if (url && e.desc && !byUrl.has(url)) byUrl.set(url, { ...e, url, section: sectionOf(ref) });
      }
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) collect(v, `${ref}.${k}`);
    }
  };
  for (const f of (await readdir(DATA_DIR)).filter((x) => x.endsWith('.json')).sort()) {
    if (f !== 'recent.json' && f !== 'skills-top.json') collect(await loadData(f), f.replace(/\.json$/, ''));
  }

  // An entry removed or renamed after the last refresh is skipped, not an error.
  const known = items.filter((i) => byUrl.has(i.url)).map((i) => ({ ...byUrl.get(i.url), added: i.added }));

  // Within a day take one entry per section in turn, so that six new articles
  // do not push out everything else.
  const seen = new Map();
  const ranked = known.map((e) => {
    const key = `${e.added} ${e.section[0]}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return { ...e, turn: seen.get(key) };
  });
  ranked.sort((a, b) => b.added.localeCompare(a.added) || a.turn - b.turn);

  return ranked
    .slice(0, limit)
    .map((e) => {
      const [, month, day] = e.added.split('-').map(Number);
      const [label, anchor] = e.section;
      return `- [${e.name}](${e.url}) — ${firstSentence(e.desc)} [${label}](${anchor}), ${day} ${MONTHS_RU[month - 1]}.`;
    })
    .join('\n');
}

const MARKER_RE = /<!--\s*@(list|bold-list|table|count-ru|count|sum-count-ru|sum-count|recent):([^\s>]+?)\s*-->/g;

async function buildOne(templatePath) {
  const template = await readFile(templatePath, 'utf8');
  const tasks = [];
  for (const m of template.matchAll(MARKER_RE)) {
    tasks.push({ whole: m[0], kind: m[1], value: m[2], index: m.index });
  }
  const results = await Promise.all(
    tasks.map(async ({ kind, value }) => {
      if (kind === 'sum-count') {
        return String(await resolveSumCount(value));
      }
      if (kind === 'recent') return renderRecent(Number(value));
      if (kind === 'sum-count-ru') {
        const { ref, forms } = parseFormsArg(value);
        const n = await resolveSumCount(ref);
        return `${n} ${pluralizeRu(n, forms)}`;
      }
      if (kind === 'count') {
        const data = await resolveRef(value);
        const items = asItems(data, value);
        return String(items.length);
      }
      if (kind === 'count-ru') {
        const { ref, forms } = parseFormsArg(value);
        const data = await resolveRef(ref);
        const items = asItems(data, ref);
        const n = items.length;
        return `${n} ${pluralizeRu(n, forms)}`;
      }
      const ref = value;
      const data = await resolveRef(ref);
      const items = asItems(data, ref);
      if (kind === 'list') return renderList(items);
      if (kind === 'bold-list') return renderBoldList(items);
      if (kind === 'table') {
        const renderer = TABLES[ref];
        if (!renderer) throw new Error(`no table renderer for "${ref}"`);
        return renderer(items);
      }
      throw new Error(`unknown kind: ${kind}`);
    }),
  );
  const ordered = tasks
    .map((t, i) => ({ ...t, rendered: results[i] }))
    .sort((a, b) => b.index - a.index);
  let output = template;
  for (const t of ordered) {
    output = output.slice(0, t.index) + t.rendered + output.slice(t.index + t.whole.length);
  }
  return output;
}

const TEMPLATE_RE = /\.template\.(md|txt)$/;

async function findTemplates() {
  // *.template.{md,txt} at repo root and in catalog/.
  const out = [];
  const rootEntries = await readdir(REPO);
  for (const e of rootEntries) {
    if (TEMPLATE_RE.test(e)) out.push(join(REPO, e));
  }
  try {
    const catalogEntries = await readdir(join(REPO, 'catalog'));
    for (const e of catalogEntries) {
      if (TEMPLATE_RE.test(e)) out.push(join(REPO, 'catalog', e));
    }
  } catch {}
  return out;
}

function outputPathFor(templatePath) {
  return templatePath.replace(/\.template\.(md|txt)$/, '.$1');
}

function buildLlmsFull(builtByPath) {
  // Concatenate README.md + catalog/*.md (templates already rendered).
  // Order: README, catalog/README, then catalog/*.md sorted.
  const readmePath = join(REPO, 'README.md');
  const catalogReadme = join(REPO, 'catalog', 'README.md');
  const catalogDir = join(REPO, 'catalog');

  const order = [];
  if (builtByPath.has(readmePath)) order.push(readmePath);
  if (builtByPath.has(catalogReadme)) order.push(catalogReadme);
  const others = [...builtByPath.keys()]
    .filter((p) => dirname(p) === catalogDir && p !== catalogReadme && p.endsWith('.md'))
    .sort();
  for (const p of others) order.push(p);

  const sep = '='.repeat(72);
  const header = [
    '# Claude Code Handbook на русском — full text',
    '',
    '> Все материалы handbook одним файлом для подгрузки в LLM-контекст.',
    '> Источник: https://github.com/sfrangulov/claude-code-handbook-ru',
    '> Точка правды для каждой секции — соответствующий .md в репо.',
    '',
  ].join('\n');

  const sections = order.map((p) => {
    // Same output on Windows, where relative() returns backslashes.
    const rel = relative(REPO, p).replaceAll('\\', '/');
    return `${sep}\n# ${rel}\n${sep}\n\n${builtByPath.get(p)}`;
  });

  return `${header}\n${sections.join('\n\n')}\n`;
}

async function writeOrCheck(outPath, output, tpl, check) {
  if (check) {
    const existing = await readFile(outPath, 'utf8').catch(() => '');
    if (existing !== output) {
      const from = tpl ? `with ${relative(REPO, tpl)}` : '(generated from README + catalog/*.md)';
      process.stderr.write(`✗ ${relative(REPO, outPath)} is out of sync ${from}\n`);
      return 1;
    }
    process.stdout.write(`✓ ${relative(REPO, outPath)}\n`);
    return 0;
  }
  await writeFile(outPath, output);
  const from = tpl ? `(from ${relative(REPO, tpl)})` : '(from README + catalog/*.md)';
  process.stdout.write(`wrote ${relative(REPO, outPath)} ${from}\n`);
  return 0;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const check = args.has('--check');

  const templates = await findTemplates();
  if (!templates.length) {
    process.stderr.write('no *.template.{md,txt} files found\n');
    process.exit(1);
  }

  let stale = 0;
  const builtByPath = new Map();
  for (const tpl of templates) {
    const output = await buildOne(tpl);
    const outPath = outputPathFor(tpl);
    builtByPath.set(outPath, output);
    stale += await writeOrCheck(outPath, output, tpl, check);
  }

  // llms-full.txt: concatenation of just-built README.md + catalog/*.md.
  const fullPath = join(REPO, 'llms-full.txt');
  stale += await writeOrCheck(fullPath, buildLlmsFull(builtByPath), null, check);

  if (check && stale) {
    process.stderr.write(`\n${stale} file(s) out of sync. Run: node scripts/build-readme.mjs\n`);
    process.exit(1);
  }
}

main().catch((err) => {
  process.stderr.write((err.stack || err.message) + '\n');
  process.exit(1);
});
