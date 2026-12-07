// "Changements d'emploi du temps": the history of the changes detected for the watched timetable
// (src/lib/edtHistory.ts), latest first, each entry grouped by day. Opened from the home alert, Mon EDT's
// history button (date bar, next to reload) and the change notifications. Opening it marks everything read; "Clear all" empties it.
import { useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from '../components/Buttons';
import { Icon, type IconName } from '../components/Icon';
import { changeDay, describeChange, summarizeChanges, type TimetableChange } from '../lib/edtDiff';
import { clearChangeHistory, markChangesViewed, useChangeHistory, type HistoryEntry } from '../lib/edtHistory';
import { t } from '../lib/i18n';
import { makeStyles, useAppTheme, type Palette } from '../lib/theme';
import { formatMinutes, parisParts, shortDayLabel, todayKey } from '../lib/time';

export default function ChangesScreen() {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { loaded, entries, viewedAt, unread } = useChangeHistory();

  // Seen once shown, including entries arriving while the screen is open. The "new" dots compare with the
  // viewedAt of when the screen opened (captured during render, before the effect updates it), so they stay.
  const [openedAt, setOpenedAt] = useState<number | null>(loaded ? viewedAt : null);
  if (openedAt === null && loaded) setOpenedAt(viewedAt);
  useEffect(() => {
    if (unread) markChangesViewed();
  }, [unread]);

  const confirmClear = () =>
    Alert.alert(t('changes.clear'), t('changes.clearConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('changes.clear'), style: 'destructive', onPress: () => clearChangeHistory() },
    ]);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            entries.length ? (
              <IconButton icon="delete-bin-line" label={t('changes.clear')} onPress={confirmClear} color={colors.textSecondary} />
            ) : null,
        }}
      />
      <ScrollView
        style={styles.flex}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingBottom: (Platform.OS === 'ios' ? 0 : insets.bottom) + 24 }]}
      >
        {loaded && !entries.length ? (
          <View style={styles.empty}>
            <Icon name="calendar-2-line" size={32} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>{t('changes.empty')}</Text>
            <Text style={styles.emptyHint}>{t('changes.emptyHint')}</Text>
          </View>
        ) : (
          entries.map((entry) => <Entry key={entry.id} entry={entry} fresh={openedAt !== null && entry.at > openedAt} />)
        )}
      </ScrollView>
    </>
  );
}

function Entry({ entry, fresh }: { entry: HistoryEntry; fresh: boolean }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const at = parisParts(new Date(entry.at));
  const time = formatMinutes(at.minutes);
  const when =
    at.day === todayKey() ? t('changes.detectedToday', { time }) : t('changes.detected', { day: shortDayLabel(at.day), time });

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        {fresh && <View style={[styles.dot, { backgroundColor: colors.primary }]} />}
        <Text style={styles.summary}>{summarizeChanges(entry.changes)}</Text>
        <Text style={styles.when}>{when}</Text>
      </View>
      {groupByDay(entry.changes).map(([day, items]) => (
        <View key={day} style={styles.day}>
          <Text style={styles.dayLabel}>{shortDayLabel(day)}</Text>
          {items.map((c, i) => (
            <View key={i} style={styles.lineRow}>
              <View style={styles.lineIcon}>
                <Icon name={KIND_ICONS[c.kind]} size={16} color={kindColor(c.kind, colors)} />
              </View>
              <Text style={styles.line}>{describeChange(c)}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** One icon per kind of change: a cross for a cancelled class, a plus for a new one… */
const KIND_ICONS: Record<TimetableChange['kind'], IconName> = {
  added: 'add-circle-line',
  cancelled: 'close-circle-line',
  removed: 'indeterminate-circle-line',
  moved: 'arrow-left-right-line',
};

function kindColor(kind: TimetableChange['kind'], c: Palette): string {
  if (kind === 'added') return c.freeText;
  if (kind === 'moved') return c.moved;
  return c.danger;
}

function groupByDay(changes: TimetableChange[]): [string, TimetableChange[]][] {
  const days = new Map<string, TimetableChange[]>();
  for (const c of changes) {
    const day = changeDay(c);
    days.set(day, [...(days.get(day) ?? []), c]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b));
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.bg },
  content: { padding: 16, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center' },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    backgroundColor: c.bg,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  summary: { flex: 1, fontSize: 15, fontWeight: '700', color: c.text },
  when: { fontSize: 12, color: c.textMuted },
  day: { gap: 4 },
  dayLabel: { fontSize: 13, fontWeight: '700', color: c.textSecondary },
  lineRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  lineIcon: { paddingTop: 2 },
  line: { flex: 1, fontSize: 14, lineHeight: 20, color: c.text },
  empty: { paddingVertical: 48, gap: 10, alignItems: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: c.text },
  emptyHint: { fontSize: 14, lineHeight: 20, color: c.textSecondary, textAlign: 'center', maxWidth: 420 },
}));
