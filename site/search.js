// Поиск на главной. Список записей (search.json) загружается при первом
// обращении к полю. Полосы справа показывают, сколько нашлось в каждом разделе.
(() => {
  const PAGE = 20;
  const $ = (id) => document.getElementById(id);
  const [input, found, status, list, more, tasks] = ['q', 'found', 'status', 'results', 'more', 'tasks'].map($);
  const fresh = document.querySelector('.fresh');
  const bands = [...document.querySelectorAll('.band')];
  const totals = bands.map((b) => b.lastElementChild.textContent);

  const STOP = new Set(('а без бы в во где для до его если есть же за и из или к как какой какие ко ли меня мне можно мой мои на над надо не но нужен нужно о об от перед по под при про с свой свои свою себя сколько со так то у уже хочу через что чтобы это я '
    + 'добавить использовать найти написать настроить начать подключить поставить сделать создать запустить узнать установить лучший лучшие статья '
    + 'the a an for of to in with and or how claude code').split(' '));
  // Имена в каталоге английские, а ищут по-русски.
  const ALSO = {
    браузер: ['browser', 'playwright', 'chrome'], ревью: ['review'], тест: ['test'], баз: ['database', 'sql', 'postgres', 'бд'], данн: ['database', 'sql', 'бд'],
    памят: ['memory'], безопасн: ['security'], дизайн: ['design'], расход: ['usage', 'cost'], стоимост: ['cost', 'usage'],
    деньг: ['расход', 'стоимост', 'cost'], трат: ['расход', 'стоимост', 'usage', 'cost'], трач: ['расход', 'стоимост', 'usage', 'cost'],
    хабр: ['habr'], видео: ['youtube'], хук: ['hook'], скил: ['skill'], плагин: ['plugin'], субагент: ['subagent', 'sub-agent'],
    поиск: ['search'], документ: ['docs', 'docx', 'pdf'], презентац: ['pptx', 'slides'], таблиц: ['xlsx', 'sheets'], почт: ['mail'],
  };

  const clean = (s) => s.toLowerCase().replace(/ё/g, 'е');
  function stem(word) {
    if (!/^[а-я]+$/.test(word)) return word;
    return word.slice(0, word.length - (word.length > 8 ? 3 : word.length > 6 ? 2 : word.length > 3 ? 1 : 0));
  }
  const starts = (stems) => new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${stems.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'u');
  function parse(query) {
    const words = clean(query).split(/[^\p{L}\p{N}.+#-]+/u).filter(Boolean);
    const useful = words.filter((w) => !STOP.has(w));
    return (useful.length ? useful : words).map((w) => {
      const s = stem(w);
      const also = Object.entries(ALSO).filter(([k]) => w.startsWith(k) || k === s).flatMap(([, v]) => v);
      return starts([s, ...also]);
    });
  }

  let index;
  let loading;
  const load = () => (loading ??= fetch('search.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then((rows) => { index = rows.map(([name, url, desc, band, kind]) => ({ name, url, desc, band, kind, n: clean(name), d: clean(`${desc} ${/^https?:/.test(url) ? new URL(url).host : ''}`) })); })
    .catch((e) => { loading = undefined; throw e; }));

  // Вес слова тем больше, чем реже оно встречается: в запросе «секреты в коммите»
  // оба слова важнее, чем «агент». Слово, которого нет нигде, не мешает остальным.
  function find(query) {
    const terms = parse(query)
      .map((t) => ({ at: index.map((e) => (t.test(e.n) ? 2 : t.test(e.d) ? 1 : 0)) }))
      .map((t) => ({ ...t, weight: Math.log(1 + index.length / (t.at.filter(Boolean).length || Infinity)) }))
      .filter((t) => t.weight > 0);
    const total = terms.reduce((sum, t) => sum + t.weight, 0);
    if (!total) return [];
    const rows = index.map((e, i) => {
      const hit = terms.filter((t) => t.at[i]);
      const share = hit.reduce((sum, t) => sum + t.weight, 0) / total;
      const inName = hit.reduce((sum, t) => sum + (t.at[i] === 2 ? t.weight : 0), 0) / total;
      // Сначала отбор и страницы справочника, потом полный каталог.
      return { e, share, score: share + inName * .5 + [.25, .35, 0][e.kind] };
    });
    const best = Math.max(...rows.map((r) => r.share));
    return rows.filter((r) => r.share >= Math.max(.4, best - .35)).sort((x, y) => y.score - x.score).map((r) => r.e);
  }

  function plural(n, one, few, many) {
    const d = n % 10;
    const h = n % 100;
    return `${n} ${d === 1 && h !== 11 ? one : d > 1 && d < 5 && (h < 12 || h > 14) ? few : many}`;
  }

  function item(e) {
    const li = document.createElement('li');
    const band = bands[e.band];
    if (band) li.dataset.ink = band.dataset.ink;
    const a = document.createElement('a');
    a.href = e.url;
    a.textContent = e.name;
    li.append(a);
    if (e.desc) {
      const p = document.createElement('p');
      p.textContent = e.desc;
      li.append(p);
    }
    if (band) {
      const of = document.createElement('p');
      const link = document.createElement('a');
      link.className = 'of';
      link.href = band.getAttribute('href');
      link.textContent = band.firstElementChild.textContent + (e.kind === 2 ? ', из полного каталога' : '');
      of.append(link);
      li.append(of);
    }
    return li;
  }

  let rows = [];
  let shown = 0;
  function showMore() {
    const next = rows.slice(shown, shown + PAGE).map(item);
    list.append(...next);
    shown += next.length;
    more.hidden = shown >= rows.length;
    return next[0];
  }

  function paintBands(counts) {
    const top = counts ? Math.max(...counts) : 0;
    const single = top > 0 && counts.filter((n) => n === top).length === 1;
    bands.forEach((b, i) => {
      b.lastElementChild.textContent = counts ? counts[i] : totals[i];
      b.classList.toggle('none', Boolean(counts) && !counts[i]);
      b.classList.toggle('most', single && counts[i] === top);
    });
  }

  async function run() {
    const query = input.value.trim();
    const on = query.length > 1;
    found.hidden = !on;
    tasks.hidden = fresh.hidden = on;
    history.replaceState(null, '', on ? `?q=${encodeURIComponent(query)}` : location.pathname);
    if (!on) return paintBands();
    if (!index) {
      status.textContent = 'Загружаю список…';
      try {
        await load();
      } catch {
        status.textContent = 'Не удалось загрузить поиск. Проверь подключение к интернету и введи запрос ещё раз или открой нужный раздел.';
        return;
      }
      if (input.value.trim() !== query) return;
    }
    rows = find(query);
    shown = 0;
    list.replaceChildren();
    showMore();
    status.textContent = rows.length
      ? `${rows.length % 10 === 1 && rows.length % 100 !== 11 ? 'Нашлась' : 'Нашлось'} ${plural(rows.length, 'запись', 'записи', 'записей')}`
      : 'Ничего не нашлось. Попробуй одно слово, например «ревью», или открой нужный раздел.';
    tasks.hidden = rows.length > 0;
    paintBands(rows.length ? bands.map((_, i) => rows.filter((e) => e.band === i).length) : null);
  }

  let timer;
  input.addEventListener('focus', () => load().catch(() => {}), { once: true });
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 120); });
  input.form.addEventListener('submit', (ev) => { ev.preventDefault(); clearTimeout(timer); run(); });
  more.addEventListener('click', () => showMore()?.querySelector('a').focus());
  document.addEventListener('keydown', (ev) => {
    if (ev.key === '/' && document.activeElement !== input && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); input.focus(); }
    if (ev.key === 'Escape' && document.activeElement === input) { input.value = ''; run(); }
  });

  const asked = new URLSearchParams(location.search).get('q');
  if (asked) { input.value = asked; run(); }
})();
