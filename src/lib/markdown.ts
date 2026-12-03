// Small Markdown parser for the documents the Beacon server serves (privacy policy…), rendered by
// `components/Markdown.tsx`. Covers what those documents use, nothing more:
//   blocks: # headings, paragraphs, - / 1. lists, > quotes, | tables |, --- rules
//   inline: **bold** / __bold__, *italic* / _italic_, `code`, [text](url), bare URLs, www. and e-mail addresses
// No HTML, no images, no nesting of blocks. Links are kept only for http(s) and mailto: anything
// else is shown as plain text, so a document can't make the app open arbitrary schemes.

export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string };
export type Block =
  | { type: 'heading'; level: number; spans: Span[] }
  | { type: 'paragraph'; spans: Span[] }
  | { type: 'quote'; spans: Span[] }
  | { type: 'list'; ordered: boolean; items: Span[][] }
  | { type: 'table'; header: Span[][]; rows: Span[][][] }
  | { type: 'rule' };

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const BULLET = /^\s{0,3}([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_ROW = /^\s{0,3}\|.*\|\s*$/;
const TABLE_SEPARATOR = /^\s{0,3}\|(\s*:?-+:?\s*\|)+\s*$/;

/** Cells of a `| a | b |` row (escaped pipes `\|` stay in the cell). */
function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

const startsBlock = (line: string, next: string | undefined) =>
  HEADING.test(line) ||
  RULE.test(line) ||
  BULLET.test(line) ||
  QUOTE.test(line) ||
  (TABLE_ROW.test(line) && next !== undefined && TABLE_SEPARATOR.test(next));

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, spans: parseInline(heading[2]) });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      i++;
      continue;
    }
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1])) {
      const header = cells(line).map((c) => parseInline(c));
      const rows: Span[][][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(cells(lines[i++]).map((c) => parseInline(c)));
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      const ordered = /\d/.test(bullet[1]);
      const items: string[] = [];
      while (i < lines.length) {
        const item = BULLET.exec(lines[i]);
        if (item && /\d/.test(item[1]) === ordered) items.push(item[2]);
        // Indented continuation of the previous item.
        else if (/^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1] += ` ${lines[i].trim()}`;
        else break;
        i++;
      }
      blocks.push({ type: 'list', ordered, items: items.map((c) => parseInline(c)) });
      continue;
    }
    if (QUOTE.test(line)) {
      const parts: string[] = [];
      for (let m; i < lines.length && (m = QUOTE.exec(lines[i])); i++) parts.push(m[1]);
      blocks.push({ type: 'quote', spans: parseInline(parts.join(' ').trim()) });
      continue;
    }
    const parts = [line.trim()];
    for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1]); i++) parts.push(lines[i].trim());
    blocks.push({ type: 'paragraph', spans: parseInline(parts.join(' ')) });
  }
  return blocks;
}

type Style = Omit<Span, 'text'>;

/** Only web and e-mail links are followed. */
export function safeHref(url: string): string | undefined {
  const u = url.trim();
  if (/^https?:\/\/[^\s]+$/i.test(u) || /^mailto:[^\s]+$/i.test(u)) return u;
  return undefined;
}

// Order matters when two patterns start at the same place (`**` before `*`).
const INLINE: { re: RegExp; kind: 'code' | 'link' | 'bold' | 'italic' | 'url' | 'email' }[] = [
  { re: /`([^`]+)`/, kind: 'code' },
  { re: /\[([^\]]+)\]\(\s*([^)\s]+)\s*\)/, kind: 'link' },
  { re: /\*\*(.+?)\*\*|__(.+?)__/, kind: 'bold' },
  // `_x_` only between non-word characters, so snake_case_names stay as they are.
  { re: /\*([^*\s](?:[^*]*[^*\s])?)\*|(?:^|(?<=[\s(«“"']))_([^_\s](?:[^_]*[^_\s])?)_(?=$|[\s).,;:!?»”"'])/, kind: 'italic' },
  { re: /\b(?:https?:\/\/|www\.)[^\s<>()]*[^\s<>().,;:!?'"»”]/, kind: 'url' },
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, kind: 'email' },
];

export function parseInline(source: string, style: Style = {}): Span[] {
  const spans: Span[] = [];
  const push = (text: string, s: Style) => {
    if (!text) return;
    const last = spans[spans.length - 1];
    const same = last && last.bold === s.bold && last.italic === s.italic && last.code === s.code && last.href === s.href;
    if (same) last.text += text;
    else spans.push({ text, ...s });
  };
  let rest = source;
  while (rest) {
    let best: { m: RegExpExecArray; kind: (typeof INLINE)[number]['kind'] } | null = null;
    for (const { re, kind } of INLINE) {
      // No link inside a link label.
      if (style.href && (kind === 'link' || kind === 'url' || kind === 'email')) continue;
      const m = re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { m, kind };
    }
    if (!best) {
      push(rest.replace(/\\([\\`*_[\]#|>-])/g, '$1'), style);
      break;
    }
    const { m, kind } = best;
    push(rest.slice(0, m.index).replace(/\\([\\`*_[\]#|>-])/g, '$1'), style);
    if (kind === 'code') push(m[1], { ...style, code: true });
    else if (kind === 'link') {
      const href = safeHref(m[2]);
      for (const { text, ...s } of parseInline(m[1], href ? { ...style, href } : style)) push(text, s);
    } else if (kind === 'bold' || kind === 'italic') {
      const inner = m[1] ?? m[2];
      for (const { text, ...s } of parseInline(inner, { ...style, [kind]: true })) push(text, s);
    } else if (kind === 'url') push(m[0], { ...style, href: m[0].startsWith('www.') ? `https://${m[0]}` : m[0] });
    else push(m[0], { ...style, href: `mailto:${m[0]}` });
    rest = rest.slice(m.index + m[0].length);
  }
  return spans;
}
