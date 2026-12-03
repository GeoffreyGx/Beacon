// Renders the Markdown subset parsed by `lib/markdown.ts` with the app theme. Links open in the
// browser / mail app (only http(s) and mailto survive parsing). Tables become rows of equal columns.
import { Fragment, useMemo } from 'react';
import { Linking, Text, View, type TextStyle } from 'react-native';
import { parseMarkdown, type Span } from '../lib/markdown';
import { makeStyles } from '../lib/theme';

export function Markdown({ source }: { source: string }) {
  const styles = useStyles();
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return (
    <View style={styles.root}>
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'heading':
            return (
              <Text
                key={i}
                role="heading"
                style={[styles.heading, b.level === 1 ? styles.h1 : b.level === 2 ? styles.h2 : styles.h3]}
              >
                <Spans spans={b.spans} />
              </Text>
            );
          case 'paragraph':
            return (
              <Text key={i} style={styles.body}>
                <Spans spans={b.spans} />
              </Text>
            );
          case 'quote':
            return (
              <View key={i} style={styles.quote}>
                <Text style={styles.body}>
                  <Spans spans={b.spans} />
                </Text>
              </View>
            );
          case 'list':
            return (
              <View key={i} style={styles.list}>
                {b.items.map((item, j) => (
                  <View key={j} style={styles.item}>
                    <Text style={[styles.body, styles.marker]}>{b.ordered ? `${j + 1}.` : '•'}</Text>
                    <Text style={[styles.body, styles.itemText]}>
                      <Spans spans={item} />
                    </Text>
                  </View>
                ))}
              </View>
            );
          case 'table':
            return (
              <View key={i} style={styles.table}>
                {[b.header, ...b.rows].map((row, j) => (
                  <View key={j} style={[styles.tr, j > 0 && styles.trBorder, j === 0 && styles.th]}>
                    {b.header.map((_, k) => (
                      <Text key={k} style={[styles.td, j === 0 && styles.bold]}>
                        <Spans spans={row[k] ?? []} />
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            );
          case 'rule':
            return <View key={i} style={styles.rule} />;
        }
      })}
    </View>
  );
}

function Spans({ spans }: { spans: Span[] }) {
  const styles = useStyles();
  return spans.map((s, i) => {
    const style: TextStyle[] = [];
    if (s.bold) style.push(styles.bold);
    if (s.italic) style.push(styles.italic);
    if (s.code) style.push(styles.code);
    if (s.href) {
      const href = s.href;
      return (
        <Text key={i} role="link" style={[...style, styles.link]} onPress={() => Linking.openURL(href).catch(() => {})}>
          {s.text}
        </Text>
      );
    }
    return style.length ? (
      <Text key={i} style={style}>
        {s.text}
      </Text>
    ) : (
      <Fragment key={i}>{s.text}</Fragment>
    );
  });
}

const useStyles = makeStyles((c) => ({
  root: { gap: 12 },
  heading: { color: c.text, fontWeight: '800' },
  h1: { fontSize: 24, lineHeight: 30 },
  h2: { fontSize: 18, lineHeight: 24, marginTop: 8 },
  h3: { fontSize: 16, lineHeight: 22, marginTop: 4 },
  body: { fontSize: 15, lineHeight: 22, color: c.textSecondary },
  bold: { fontWeight: '700', color: c.text },
  italic: { fontStyle: 'italic' },
  code: { fontFamily: 'Menlo', fontSize: 14 },
  link: { color: c.primary, textDecorationLine: 'underline' },
  quote: { borderLeftWidth: 3, borderLeftColor: c.border, paddingLeft: 10 },
  list: { gap: 6 },
  item: { flexDirection: 'row', gap: 8 },
  marker: { minWidth: 14 },
  itemText: { flex: 1 },
  table: { borderWidth: 1, borderColor: c.border, borderRadius: 10, overflow: 'hidden' },
  tr: { flexDirection: 'row' },
  th: { backgroundColor: c.surfaceAlt },
  trBorder: { borderTopWidth: 1, borderTopColor: c.border },
  td: { flex: 1, padding: 8, fontSize: 13, lineHeight: 18, color: c.textSecondary },
  rule: { height: 1, backgroundColor: c.border, marginVertical: 8 },
}));
