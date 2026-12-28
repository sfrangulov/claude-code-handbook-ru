#!/usr/bin/env node
// Build the static site from what is already generated: README.md, docs/*.md,
// catalog/*.md and data/*.json. GitHub Pages publishes the result.
//
// Usage:
//   node scripts/build-site.mjs [outDir]    # default: _site
//
// One page per README section, per document in docs/ and per catalog file.
// A new README section without a page, a link to a missing file and a link to a
// missing heading are errors: the build stops and names them.

import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, posix, resolve } from 'node:path';
import { dateRu, firstSentence, loadCurated, loadRecent } from './lib/entries.mjs';
import { escapeHtml as esc, plainText, renderBlocks, slugger } from './lib/markdown.mjs';

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = resolve(process.argv[2] ?? join(REPO, '_site'));
const ORIGIN = 'https://sfrangulov.github.io';
const BASE = '/claude-code-handbook-ru/';
const SITE = ORIGIN + BASE;
const GITHUB = 'https://github.com/sfrangulov/claude-code-handbook-ru';
const TELEGRAM = 'https://t.me/cc_consultant';

// README section -> its page. `band` is the section label from lib/entries.mjs,
// it carries the number of entries and the colour of the band.
const SECTION_PAGES = {
  'Quickstart за 10 минут': { path: 'start/', description: 'Как установить Claude Code, подключить первые плагины и MCP-серверы. Этого хватит для большинства типичных задач.', title: 'Claude Code с нуля за 10 минут' },
  'Встроенные возможности Claude Code': { path: 'built-in/', title: 'Что уже встроено в Claude Code' },
  'Harness (обвязка)': { path: 'harness/', band: 'Harness', title: 'Harness: обвязка вокруг Claude Code' },
  Skills: { path: 'skills/', band: 'Skills', title: 'Скиллы для Claude Code' },
  'Sub-agents': { path: 'subagents/', band: 'Sub-agents', title: 'Субагенты для Claude Code' },
  'Терминал и сессии агентов': { path: 'terminal/', band: 'Терминал', title: 'Терминал и сессии агентов' },
  'Оркестрация и параллельные агенты': { path: 'orchestration/', band: 'Оркестрация', title: 'Оркестрация: несколько агентов сразу' },
  'Методологии разработки': { path: 'workflows/', band: 'Методологии', title: 'Методологии разработки с Claude Code' },
  Evals: { path: 'evals/', band: 'Evals', title: 'Evals: как проверить, что агент стал лучше' },
  Plugins: { path: 'plugins/', band: 'Plugins', title: 'Плагины для Claude Code' },
  Hooks: { path: 'hooks/', band: 'Hooks', title: 'Хуки для Claude Code' },
  Mods: { path: 'mods/', band: 'Mods', title: 'Моды для Claude Code' },
  'MCP-серверы': { path: 'mcp/', band: 'MCP', title: 'MCP-серверы для Claude Code' },
  'Шаблоны CLAUDE.md': { path: 'claude-md/', band: 'Шаблоны', title: 'Шаблоны CLAUDE.md' },
  'Строки состояния': { path: 'statusline/', band: 'Строки состояния', title: 'Строки состояния для Claude Code' },
  'Мониторинг расхода и стоимости': { path: 'costs/', band: 'Расходы', title: 'Расход токенов в Claude Code: как считать и снижать' },
  'Гайды и контент на русском': { path: 'russian/', description: 'Статьи с Хабра, vc.ru и DTF, курсы на YouTube и документация Claude Code на русском. Рядом с каждой ссылкой указано, о чём материал.', band: 'На русском', title: 'Claude Code на русском: статьи и видео' },
  'Безопасность и корпоративное использование': { path: 'security/', band: 'Безопасность', title: 'Безопасность Claude Code' },
  'Прочие ресурсы': { path: 'misc/', band: 'Прочее', title: 'Прочие ресурсы о Claude Code' },
  'Как добавить ресурс': { path: 'contribute/', description: 'Как предложить скилл, статью или инструмент для справочника и какие проверки пройдёт правка.', title: 'Как добавить ресурс в справочник' },
};
// These sections are the home page itself, a page of its own or a link to GitHub.
const NO_PAGE = { 'С чего начать': '', 'Недавно добавлено': 'new/', 'Содержание': '', 'Лицензия': '' };

const DOC_PAGES = {
  'docs/skill-families-ru.md': { path: 'skill-families/', band: 'Skills', title: 'Superpowers, mattpocock/skills или ECC: какой набор скиллов выбрать' },
  'docs/tips-ru.md': { path: 'tips/', band: 'Harness', title: 'Советы от создателей Claude Code' },
  'catalog/README.md': { path: 'catalog/', title: 'Полный каталог без отбора' },
  'catalog/skills.md': { path: 'catalog/skills/', band: 'Skills', title: 'Каталог скиллов для Claude Code' },
  'catalog/subagents.md': { path: 'catalog/subagents/', band: 'Sub-agents', title: 'Каталог субагентов для Claude Code' },
  'catalog/plugins.md': { path: 'catalog/plugins/', band: 'Plugins', title: 'Каталог плагинов для Claude Code' },
  'catalog/hooks.md': { path: 'catalog/hooks/', band: 'Hooks', title: 'Каталог хуков для Claude Code' },
  'catalog/templates.md': { path: 'catalog/templates/', band: 'Шаблоны', title: 'Каталог шаблонов CLAUDE.md' },
  'catalog/mcp-servers.md': { path: 'catalog/mcp-servers/', band: 'MCP', title: 'Каталог MCP-серверов для Claude Code' },
  'catalog/ecosystem.md': { path: 'catalog/ecosystem/', band: 'Прочее', title: 'Экосистема Claude Code: каталог инструментов' },
  'catalog/ru-content.md': { path: 'catalog/ru-content/', band: 'На русском', title: 'Каталог материалов о Claude Code на русском' },
};
const CATALOG_BANDS = {
  skills: 'Skills', subagents: 'Sub-agents', plugins: 'Plugins', hooks: 'Hooks',
  templates: 'Шаблоны', 'mcp-servers': 'MCP', ecosystem: 'Прочее', 'ru-content': 'На русском',
};

// The README describes a section, not a page, so a few pages need their own
// words for search engines: `description` above wins over the first paragraph.

// Tasks on the home page. The square takes the colour of the band it leads to.
const TASKS = [
  ['Начать с нуля за 10 минут', 'start/'],
  ['Узнать, что уже встроено', 'built-in/'],
  ['Выбрать набор скиллов', 'skill-families/'],
  ['Защитить пароли и токены', 'security/'],
  ['Тратить меньше токенов', 'costs/'],
  ['Запустить несколько агентов', 'orchestration/'],
  ['Подключить базу или браузер', 'mcp/'],
  ['Понять, помогают ли правила', 'evals/'],
];

const problems = [];
const read = (p) => readFile(join(REPO, p), 'utf8');

// ---------------------------------------------------------------- sources

const pages = []; // { path, title, band, source, md, anchors }
const anchorPage = new Map(); // 'README.md#skills' -> 'skills/#skills'
const filePage = new Map([['README.md', ''], ['cheatsheet/index.html', 'cheatsheet/'], ['cheatsheet/cheatsheet.pdf', 'cheatsheet.pdf']]);

function headingsOf(md) {
  const out = [];
  let fenced = false;
  for (const line of md.split('\n')) {
    if (line.trimStart().startsWith('```')) fenced = !fenced;
    const h = !fenced && line.match(/^(#{1,6})\s+(.*)$/);
    if (h) out.push({ level: h[1].length, text: h[2] });
  }
  return out;
}

// One slugger per source file, so anchors match GitHub's numbering of repeats.
function register(page, slug) {
  page.headings = headingsOf(page.md).map((h) => ({ ...h, id: slug(h.text) }));
  for (const h of page.headings) anchorPage.set(`${page.source}#${h.id}`, `${page.path}#${h.id}`);
  for (const m of page.md.matchAll(/<a id="([^"]+)">/g)) anchorPage.set(`${page.source}#${m[1]}`, `${page.path}#${m[1]}`);
  pages.push(page);
}

{
  const slug = slugger();
  const [intro, ...sections] = (await read('README.md')).split(/^(?=## )/m);
  for (const h of headingsOf(intro)) slug(h.text);
  for (const md of sections) {
    const name = plainText(md.match(/^## (.*)$/m)[1]);
    if (name in NO_PAGE) {
      for (const h of headingsOf(md)) anchorPage.set(`README.md#${slug(h.text)}`, NO_PAGE[name]);
    } else if (SECTION_PAGES[name]) {
      register({ ...SECTION_PAGES[name], source: 'README.md', md }, slug);
    } else {
      problems.push(`README section «${name}» has no page: add it to SECTION_PAGES in scripts/build-site.mjs`);
    }
  }
  for (const name of Object.keys(SECTION_PAGES)) {
    if (!pages.some((p) => p.title === SECTION_PAGES[name].title)) problems.push(`no README section «${name}» for ${SECTION_PAGES[name].path}`);
  }
}
for (const [source, page] of Object.entries(DOC_PAGES)) {
  const md = (await read(source)).replace(/^<!--[\s\S]*?-->\s*/, '');
  filePage.set(source, page.path);
  register({ ...page, source, md }, slugger());
}
for (const dir of ['docs', 'catalog']) {
  for (const f of await readdir(join(REPO, dir))) {
    if (f.endsWith('.md') && !f.endsWith('.template.md') && !DOC_PAGES[`${dir}/${f}`]) problems.push(`${dir}/${f} has no page: add it to DOC_PAGES`);
  }
}

// ---------------------------------------------------------------- links

const up = (path) => '../'.repeat(path.split('/').length - 1) || './';

function linkFrom(page) {
  const root = up(page.path);
  const inside = (target) => ({ url: target.startsWith(`${page.path}#`) ? target.slice(page.path.length) : root + target || './', external: false });
  return (href) => {
    if (href.startsWith(SITE)) return inside(href.slice(SITE.length));
    if (/^(https?:|mailto:)/.test(href)) return { url: href, external: true };
    const [file, hash] = href.split('#');
    const target = file ? posix.normalize(posix.join(posix.dirname(page.source), decodeURI(file))) : page.source;
    if (hash) {
      const at = anchorPage.get(`${target}#${decodeURIComponent(hash)}`);
      if (at !== undefined) return inside(at);
      if (filePage.has(target)) problems.push(`${page.source}: no heading for ${href}`);
    }
    if (filePage.has(target)) return inside(filePage.get(target));
    if (!existsSync(join(REPO, target))) {
      problems.push(`${page.source}: no file for ${href}`);
      return { url: '#', external: false };
    }
    const kind = statSync(join(REPO, target)).isDirectory() ? 'tree' : 'blob';
    return { url: `${GITHUB}/${kind}/main/${target.replace(/\/$/, '')}${hash ? `#${hash}` : ''}`, external: true };
  };
}

// ---------------------------------------------------------------- bands

// Rows without an address are parts of a table, not entries (categories of VoltAgent).
const curated = (await loadCurated()).filter((e) => e.url);
const bandPages = Object.values(SECTION_PAGES).filter((p) => p.band);
const bands = bandPages
  .map((p) => ({ label: p.band, path: p.path, key: p.path.replace('/', ''), n: curated.filter((e) => e.section[0] === p.band).length }))
  // «Прочее» closes the book whatever its size.
  .sort((a, b) => (a.label === 'Прочее') - (b.label === 'Прочее') || b.n - a.n);
for (const e of curated) if (!bands.some((b) => b.label === e.section[0])) problems.push(`no band for «${e.section[0]}»`);
const keyOf = (label) => bands.find((b) => b.label === label)?.key;

const edge = (page) => `<nav class="edge" id="sections" aria-label="Разделы">
${bands.map((b) => `<a class="band" data-ink="${b.key}" style="--n:${b.n}" href="${up(page.path)}${b.path}"${b.label === page.band ? ' aria-current="true"' : ''}><span>${b.label}</span><b>${b.n}</b></a>`).join('\n')}
</nav>`;

// ---------------------------------------------------------------- page frame

const FONTS = 'https://fonts.googleapis.com/css2?family=Golos+Text:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&family=Sofia+Sans+Condensed:wght@700;800&display=swap';

function frame(page, main) {
  const root = page.absolute ? BASE : up(page.path);
  const url = SITE + page.path;
  const title = page.path ? `${page.title} | Справочник по Claude Code` : page.title;
  const crumbs = page.path && !page.absolute && {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [['Справочник по Claude Code', SITE], [page.title, url]]
      .map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
  };
  const site = !page.path && { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Справочник по Claude Code', url: SITE, inLanguage: 'ru' };
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.description)}">
${page.absolute ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:locale" content="ru_RU">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:image" content="${SITE}social.png">
<meta name="twitter:card" content="summary_large_image">`}
<meta name="theme-color" content="#fbfbf9">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}">
<link rel="stylesheet" href="${root}style.css">
${crumbs || site ? `<script type="application/ld+json">${JSON.stringify(crumbs || site).replace(/</g, '\\u003c')}</script>\n` : ''}</head>
<body class="${page.path ? 'inner' : 'home'}"${page.band ? ` data-ink="${keyOf(page.band)}"` : ''}>
<a class="skip" href="#main">К содержанию</a>
<div class="sheet">
<header class="top">
<a class="name" href="${root}">Справочник по Claude Code</a>
<nav aria-label="Ссылки"><a class="to-sections" href="#sections">Разделы</a><a href="${root}cheatsheet/">Шпаргалка</a><a href="${TELEGRAM}">Telegram</a><a href="${GITHUB}">GitHub</a></nav>
</header>
<main id="main">
${main}
</main>
</div>
${edge(page)}
</body>
</html>
`;
}

const searchForm = (page) => `<form class="search" role="search" action="${up(page.path)}" method="get">
<label class="hidden" for="q">Поиск по справочнику</label>
<input id="q" name="q" type="search" autocomplete="off" spellcheck="false" placeholder="${page.path ? 'Поиск по справочнику' : 'Например: проверить код перед коммитом'}">
</form>`;

function descriptionOf(md) {
  const para = md.split('\n').find((l) => /^[\p{L}«`*[]/u.test(l) && !/^\*\*Записей/.test(l)) ?? '';
  const text = plainText(para).replace(/^[-*]\s+/, '').replace(/\s*См\. .*$/, '');
  if (text.length <= 160) return text;
  const cut = text.slice(0, 158);
  const sentence = cut.match(/^.{60,}[.!?](?=\s)/);
  return sentence ? sentence[0] : `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[\s,:;–—-]+$/, '')}…`;
}

// ---------------------------------------------------------------- build

const written = new Map(); // path -> html
await rm(OUT, { recursive: true, force: true });
async function emit(path, content) {
  const file = join(OUT, path === '' || path.endsWith('/') ? `${path}index.html` : path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  if (file.endsWith('.html')) written.set(path, content);
}

for (const page of pages) {
  page.description ??= descriptionOf(page.md.replace(/^#{1,2} .*$/m, ''));
  // The page has its own title; «Содержание» of a document is the list below it.
  const body = page.md.replace(/^#{1,2} .*\n/, '').replace(/^## Содержание\n[\s\S]*?(?=^## |^---$)/m, '');
  const ids = page.headings.slice(1).filter((h) => h.text !== 'Содержание').map((h) => h.id);
  const top = page.source === 'README.md' ? 3 : 2;
  const toc = page.headings.filter((h) => h.level === top && h.text !== 'Содержание');
  const link = linkFrom(page);
  const html = renderBlocks(body, { link, heading: () => ids.shift() ?? '' });
  const anchors = [page.headings[0].id, ...[...page.md.match(/^#{1,2} .*$/m)[0].matchAll(/<a id="([^"]+)">/g)].map((m) => m[1])];
  const edit = page.source === 'README.md' ? `${GITHUB}#${encodeURIComponent(page.headings[0].id)}` : `${GITHUB}/blob/main/${page.source}`;
  await emit(page.path, frame(page, `${anchors.map((id) => `<span id="${esc(id)}"></span>`).join('')}<h1>${esc(page.title)}</h1>
${searchForm(page)}
${toc.length > 3 ? `<nav class="toc" aria-label="На этой странице">${toc.map((h) => `<a href="#${esc(h.id)}">${esc(plainText(h.text))}</a>`).join('')}</nav>\n` : ''}<div class="text">
${html}
</div>
<p class="edit">Нашёл ошибку или знаешь ресурс получше? <a href="${edit}">Открой раздел на GitHub</a> и предложи правку.</p>`));
}

const recent = await loadRecent();
{
  const page = { path: 'new/', source: 'README.md', title: 'Недавно добавлено в справочник', description: `Последние ${recent.length} записей справочника по Claude Code: что добавлено, когда и в какой раздел.` };
  const days = [...new Set(recent.map((e) => e.added))];
  const link = linkFrom(page);
  const list = (day) => recent.filter((e) => e.added === day)
    .map((e) => `<li data-ink="${keyOf(e.section[0])}"><a href="${esc(e.url)}" rel="noopener">${esc(e.name)}</a><p>${renderBlocks(e.desc, { link, heading: () => '' }).replace(/^<p>|<\/p>$/g, '')} <a class="of" href="../${bands.find((b) => b.label === e.section[0]).path}">${e.section[0]}</a></p></li>`).join('\n');
  await emit(page.path, frame(page, `<h1>${page.title}</h1>
${searchForm(page)}
<div class="text">
${days.map((d) => `<h2>${dateRu(d)} ${d.slice(0, 4)}</h2>\n<ul class="entries">\n${list(d)}\n</ul>`).join('\n')}
</div>`));
}

{
  const page = { path: '', title: 'Справочник по Claude Code на русском', description: `Больше ${Math.floor(curated.length / 100) * 100} инструментов и статей о Claude Code с описаниями на русском: скиллы, MCP-серверы, субагенты, хуки, плагины и моды. Есть поиск по задаче и шпаргалка на одну страницу.` };
  const inkOf = (path) => keyOf([...pages].find((p) => p.path === path)?.band);
  for (const [, path] of TASKS) if (!pages.some((p) => p.path === path)) problems.push(`task leads to a missing page ${path}`);
  const fresh = [];
  for (const e of recent) if (fresh.length < 3 && !fresh.some((f) => f.section[0] === e.section[0])) fresh.push(e);
  await emit('', frame(page, `<h1>Найди инструмент под&nbsp;свою задачу</h1>
${searchForm(page)}
<div id="found" hidden><p id="status" role="status"></p><ul class="entries" id="results"></ul><button id="more" type="button" hidden>Показать ещё</button></div>
<ul class="tasks" id="tasks">
${TASKS.map(([label, path]) => `<li${inkOf(path) ? ` data-ink="${inkOf(path)}"` : ''}><a href="${path}">${label}</a></li>`).join('\n')}
</ul>
<section class="fresh" aria-labelledby="fresh"><h2 id="fresh"><a href="new/">Недавно добавлено</a></h2>
<ul>${fresh.map((e) => `<li data-ink="${keyOf(e.section[0])}"><a href="${esc(e.url)}" rel="noopener">${esc(e.name)}</a></li>`).join('')}</ul></section>
<script src="search.js" defer></script>`));
}

{
  const page = { path: '404.html', absolute: true, source: 'README.md', title: 'Такой страницы нет', description: 'Страница не найдена.' };
  await emit('404.html', frame(page, `<h1>Такой страницы нет</h1>
<div class="text"><p>Возможно, раздел переименовали. Перейди на <a href="${BASE}">главную</a> и воспользуйся поиском или выбери раздел из списка.</p></div>`)
    .replaceAll('href="../', `href="${BASE}`).replaceAll('href="./', `href="${BASE}`));
}

// Search index: [name, address, description, band number, kind], where kind is
// 0 for a chosen entry, 1 for a page of the site and 2 for the full catalog.
{
  const bandNo = (label) => bands.findIndex((b) => b.label === label);
  const index = [];
  const seen = new Set();
  const add = (name, url, desc, band, kind, key = url.toLowerCase().replace(/\/$/, '')) => {
    if (seen.has(key)) return;
    seen.add(key);
    index.push([name, url, desc, band, kind]);
  };
  const github = (url) => (url.startsWith('./') ? `${GITHUB}/blob/main/${url.slice(2)}` : url);
  for (const e of curated) {
    add(e.name ?? e.slug, github(e.url), plainText(e.desc ?? ''), bandNo(e.section[0]), 0);
    // A nested entry has no address of its own: the parent's page describes it.
    for (const c of e.children ?? []) add(c.name, c.url ?? github(e.url), plainText(c.desc ?? ''), bandNo(e.section[0]), 0, `${e.url} ${c.name}`);
  }
  for (const p of pages) {
    add(p.title, p.path, p.description, bandNo(p.band), 1);
    if (!p.path.startsWith('catalog/')) for (const h of p.headings.slice(1)) if (h.level <= 3 && h.text !== 'Содержание') add(plainText(h.text).replace(/^\d+\.\s+/, ''), `${p.path}#${h.id}`, p.title, bandNo(p.band), 1);
  }
  for (const [file, band] of Object.entries(CATALOG_BANDS)) {
    const lists = Object.values(JSON.parse(await read(`data/catalog/${file}.json`))).filter(Array.isArray);
    for (const e of lists.flat()) add(e.name, e.url, plainText(e.desc ?? ''), bandNo(band), 2);
  }
  await emit('search.json', JSON.stringify(index));
}

for (const f of ['style.css', 'search.js', 'favicon.svg']) await cp(join(REPO, 'site', f), join(OUT, f));
await cp(join(REPO, 'cheatsheet/social-preview.png'), join(OUT, 'social.png'));
for (const f of ['llms.txt', 'llms-full.txt']) await cp(join(REPO, f), join(OUT, f));
// The PDF keeps its old address in the root, the page has moved to cheatsheet/.
for (const f of ['cheatsheet.pdf', 'og.png']) await cp(join(REPO, 'cheatsheet', f), join(OUT, f));
await emit('cheatsheet/', (await read('cheatsheet/index.html')).replace('href="cheatsheet.pdf"', 'href="../cheatsheet.pdf"'));

const listed = [...written.keys()].filter((p) => p !== '404.html');
await emit('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${listed.map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('\n')}
</urlset>
`);

// ---------------------------------------------------------------- self-check

// Every inner link must lead to a written file and, with a hash, to an id there.
const idsOf = new Map([...written].map(([p, html]) => [p, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));
for (const [path, html] of written) {
  const dir = path === '404.html' ? '' : path;
  for (const [, href] of html.matchAll(/<a [^>]*?href="([^"]*)"/g)) {
    if (/^(https?:|mailto:)/.test(href)) continue;
    const u = new URL(href.replace(/&amp;/g, '&'), ORIGIN + BASE + dir);
    const target = decodeURIComponent(u.pathname.slice(BASE.length));
    const hash = decodeURIComponent(u.hash.slice(1));
    if (!u.pathname.startsWith(BASE) || !existsSync(join(OUT, target, target === '' || target.endsWith('/') ? 'index.html' : ''))) problems.push(`${path || 'home'}: broken link ${href}`);
    else if (hash && !idsOf.get(target)?.has(hash)) problems.push(`${path || 'home'}: no #${hash} in ${target || 'home'}`);
  }
  if (/\u0000|undefined|<!-- @|\*\*[^\s*]/.test(html.replace(/<(pre|code)[\s\S]*?<\/\1>/g, ''))) problems.push(`${path || 'home'}: markup left in the text`);
}

if (problems.length) {
  for (const p of [...new Set(problems)]) console.error(`✗ ${p}`);
  process.exit(1);
}
console.log(`✓ ${listed.length} pages, ${curated.length} chosen entries, ${bands.length} bands -> ${OUT}`);
