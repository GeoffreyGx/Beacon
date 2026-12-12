// "Évaluations à venir": the next exams of the personal timetable, the closest first, with a
// countdown on each. Tapping an exam opens the "Mon EDT" tab on its day.
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { daysUntil, upcomingExams, type Exam } from '../lib/exams';
import { timetableLink } from '../lib/homeLinks';
import { usePersonalData } from '../lib/personalData';
import { eventColors, makeStyles, useAppTheme } from '../lib/theme';
import { formatMinutes, parisParts, shortDayLabel, todayKey } from '../lib/time';
import { useNow } from '../lib/useLive';
import { t, tn } from '../lib/i18n';

/** Exams listed; the rest are counted below. */
const MAX_SHOWN = 4;

/** "En cours" / "Aujourd'hui" / "Demain" / "Dans 3 jours". */
function countdown(exam: Exam, nowMs: number): string {
  const now = parisParts(new Date(nowMs));
  const days = daysUntil(now.day, exam.day);
  if (days === 0) return exam.start <= now.minutes ? t('exams.now') : t('common.today');
  if (days === 1) return t('exams.tomorrow');
  return tn('exams.inDays', days);
}

export function ExamsWidget() {
  const { events, error, loading, selected } = usePersonalData();
  const styles = useStyles();
  const { colors } = useAppTheme();
  const focused = useIsFocused();
  const nowMs = useNow(60_000, focused);
  // Recomputed once a minute at most (an exam drops out when it ends).
  const nowMinute = Math.floor(nowMs / 60_000) * 60_000;
  const exams = useMemo(() => (events ? upcomingExams(events, nowMinute) : null), [events, nowMinute]);

  if (loading) return <ActivityIndicator color={colors.textMuted} style={styles.pad} />;
  if (error) return <Text style={[styles.muted, styles.pad]}>{error}</Text>;

  // Always with a day: Mon EDT keeps the day it was left on otherwise.
  const open = (exam?: Exam) => router.navigate(exam ? timetableLink(exam.day, exam.start) : timetableLink(todayKey()));
  const caption = selected && (
    <Text style={styles.caption} numberOfLines={1}>
      {selected.name}
    </Text>
  );

  if (!exams?.length) {
    return (
      <Pressable onPress={() => open()} accessibilityRole="button" style={styles.empty}>
        {caption}
        <Text style={styles.emptyTitle}>{t('exams.none')}</Text>
      </Pressable>
    );
  }

  const c = eventColors(colors, 'Evaluation');
  const shown = exams.slice(0, MAX_SHOWN);
  return (
    <View>
      {caption && <View style={styles.captionRow}>{caption}</View>}
      {shown.map((exam, idx) => {
        const when = countdown(exam, nowMs);
        const date = shortDayLabel(exam.day);
        const time = t('common.timeRange', { start: formatMinutes(exam.start), end: formatMinutes(exam.end) });
        return (
          <Pressable
            key={`${exam.event.start}|${exam.subject}`}
            onPress={() => open(exam)}
            accessibilityRole="button"
            accessibilityLabel={`${exam.subject}, ${date}, ${time}${exam.room ? `, ${exam.room}` : ''}, ${when}`}
            style={({ pressed }) => [styles.row, idx > 0 && styles.rowDivider, pressed && styles.pressed]}
          >
            <View style={styles.date}>
              <Text style={styles.dateDay} numberOfLines={1}>
                {date}
              </Text>
              <Text style={styles.dateTime}>{formatMinutes(exam.start)}</Text>
            </View>
            <View style={[styles.stripe, { backgroundColor: c.border }]} />
            <View style={styles.body}>
              <Text style={[styles.subject, idx === 0 && styles.subjectFirst]} numberOfLines={idx === 0 ? 2 : 1}>
                {exam.subject}
              </Text>
              {!!exam.room && (
                <Text style={styles.muted} numberOfLines={1}>
                  {exam.room}
                </Text>
              )}
            </View>
            <View style={[styles.badge, idx === 0 ? { backgroundColor: c.border } : styles.badgeLater]}>
              <Text style={[styles.badgeText, idx > 0 && styles.badgeTextLater]}>{when}</Text>
            </View>
          </Pressable>
        );
      })}
      {exams.length > MAX_SHOWN && (
        <Pressable onPress={() => open(exams[MAX_SHOWN])} accessibilityRole="button" style={[styles.more, styles.rowDivider]}>
          <Text style={styles.muted}>{tn('exams.more', exams.length - MAX_SHOWN)}</Text>
        </Pressable>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  pad: { padding: 12 },
  caption: { fontSize: 12, fontWeight: '600', color: c.textMuted },
  captionRow: { paddingHorizontal: 12, paddingTop: 8 },
  empty: { padding: 12, gap: 4 },
  emptyTitle: { fontSize: 15, fontWeight: '600', color: c.text },
  muted: { fontSize: 12, color: c.textMuted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12 },
  rowDivider: { borderTopWidth: 1, borderColor: c.gridLine },
  pressed: { backgroundColor: c.pressed },
  date: { width: 72, alignItems: 'flex-end' },
  dateDay: { fontSize: 12, fontWeight: '700', color: c.text },
  dateTime: { fontSize: 11, color: c.textMuted },
  stripe: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  body: { flex: 1, gap: 1 },
  subject: { fontSize: 14, fontWeight: '600', color: c.text },
  subjectFirst: { fontSize: 15, fontWeight: '700' },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeLater: { borderWidth: 1, borderColor: c.gridLine },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  badgeTextLater: { color: c.textMuted },
  more: { paddingVertical: 8, paddingHorizontal: 12, alignItems: 'center' },
}));
