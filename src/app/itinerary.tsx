// "Itinéraire": journeys to the university (or any stop) over ORIZO and ZOU!, like a maps app (src/lib/journey.ts).
// Start: the home stop (settings), the user's position or any stop; destination: the Centre-ville or Agroparc
// campus (the stops chosen in the settings) or any stop; leaving now or later. Tapping a journey opens its
// step-by-step summary. Opened from the bus widget and the home bus card (params `from` / `to`: stop names).
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
        {/* Start */}
        <Text style={styles.label}>{t('itinerary.from')}</Text>
        <View style={styles.chips}>
          <Chip
            icon="home-5-line"
            label={prefs.homeStop ? `${t('itinerary.home')} · ${prefs.homeStop}` : t('itinerary.home')}
            selected={start.kind === 'home'}
            onPress={() => setStart({ kind: 'home' })}
          />
          <Chip
            icon="focus-3-line"
            label={t('itinerary.position')}
            selected={start.kind === 'position'}
            busy={locating}
            onPress={locate}
          />
          <Chip
            icon="map-pin-2-line"
            label={start.kind === 'stop' ? start.name : t('itinerary.otherStop')}
            selected={start.kind === 'stop'}
            onPress={() => setPicker('start')}
          />
        </View>
        {locateError && <Text style={styles.error}>{locateError}</Text>}

        {/* Destination */}
        <Text style={styles.label}>{t('itinerary.to')}</Text>
        <View style={styles.chips}>
          <Chip
            icon="graduation-cap-line"
            label={`${t('itinerary.centre')} · ${prefs.centreStop}`}
            selected={destination.kind === 'centre'}
            onPress={() => setDestination({ kind: 'centre' })}
          />
          <Chip
            icon="graduation-cap-line"
            label={`${t('itinerary.agroparc')} · ${prefs.campusStop}`}
            selected={destination.kind === 'agroparc'}
            onPress={() => setDestination({ kind: 'agroparc' })}
          />
          <Chip
            icon="map-pin-2-line"
            label={destination.kind === 'stop' ? destination.name : t('itinerary.otherStop')}
            selected={destination.kind === 'stop'}
            onPress={() => setPicker('destination')}
          />
        </View>

        {/* Departure time */}
        <View style={styles.timeRow}>
          <RoundButton
            icon="subtract-line"
            label={t('itinerary.earlierA11y')}
            disabled={departAt === null || departAt - STEP_MS <= now}
            onPress={() => setDepartAt(departAt !== null && departAt - STEP_MS > now ? departAt - STEP_MS : null)}
          />
          <Pressable
            onPress={() => setDepartAt(null)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.timeLabel, pressed && styles.pressed]}
          >
            <Icon name="time-line" size={16} color={colors.textSecondary} />
            <Text style={styles.timeText}>
              {departAt !== null && departAt > now ? t('itinerary.leaveAt', { time: hhmm(departAt) }) : t('itinerary.leaveNow')}
            </Text>
          </Pressable>
          <RoundButton
            icon="add-line"
            label={t('itinerary.laterA11y')}
            disabled={false}
            onPress={() => setDepartAt(Math.max(departAt ?? now, now) + STEP_MS)}
          />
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
          if (name && picker === 'start') setStart({ kind: 'stop', name });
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

function Chip({
  icon,
  label,
  selected,
  busy,
  onPress,
}: {
  icon: IconName;
  label: string;
  selected: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const color = selected ? colors.inverseText : colors.textSecondary;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected, busy }}
      style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : <Icon name={icon} size={16} color={color} />}
      <Text style={[styles.chipText, selected && styles.chipTextSelected]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function RoundButton({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.round, (pressed || disabled) && styles.pressed]}
    >
      <Icon name={icon} size={20} color={disabled ? colors.textFaint : colors.primary} />
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.bg },
  content: { gap: 10, paddingTop: 16, width: '100%', maxWidth: 720, alignSelf: 'center' },
  label: { fontSize: 13, fontWeight: '700', color: c.textMuted, letterSpacing: 0.3, textTransform: 'uppercase' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: c.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  chipSelected: { backgroundColor: c.inverseBg, borderColor: c.inverseBg },
  chipText: { fontSize: 14, color: c.textSecondary, flexShrink: 1 },
  chipTextSelected: { color: c.inverseText, fontWeight: '600' },
  pressed: { opacity: 0.6 },
  error: { fontSize: 12, color: c.danger },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  timeLabel: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
  },
  timeText: { fontSize: 15, fontWeight: '600', color: c.text },
  round: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceAlt,
  },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  results: { gap: 10, marginTop: 4 },
  spinner: { marginVertical: 24 },
  empty: { fontSize: 14, color: c.textMuted, textAlign: 'center', paddingVertical: 24 },
  muted: { fontSize: 12, color: c.textMuted },
  footer: { fontSize: 11, textAlign: 'center', marginTop: 8 },
}));
