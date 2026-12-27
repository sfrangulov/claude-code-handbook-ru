// The part of GitHub Markdown this repository uses, rendered to HTML: headings,
// lists, tables, quotes, fenced code, links, code, bold, italic. No dependencies,
// like the other scripts here. Anything else in the source is an error in
// build-site.mjs, not a silent skip.

export const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ANCHOR_RE = /<a id="([^"]+)"><\/a>/g;
// A link text may hold one level of brackets, an address one level of parentheses.
const LINK_RE = /\[((?:[^[\]]|\[[^\]]*\])*)\]\(((?:[^()\s]|\([^()]*\))*)\)/g;
const ITEM_RE = /^\*{0,2}(\[(?:[^[\]]|\[[^\]]*\])*\]\((?:[^()\s]|\([^()]*\))*\))\*{0,2}(?:\s+—\s+([\s\S]+))?$/;

// The words of a heading or a paragraph, without the markup.
export function plainText(md) {
  return md
    .replace(ANCHOR_RE, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(LINK_RE, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// The anchor GitHub gives a heading.
export const slugify = (heading) =>
  plainText(heading).toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');

// Unique anchors within one document: the second «Установка» is «установка-1».
export function slugger() {
  const used = new Map();
  return (heading) => {
    const base = slugify(heading);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
}

// Code and links are set aside as numbered marks, so that nothing inside them is
// taken for markup, and put back at the end.
export function renderInline(md, link) {
  const kept = [];
  const html = renderSpans(md, link, kept);
  const restore = (s) => s.replace(/\u0000(\d+)\u0000/g, (_, i) => restore(kept[i]));
  return restore(html);
}

function renderSpans(md, link, kept) {
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
  let s = md.replace(/(`+)([\s\S]+?)\1/g, (_, __, code) => keep(`<code>${escapeHtml(code.trim())}</code>`));
  s = s.replace(ANCHOR_RE, (_, id) => keep(`<span id="${escapeHtml(id)}"></span>`));
  s = s.replace(LINK_RE, (_, text, href) => {
    const { url, external } = link(href);
    const label = renderSpans(text.replace(/^←\s*|\s*→$/g, ''), link, kept);
    return keep(`<a href="${escapeHtml(url)}"${external ? ' rel="noopener"' : ''}>${label}</a>`);
  });
  return escapeHtml(s)
    // «10 000» stays on one line.
    .replace(/(\d) (?=\d{3}(?!\d))/g, '$1\u00a0')
    .replace(/\\([\\`*_[\]|<>~])/g, '$1')
    .replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^\s*][^*]*?)\*(?![\w*])/g, '$1<em>$2</em>');
}

const isTable = (lines, i) => lines[i].startsWith('|') && /^\|[\s:|-]+\|$/.test((lines[i + 1] ?? '').trim());

function splitRow(row) {
  const cells = [''];
  let code = false;
  const body = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\' && body[i + 1] === '|') { cells[cells.length - 1] += '|'; i++; continue; }
    if (body[i] === '`') code = !code;
    if (body[i] === '|') { cells.push(''); code = false; continue; }
    cells[cells.length - 1] += body[i];
  }
  return cells.map((c) => c.trim());
}

const LIST_RE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

// link(href) returns { url, external }; heading(level, text) returns the id.
export function renderBlocks(source, { link, heading }) {
  const inline = (s) => renderInline(s, link);

  function list(lines) {
    const first = lines[0].match(LIST_RE);
    const ordered = /\d/.test(first[2]);
    const items = [];
    for (const line of lines) {
      const m = line.match(LIST_RE);
      if (m && m[1].length === first[1].length) items.push({ indent: m[1].length + m[2].length + 1, lines: [m[3]] });
      else items.at(-1).lines.push(line.slice(Math.min(items.at(-1).indent, line.length - line.trimStart().length)));
    }
    // A list of resources: a name with an address, then what it is.
    const entries = !ordered && items.every((i) => i.lines.length === 1 && ITEM_RE.test(i.lines[0]));
    if (entries) {
      const bare = items.every((i) => !i.lines[0].match(ITEM_RE)[2]);
      const html = items.map((i) => {
        const [, name, desc] = i.lines[0].match(ITEM_RE);
        return `<li>${inline(name)}${desc ? `<p>${inline(desc)}</p>` : ''}</li>`;
      });
      return `<ul class="${bare ? 'names' : 'entries'}">\n${html.join('\n')}\n</ul>`;
    }
    const tag = ordered ? 'ol' : 'ul';
    const start = ordered && parseInt(first[2], 10) !== 1 ? ` start="${parseInt(first[2], 10)}"` : '';
    const html = items.map(({ lines: [head, ...rest] }) => {
      const tail = [];
      while (rest.length && rest[0].trim() && !LIST_RE.test(rest[0]) && !rest[0].startsWith('```')) tail.push(rest.shift());
      return `<li>${inline([head, ...tail].join(' '))}${rest.some((l) => l.trim()) ? blocks(rest) : ''}</li>`;
    });
    return `<${tag}${start}>\n${html.join('\n')}\n</${tag}>`;
  }

  function table(rows) {
    const [head, align, ...body] = rows.map(splitRow);
    const cls = align.map((a) => (/^-+:$/.test(a) ? ' class="num"' : ''));
    const row = (cells, tag) => `<tr>${cells.map((c, i) => `<${tag}${cls[i] ?? ''}>${inline(c)}</${tag}>`).join('')}</tr>`;
    return `<div class="table" tabindex="0"><table>\n<thead>${row(head, 'th')}</thead>\n<tbody>\n${body.map((r) => row(r, 'td')).join('\n')}\n</tbody>\n</table></div>`;
  }

  function blocks(lines) {
    const out = [];
    let i = 0;
    const until = (test) => {
      const from = i;
      while (i < lines.length && test(lines[i], i)) i++;
      return lines.slice(from, i);
    };
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim() || /^---+$/.test(line.trim())) { i++; continue; }
      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        const id = heading(h[1].length, h[2]);
        out.push(`<h${h[1].length} id="${escapeHtml(id)}">${inline(h[2])}</h${h[1].length}>`);
        i++;
      } else if (line.startsWith('```')) {
        i++;
        const code = until((l) => !l.startsWith('```'));
        i++;
        out.push(`<pre tabindex="0"><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      } else if (line.startsWith('>')) {
        const quote = until((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, ''));
        quote[0] = quote[0].replace(/^[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F]+\s+/u, '');
        out.push(`<blockquote>${blocks(quote)}</blockquote>`);
      } else if (isTable(lines, i)) {
        out.push(table(until((l) => l.startsWith('|'))));
      } else if (LIST_RE.test(line)) {
        // An item goes on over a blank line only when what follows is indented.
        const items = until((l, n) => LIST_RE.test(l) || /^\s+\S/.test(l) || (!l.trim() && /^\s+\S/.test(lines[n + 1] ?? '')));
        out.push(list(items));
      } else {
        const text = until((l, n) => l.trim() && !/^(#{1,6}\s|```|>)/.test(l) && !isTable(lines, n) && !(LIST_RE.test(l) && n > i));
        out.push(`<p>${inline(text.join('\n').replace(/^[\p{Extended_Pictographic}\uFE0F]+\s+/u, ''))}</p>`);
      }
    }
    return out.join('\n');
  }

  return blocks(source.split('\n'));
}
