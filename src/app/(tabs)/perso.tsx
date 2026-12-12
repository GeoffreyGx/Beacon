// "Mon EDT": the user's default timetable (events_perso). Phones: one weekday,
// swipe left/right to change day (weekends are skipped: the university is closed). Wide screens: Monday–Friday week. The date bar's history button (next to reload) opens
// the timetable changes (/changes), with a dot while some are unread. Home widgets open it on a given day and class
// (`timetableLink` in homeLinks.ts).
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AgendaGrid } from '../../components/AgendaGrid';
import { DateBar } from '../../components/DateBar';
import { DayPager } from '../../components/DayPager';
import { EventSheet } from '../../components/EventSheet';
import { Icon } from '../../components/Icon';
import { OfflineNotice } from '../../components/OfflineNotice';
import { OptionSheet } from '../../components/OptionSheet';
import type { RoomEvent } from '../../lib/edt';
import { useChangeHistory } from '../../lib/edtHistory';
import { eventDay } from '../../lib/events';
import { parseTimetableLink } from '../../lib/homeLinks';
import { usePersonalData } from '../../lib/personalData';
import { makeStyles, useAppTheme } from '../../lib/theme';
import { addDays, addWeekdays, dayLabel, mondayOf, shortDayLabel, todayKey, weekdayOnOrAfter } from '../../lib/time';
import { t } from '../../lib/i18n';

const WIDE_BREAKPOINT = 768;

export default function PersonalScreen() {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_BREAKPOINT;
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useAppTheme();
  const { favoris, selected: favori, selectFavori, events, error, reload, refreshing } = usePersonalData();
  const [pickerOpen, setPickerOpen] = useState(false);
  const { unread } = useChangeHistory();
  const focused = useIsFocused();

  // Always a weekday (a weekend day → the next Monday).
  const [day, setDayRaw] = useState(() => weekdayOnOrAfter(todayKey()));
  const setDay = useCallback((d: string) => setDayRaw(weekdayOnOrAfter(d)), []);
  const [recenter, setRecenter] = useState(0);
  const [selected, setSelected] = useState<RoomEvent | null>(null);
  // Time to centre on a day, set by a home widget's link (else the current time / first class).
  const [focus, setFocus] = useState<{ day: string; minutes: number } | null>(null);

  // A link from a home widget: go to its day (once per link; the tab stays mounted between links).
  const link = parseTimetableLink(useLocalSearchParams());
  const [linkOpened, setLinkOpened] = useState<string | null>(null);
  if (link && link.open !== linkOpened) {
    setLinkOpened(link.open);
    setDay(link.day);
    setFocus(link.minutes !== undefined ? { day: link.day, minutes: link.minutes } : null);
    setRecenter((n) => n + 1);
  }

  // Wide screens: Mon–Fri of the selected day's week.
  const weekDays = useMemo(() => {
    const monday = mondayOf(day);
    return Array.from({ length: 5 }, (_, i) => addDays(monday, i));
  }, [day]);
  const shownDays = wide ? weekDays : [day];

  // On a weekend, "now" is the next Monday.
  const today = weekdayOnOrAfter(todayKey());
  const live = wide ? mondayOf(day) === mondayOf(today) : day === today;
  const goLive = useCallback(() => {
    setFocus(null);
    setDay(todayKey());
    setRecenter((n) => n + 1);
  }, [setDay]);

  const count = events ? events.filter((e) => e.type !== 'Annulation' && shownDays.includes(eventDay(e))).length : 0;

  return (
    <View style={[styles.flex, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={styles.flex}>
        {error ? (
          <View style={styles.center}>
            <Text style={styles.error}>{error}</Text>
          </View>
        ) : !events ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.textMuted} />
          </View>
        ) : wide ? (
          <AgendaGrid
            active={focused}
            days={weekDays}
            events={events}
            onSelect={setSelected}
            recenter={recenter}
            focus={focus && weekDays.includes(focus.day) ? focus.minutes : undefined}
          />
        ) : (
          <DayPager
            day={day}
            onDayChange={setDay}
            move={addWeekdays}
            renderDay={(d) => (
              <View style={styles.flex}>
                <Text style={styles.dayTitle}>{dayLabel(d)}</Text>
                <AgendaGrid
                  active={focused}
                  days={[d]}
                  events={events}
                  onSelect={setSelected}
                  recenter={recenter}
                  focus={focus?.day === d ? focus.minutes : undefined}
                />
              </View>
            )}
          />
        )}
      </View>

      <DateBar
        day={day}
        onDayChange={setDay}
        step={wide ? 7 : 1}
        move={wide ? addDays : addWeekdays}
        dateLabel={wide ? t('perso.weekOf', { day: shortDayLabel(mondayOf(day)) }) : shortDayLabel(day)}
        dateA11yLabel={wide ? t('perso.weekOf', { day: dayLabel(mondayOf(day)) }) : dayLabel(day)}
        live={live}
        onLive={goLive}
        onRefresh={reload}
        refreshing={refreshing}
        actions={
          <Pressable
            onPress={() => router.push('/changes')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={unread ? t('perso.changesUnread') : t('nav.changes')}
            style={({ pressed }) => [styles.historyButton, pressed && styles.pressed]}
          >
            <Icon name="history-line" size={22} color={colors.text} />
            {unread && <View style={[styles.dot, { backgroundColor: colors.danger, borderColor: colors.bg }]} />}
          </Pressable>
        }
      />

      <View style={styles.statusBar}>
        {/* Favori selector */}
        <Pressable
          onPress={() => setPickerOpen(true)}
          disabled={!favoris || favoris.length < 2}
          accessibilityRole="button"
          accessibilityLabel={`${t('perso.pickerA11y', { name: favori?.name ?? t('perso.personal') })}${favoris && favoris.length > 1 ? t('perso.change') : ''}`}
          style={styles.favoriButton}
        >
          <Icon name="calendar-2-line" size={14} color={colors.textSecondary} />
          <Text style={styles.favoriText} numberOfLines={1}>
            {favori ? favori.name : t('perso.timetable')}
          </Text>
          {favoris && favoris.length > 1 && <Icon name="arrow-down-s-line" size={16} color={colors.textMuted} />}
        </Pressable>
        <View style={styles.statusRight}>
          <Text style={styles.muted} numberOfLines={1}>
            {events ? t(wide ? 'perso.countWeek' : 'perso.countDay', { count }) : t('perso.loading')}
          </Text>
          <OfflineNotice variant="inline" />
        </View>
      </View>

      <OptionSheet
        visible={pickerOpen}
        title={t('perso.timetable')}
        options={(favoris ?? []).map((f) => ({
          value: String(f.id),
          label: f.name,
          detail: f.defaut ? t('perso.default') : undefined,
        }))}
        value={favori ? String(favori.id) : ''}
        onClose={() => setPickerOpen(false)}
        onSelect={(id) => {
          selectFavori(Number(id));
          setPickerOpen(false);
        }}
      />

      <EventSheet event={selected} onClose={() => setSelected(null)} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: c.bg },
  dayTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: c.text,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.surfaceAlt,
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: c.surfaceAlt,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  muted: { color: c.textMuted, fontSize: 12, flexShrink: 1 },
  statusRight: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  historyButton: { padding: 4 },
  dot: { position: 'absolute', top: 2, right: 1, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  pressed: { opacity: 0.6 },
  favoriButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginLeft: -8,
    borderRadius: 999,
  },
  favoriText: { fontSize: 12, fontWeight: '600', color: c.textSecondary, flexShrink: 1 },
  error: { color: c.danger, textAlign: 'center' },
}));
