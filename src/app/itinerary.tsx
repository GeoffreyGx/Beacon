// "Itinéraire": journeys to the university (or any stop) over ORIZO and ZOU!, like a maps app (src/lib/journey.ts).
// Start: the home stop (settings), the user's position or any stop; destination: the Centre-ville or Agroparc
// campus (the stops chosen in the settings) or any stop; leaving now or later. Tapping a journey opens its
// step-by-step summary. Opened from the bus widget (its itinerary button and journey sheet) and the home bus card
// (params `from` / `to`: stop names). Start and destination are `Segmented` choices like the bus settings, the time
// a ‹ › pill with LIVE like the timetables' date bar.
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Segmented } from '../components/Buttons';
import { LiveButton } from '../components/DateBar';
import { Icon, type IconName } from '../components/Icon';
import { JourneyCard, JourneySheet } from '../components/Journey';
import { StopPicker, type PinnedStop } from '../components/StopPicker';
import { CAMPUS_STOPS, CENTRE_STOPS } from '../lib/bus';
import { useBusPrefs } from '../lib/busPrefs';
import { t } from '../lib/i18n';
import { planJourneys, type Journey, type Place } from '../lib/journey';
import { requestPosition } from '../lib/location';
import { makeStyles, useAppTheme } from '../lib/theme';
import { formatMinutes, parisParts } from '../lib/time';
import { useRealtime, useTimetable } from '../lib/useBus';
import { useNow } from '../lib/useLive';

type Start = { kind: 'home' } | { kind: 'position'; coords: [number, number] } | { kind: 'stop'; name: string };
type Destination = { kind: 'centre' } | { kind: 'agroparc' } | { kind: 'stop'; name: string };

const STEP_MS = 15 * 60_000;
const hhmm = (ms: number) => formatMinutes(parisParts(new Date(ms)).minutes);
const isOneOf = (list: readonly string[], name: string | undefined) => !!name && list.includes(name);

function initialDestination(to: string | undefined): Destination {
  if (isOneOf(CAMPUS_STOPS, to)) return { kind: 'agroparc' };
  if (to && !isOneOf(CENTRE_STOPS, to)) return { kind: 'stop', name: to };
  return { kind: 'centre' };
}

export default function ItineraryScreen() {
  const params = useLocalSearchParams<{ from?: string; to?: string }>();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useAppTheme();
  const prefs = useBusPrefs();
  const rt = useRealtime(focused);
  const { timetable, error, zouError, zouLoading } = useTimetable(focused, rt, { zou: true });
  const now = useNow(30_000, focused);

  const [start, setStart] = useState<Start>(() => (params.from ? { kind: 'stop', name: params.from } : { kind: 'home' }));
  const [destination, setDestination] = useState<Destination>(() => initialDestination(params.to));
  const [departAt, setDepartAt] = useState<number | null>(null);
  const [picker, setPicker] = useState<'start' | 'destination' | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Journey | null>(null);

  const leaveAt = departAt !== null && departAt > now ? departAt : now;

  const from: Place | null =
    start.kind === 'position'
      ? { kind: 'point', coords: start.coords, label: t('itinerary.position') }
      : start.kind === 'stop'
        ? { kind: 'stop', name: start.name }
        : prefs.homeStop
          ? { kind: 'stop', name: prefs.homeStop }
          : null;
  const fromLabel =
    start.kind === 'position' ? t('itinerary.position') : start.kind === 'home' ? t('itinerary.home') : start.name;
  const toStop =
    destination.kind === 'centre' ? prefs.centreStop : destination.kind === 'agroparc' ? prefs.campusStop : destination.name;
  const to: Place = { kind: 'stop', name: toStop };
  const toLabel =
    destination.kind === 'stop'
      ? destination.name
      : t('itinerary.university', {
          campus: destination.kind === 'centre' ? t('itinerary.centre') : t('itinerary.agroparc'),
          stop: toStop,
        });

  // Fast enough to run on every render that changes its inputs (tens of ms, see journey.ts).
  const journeys = timetable && from ? planJourneys(timetable, rt, from, to, leaveAt, 5) : null;

  const locate = async () => {
    if (locating) return;
    setLocating(true);
    setLocateError(null);
    try {
      const coords = await requestPosition();
      if (coords) setStart({ kind: 'position', coords });
      else setLocateError(t('bus.locateDenied'));
    } catch {
      setLocateError(t('bus.locateFailed'));
    } finally {
      setLocating(false);
    }
  };

  const pinned: PinnedStop[] = [
    ...(prefs.homeStop
      ? [{ name: prefs.homeStop, icon: 'home-5-line' as const, a11y: t('bus.homeStopA11y', { stop: prefs.homeStop }) }]
      : []),
    ...[...CENTRE_STOPS, ...CAMPUS_STOPS].map((name) => ({
      name,
      icon: 'graduation-cap-line' as const,
      a11y: t('bus.campusStopA11y', { stop: name }),
    })),
  ];

  const startIcon: IconName =
    start.kind === 'home' ? 'home-5-line' : start.kind === 'position' ? 'focus-3-line' : 'map-pin-2-line';
  const later = departAt !== null && departAt > now;

  return (
    <View style={styles.flex}>
      <ScrollView
        style={styles.flex}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: insets.left + 16,
            paddingRight: insets.right + 16,
            paddingBottom: (Platform.OS === 'ios' ? 0 : insets.bottom) + 24,
          },
        ]}
      >
        {/* Start and destination: the same segmented choice as the bus settings, the stop it stands for below.
            "Autre arrêt" opens the stop picker (again when already chosen, to change it). */}
        <Text style={styles.label}>{t('itinerary.from')}</Text>
        <Segmented
          options={[
            { value: 'home', label: t('itinerary.home'), icon: 'home-5-line' },
            { value: 'position', label: t('itinerary.position'), icon: 'focus-3-line' },
            { value: 'stop', label: t('itinerary.otherStop'), icon: 'map-pin-2-line' },
          ]}
          value={start.kind}
          onChange={(kind) => (kind === 'home' ? setStart({ kind }) : kind === 'position' ? locate() : setPicker('start'))}
        />
        {locating ? (
          <ActivityIndicator size="small" color={colors.textMuted} style={styles.caption} />
        ) : locateError ? (
          <Text style={[styles.error, styles.caption]}>{locateError}</Text>
        ) : (
          <Caption icon={startIcon} text={start.kind === 'home' ? prefs.homeStop : fromLabel} />
        )}

        <Text style={styles.label}>{t('itinerary.to')}</Text>
        <Segmented
          options={[
            { value: 'centre', label: t('itinerary.centre'), icon: 'graduation-cap-line' },
            { value: 'agroparc', label: t('itinerary.agroparc'), icon: 'graduation-cap-line' },
            { value: 'stop', label: t('itinerary.otherStop'), icon: 'map-pin-2-line' },
          ]}
          value={destination.kind}
          onChange={(kind) => (kind === 'stop' ? setPicker('destination') : setDestination({ kind }))}
        />
        <Caption icon={destination.kind === 'stop' ? 'map-pin-2-line' : 'graduation-cap-line'} text={toStop} />

        {/* Departure time: like the timetables' date bar, ‹ time › then LIVE to come back to now */}
        <View style={styles.timeRow}>
          <View style={styles.timeNav}>
            <Pressable
              onPress={() => setDepartAt(later && departAt - STEP_MS > now ? departAt - STEP_MS : null)}
              disabled={!later}
              accessibilityRole="button"
              accessibilityLabel={t('itinerary.earlierA11y')}
              accessibilityState={{ disabled: !later }}
              style={[styles.navButton, styles.navLeft, !later && styles.disabled]}
            >
              <Icon name="arrow-left-s-line" size={20} color={colors.textSecondary} />
            </Pressable>
            <View style={styles.timeLabel}>
              <Icon name="time-line" size={16} color={colors.textSecondary} />
              <Text style={styles.timeText} numberOfLines={1}>
                {later ? t('itinerary.leaveAt', { time: hhmm(departAt) }) : t('itinerary.leaveNow')}
              </Text>
            </View>
            <Pressable
              onPress={() => setDepartAt(Math.max(departAt ?? now, now) + STEP_MS)}
              accessibilityRole="button"
              accessibilityLabel={t('itinerary.laterA11y')}
              style={[styles.navButton, styles.navRight]}
            >
              <Icon name="arrow-right-s-line" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>
          <LiveButton live={!later} onPress={() => setDepartAt(null)} />
        </View>

        {/* Results */}
        {zouLoading && (
          <View style={styles.note}>
            <ActivityIndicator size="small" color={colors.textMuted} />
            <Text style={styles.muted}>{t('itinerary.zouLoading')}</Text>
          </View>
        )}
        {zouError && <Text style={styles.muted}>{t('itinerary.zouUnavailable', { error: zouError })}</Text>}
        {!from ? (
          <Text style={styles.empty}>{t('itinerary.noStart')}</Text>
        ) : !timetable ? (
          error ? (
            <Text style={styles.empty}>{t('bus.unavailable', { error })}</Text>
          ) : (
            <ActivityIndicator color={colors.textMuted} style={styles.spinner} />
          )
        ) : journeys && journeys.length === 0 ? (
          <Text style={styles.empty}>{t('itinerary.none')}</Text>
        ) : (
          <View style={styles.results}>
            {journeys?.map((j, i) => (
              <JourneyCard key={i} journey={j} tt={timetable} now={now} onPress={() => setSelected(j)} />
            ))}
          </View>
        )}
        <Text style={[styles.muted, styles.footer]}>{t('itinerary.footer')}</Text>
      </ScrollView>

      <StopPicker
        visible={picker !== null}
        title={t('bus.chooseStop')}
        value={
          picker === 'start' ? (start.kind === 'stop' ? start.name : null) : destination.kind === 'stop' ? destination.name : null
        }
        timetable={timetable}
        error={error}
        pinned={pinned}
        onSelect={(name) => {
          // A stop that is one of the quick choices selects it, for the start as for the destination.
          if (name && picker === 'start') setStart(name === prefs.homeStop ? { kind: 'home' } : { kind: 'stop', name });
          if (name && picker === 'destination')
            setDestination(
              name === prefs.centreStop
                ? { kind: 'centre' }
                : name === prefs.campusStop
                  ? { kind: 'agroparc' }
                  : { kind: 'stop', name },
            );
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <JourneySheet journey={selected} tt={timetable} from={fromLabel} to={toLabel} onClose={() => setSelected(null)} />
    </View>
  );
}

/** The stop a choice stands for, under its segmented control. Nothing for a home stop not set yet. */
function Caption({ icon, text }: { icon: IconName; text: string | null }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  if (!text) return null;
  return (
    <View style={[styles.captionRow, styles.caption]}>
      <Icon name={icon} size={14} color={colors.textMuted} />
      <Text style={styles.captionText} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.bg },
  content: { gap: 10, paddingTop: 16, width: '100%', maxWidth: 720, alignSelf: 'center' },
  label: { fontSize: 13, fontWeight: '700', color: c.textMuted, letterSpacing: 0.3, textTransform: 'uppercase', marginTop: 4 },
  error: { fontSize: 12, color: c.danger },
  caption: { marginTop: -4, alignSelf: 'flex-start' },
  captionRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  captionText: { fontSize: 13, color: c.textSecondary, flexShrink: 1 },
  // Same pill as the timetables' DateBar.
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  timeNav: { flex: 1, flexDirection: 'row', alignItems: 'stretch' },
  navButton: { justifyContent: 'center', paddingHorizontal: 6, borderWidth: 1, borderColor: c.border, backgroundColor: c.bg },
  navLeft: { borderTopLeftRadius: 999, borderBottomLeftRadius: 999, borderRightWidth: 0 },
  navRight: { borderTopRightRadius: 999, borderBottomRightRadius: 999, borderLeftWidth: 0 },
  disabled: { opacity: 0.4 },
  timeLabel: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceAlt,
  },
  timeText: { fontSize: 14, fontWeight: '600', color: c.text, flexShrink: 1 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  results: { gap: 10, marginTop: 4 },
  spinner: { marginVertical: 24 },
  empty: { fontSize: 14, color: c.textMuted, textAlign: 'center', paddingVertical: 24 },
  muted: { fontSize: 12, color: c.textMuted },
  footer: { fontSize: 11, textAlign: 'center', marginTop: 8 },
}));
