import { parseInline, parseMarkdown, safeHref } from '../markdown';

describe('parseMarkdown', () => {
  it('parses headings, paragraphs, rules and quotes', () => {
    const blocks = parseMarkdown('# Title\n\nFirst line\nsame paragraph.\n\n---\n\n## Part 1 ##\n> quoted\n> text');
    expect(blocks).toEqual([
      { type: 'heading', level: 1, spans: [{ text: 'Title' }] },
      { type: 'paragraph', spans: [{ text: 'First line same paragraph.' }] },
      { type: 'rule' },
      { type: 'heading', level: 2, spans: [{ text: 'Part 1' }] },
      { type: 'quote', spans: [{ text: 'quoted text' }] },
    ]);
  });

  it('parses bullet and ordered lists, with continuation lines', () => {
    const blocks = parseMarkdown('- one\n- two\n  still two\n\n1. a\n2) b\n');
    expect(blocks).toEqual([
      { type: 'list', ordered: false, items: [[{ text: 'one' }], [{ text: 'two still two' }]] },
      { type: 'list', ordered: true, items: [[{ text: 'a' }], [{ text: 'b' }]] },
    ]);
  });

  it('parses tables (header, separator, rows) and keeps escaped pipes in cells', () => {
    const blocks = parseMarkdown('Intro\n| Service | Why |\n| --- | :---: |\n| **A** | x \\| y |\n| B | z |\nAfter');
    expect(blocks).toEqual([
      { type: 'paragraph', spans: [{ text: 'Intro' }] },
      {
        type: 'table',
        header: [[{ text: 'Service' }], [{ text: 'Why' }]],
        rows: [
          [[{ text: 'A', bold: true }], [{ text: 'x | y' }]],
          [[{ text: 'B' }], [{ text: 'z' }]],
        ],
      },
      { type: 'paragraph', spans: [{ text: 'After' }] },
    ]);
  });

  it('treats a pipe line without separator as text, and handles CRLF', () => {
    expect(parseMarkdown('| not a table |\r\nnext')).toEqual([{ type: 'paragraph', spans: [{ text: '| not a table | next' }] }]);
  });

  it('returns nothing for an empty document', () => {
    expect(parseMarkdown('\n  \n')).toEqual([]);
  });
});

describe('parseInline', () => {
  it('parses bold, italic and code, nested', () => {
    expect(parseInline('a **b _c_ d** `e*f*` g')).toEqual([
      { text: 'a ' },
      { text: 'b ', bold: true },
      { text: 'c', bold: true, italic: true },
      { text: ' d', bold: true },
      { text: ' ' },
      { text: 'e*f*', code: true },
      { text: ' g' },
    ]);
  });

  it('leaves underscores inside words alone', () => {
    expect(parseInline('snake_case_name and _it_.')).toEqual([
      { text: 'snake_case_name and ' },
      { text: 'it', italic: true },
      { text: '.' },
    ]);
  });

  it('parses a whole-line italic', () => {
    expect(parseInline('_Dernière mise à jour : 30 novembre 2026_')).toEqual([
      { text: 'Dernière mise à jour : 30 novembre 2026', italic: true },
    ]);
  });

  it('parses links, bare URLs, www. and e-mail addresses', () => {
    expect(parseInline('[site](https://a.fr/x) or www.cnil.fr, https://b.fr/p?q=1. Mail: me@x.com')).toEqual([
      { text: 'site', href: 'https://a.fr/x' },
      { text: ' or ' },
      { text: 'www.cnil.fr', href: 'https://www.cnil.fr' },
      { text: ', ' },
      { text: 'https://b.fr/p?q=1', href: 'https://b.fr/p?q=1' },
      { text: '. Mail: ' },
      { text: 'me@x.com', href: 'mailto:me@x.com' },
    ]);
  });

  it('keeps the label but drops links with other schemes', () => {
    expect(parseInline('[click](javascript:void0) and [app](beacon://settings)')).toEqual([{ text: 'click and app' }]);
  });

  it('unescapes backslash escapes', () => {
    expect(parseInline('2 \\* 3 \\_x\\_')).toEqual([{ text: '2 * 3 _x_' }]);
  });
});

describe('safeHref', () => {
  it('only accepts http(s) and mailto', () => {
    expect(safeHref('https://a.fr')).toBe('https://a.fr');
    expect(safeHref(' mailto:a@b.fr ')).toBe('mailto:a@b.fr');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('tel:123')).toBeUndefined();
    expect(safeHref('beacon://x')).toBeUndefined();
  });
});
