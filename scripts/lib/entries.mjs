// Curated entries of data/*.json with the README section each one belongs to.
// Shared by build-readme.mjs and build-site.mjs.

import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DATA_DIR = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), 'data');

const readJson = async (path) => JSON.parse(await readFile(join(DATA_DIR, path), 'utf8'));

// Which README section an entry belongs to: the longest matching prefix wins.
export const SECTIONS = {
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

export function sectionOf(ref) {
  const key = Object.keys(SECTIONS)
    .filter((k) => ref.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  if (!key) throw new Error(`no README section for "${ref}", add it to SECTIONS`);
  return SECTIONS[key];
}

export const MONTHS_RU = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

export function firstSentence(desc) {
  const m = desc.match(/^.+?[.!?](?=\s+[А-ЯЁA-Z`«\d]|$)/);
  return m ? m[0] : desc;
}

// Every curated entry as { ...entry, url, ref, section: [label, anchor] }, in file
// order. recent.json only points at entries, so it is not one of the sources.
export async function loadCurated() {
  const out = [];
  const collect = (value, ref) => {
    if (Array.isArray(value)) {
      for (const e of value) out.push({ ...e, url: e.url ?? e.link?.url, ref, section: sectionOf(ref) });
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) if (!k.startsWith('_')) collect(v, `${ref}.${k}`);
    }
  };
  for (const f of (await readdir(DATA_DIR)).filter((x) => x.endsWith('.json')).sort()) {
    if (f !== 'recent.json') collect(await readJson(f), f.replace(/\.json$/, ''));
  }
  return out;
}

// Last additions, newest first. Within a day take one entry per section in turn,
// so that six new articles do not push out everything else.
export async function loadRecent() {
  const { items } = await readJson('recent.json');
  const byUrl = new Map();
  for (const e of await loadCurated()) {
    if (e.url && e.desc && !e.ref.startsWith('skills-top') && !byUrl.has(e.url)) byUrl.set(e.url, e);
  }
  // An entry removed or renamed after the last refresh is skipped, not an error.
  const known = items.filter((i) => byUrl.has(i.url)).map((i) => ({ ...byUrl.get(i.url), added: i.added }));
  const seen = new Map();
  const ranked = known.map((e) => {
    const key = `${e.added} ${e.section[0]}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return { ...e, turn: seen.get(key) };
  });
  return ranked.sort((a, b) => b.added.localeCompare(a.added) || a.turn - b.turn);
}

export function dateRu(iso) {
  const [, month, day] = iso.split('-').map(Number);
  return `${day} ${MONTHS_RU[month - 1]}`;
}
