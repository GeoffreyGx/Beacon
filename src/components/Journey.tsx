// Journeys: on the itinerary screen (src/app/itinerary.tsx) a card per option (times, duration, the chain of walks,
// lines and transfer waits, transfers, walking distance); in the home bus widget a one-line `JourneyRow`, the size of a
// departure. Tapping either opens the step-by-step summary: walk to the first stop, wait, line and direction, stops,
// transfers, arrival.
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { lineColor, type Network, type Timetable } from '../lib/bus';
import { journeyChain, journeySteps, type Journey, type RideLeg, type Step } from '../lib/journey';
import { t, tn } from '../lib/i18n';
import { makeStyles, useAppTheme } from '../lib/theme';
import { formatMinutes, parisParts } from '../lib/time';
import { Icon, type IconName } from './Icon';
import { Sheet } from './Sheet';

const hhmm = (ms: number) => formatMinutes(parisParts(new Date(ms)).minutes);

/** 35 → "35 min", 95 → "1 h 35". */
function duration(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? t('duration.min', { m }) : t('duration.hours', { h: Math.floor(m / 60), mm: String(m % 60).padStart(2, '0') });
}

const rides = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride');

/** "1 correspondance · 350 m à pied", "Sans correspondance", "À pied". */
export function journeyDetail(j: Journey) {
  if (!j.rides) return t('itinerary.walkOnly');
  const parts = [j.rides > 1 ? tn('itinerary.transfers', j.rides - 1, { count: j.rides - 1 }) : t('itinerary.noTransfer')];
  if (j.walkMeters > 0) parts.push(t('itinerary.walkMeters', { m: j.walkMeters }));
  return parts.join(' · ');
}

/** Line badge in the line's colours, "ZOU!" written in it for the regional coaches. */
export function LineBadge({ tt, network, line, limited }: { tt: Timetable; network: Network; line: string; limited?: boolean }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const color = lineColor(tt, { network, line }) ?? { bg: colors.primary, text: '#ffffff' };
  return (
    <View style={[styles.badge, { backgroundColor: color.bg }]}>
      {network === 'zou' && <Text style={[styles.badgeNet, { color: color.text }]}>ZOU!</Text>}
      <Text style={[styles.badgeText, { color: color.text }]}>{line}</Text>
      {limited && <Icon name="flashlight-fill" size={12} color={color.text} />}
    </View>
  );
}

export function JourneyCard({
  journey,
  tt,
  now,
  onPress,
}: {
  journey: Journey;
  tt: Timetable;
  now: number;
  onPress: () => void;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const wait = Math.round((journey.departure - now) / 60_000);
  const leave = wait <= 0 ? t('bus.now') : t('itinerary.leaveIn', { wait: duration(journey.departure - now) });
  const live = rides(journey).some((r) => r.realtime);
  const detail = journeyDetail(journey);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t('itinerary.cardA11y', {
        start: hhmm(journey.departure),
        end: hhmm(journey.arrival),
        duration: duration(journey.arrival - journey.departure),
        detail: `${detail}, ${leave}`,
      })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.cardTop}>
        <Text style={styles.cardTimes}>
          {hhmm(journey.departure)} → {hhmm(journey.arrival)}
        </Text>
        <Text style={styles.cardDuration}>{duration(journey.arrival - journey.departure)}</Text>
      </View>
      <View style={styles.chain}>
        {journeyChain(journey).map((item, i) => (
          <View key={i} style={styles.chainItem}>
            {i > 0 && <Icon name="arrow-right-s-line" size={16} color={colors.textFaint} />}
            {item.kind === 'ride' ? (
              <LineBadge tt={tt} network={item.leg.network} line={item.leg.line} limited={item.leg.limited} />
            ) : (
              <View style={styles.walkChip}>
                <Icon name={item.kind === 'walk' ? 'walk-line' : 'time-line'} size={15} color={colors.textSecondary} />
                <Text style={styles.walkText}>{item.minutes}</Text>
              </View>
            )}
          </View>
        ))}
      </View>
      <View style={styles.cardBottom}>
        <Text style={styles.muted} numberOfLines={2}>
          {leave} · {detail}
        </Text>
        {live && <View style={[styles.dot, { backgroundColor: '#22c55e' }]} />}
      </View>
    </Pressable>
  );
}

/** Ride badges shown in a `JourneyRow` before the rest is summed up as "+n". */
const ROW_BADGES = 2;

/**
 * A journey in one row, the size of a departure in the bus widget: the lines taken on the left, the destination and
 * the times in the middle, the wait before leaving and the duration on the right. Tapping it opens its summary.
 */
export function JourneyRow({
  journey,
  tt,
  now,
  title,
  onPress,
}: {
  journey: Journey;
  tt: Timetable;
  now: number;
  /** First line, e.g. "Prochain vers Centre-ville". */
  title: string;
  onPress: () => void;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const legs = rides(journey);
  const mins = Math.max(0, Math.round((journey.departure - now) / 60_000));
  const wait = mins === 0 ? t('bus.now') : mins < 60 ? t('duration.min', { m: mins }) : hhmm(journey.departure);
  const total = duration(journey.arrival - journey.departure);
  const detail = journeyDetail(journey);
  const live = legs.some((r) => r.realtime);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${t('itinerary.cardA11y', {
        start: hhmm(journey.departure),
        end: hhmm(journey.arrival),
        duration: total,
        detail: `${detail}, ${t('itinerary.leaveIn', { wait: duration(journey.departure - now) })}`,
      })}`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowBadges}>
        {legs.length === 0 ? (
          <Icon name="walk-line" size={18} color={colors.textSecondary} />
        ) : (
          legs
            .slice(0, ROW_BADGES)
            .map((leg, i) => <LineBadge key={i} tt={tt} network={leg.network} line={leg.line} limited={leg.limited} />)
        )}
        {legs.length > ROW_BADGES && <Text style={styles.rowMore}>+{legs.length - ROW_BADGES}</Text>}
      </View>
      <View style={styles.rowMiddle}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {hhmm(journey.departure)} → {hhmm(journey.arrival)} · {detail}
        </Text>
      </View>
      <View style={styles.rowRight}>
        <Text style={styles.rowWait}>{wait}</Text>
        <View style={styles.rowStatus}>
          {live && <View style={[styles.dot, { backgroundColor: '#22c55e' }]} />}
          <Text style={styles.muted}>{total}</Text>
        </View>
      </View>
    </Pressable>
  );
}

/** The step-by-step summary of `journey`, in a sheet. */
export function JourneySheet({
  journey,
  tt,
  from,
  to,
  onClose,
  onMore,
}: {
  journey: Journey | null;
  tt: Timetable | null;
  from: string;
  to: string;
  onClose: () => void;
  /** Shows a link to the other journeys (the itinerary screen). */
  onMore?: () => void;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  return (
    <Sheet visible={!!journey} onClose={onClose}>
      {journey && tt && (
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              {hhmm(journey.departure)} → {hhmm(journey.arrival)}
            </Text>
            <Text style={styles.cardDuration}>{duration(journey.arrival - journey.departure)}</Text>
          </View>
          <Text style={[styles.muted, styles.sheetSub]}>{journeyDetail(journey)}</Text>
          {/* The sheet never exceeds the window (landscape too): the steps scroll. */}
          <ScrollView style={styles.stepsScroll} contentContainerStyle={styles.steps}>
            {journeySteps(journey, from, to).map((step, i, all) => (
              <StepRow key={i} step={step} tt={tt} last={i === all.length - 1} />
            ))}
          </ScrollView>
          {onMore && (
            <Pressable
              onPress={onMore}
              accessibilityRole="button"
              style={({ pressed }) => [styles.more, pressed && styles.pressed]}
            >
              <Icon name="route-line" size={18} color={colors.primary} />
              <Text style={styles.moreText}>{t('journey.more')}</Text>
              <Icon name="arrow-right-s-line" size={20} color={colors.textMuted} />
            </Pressable>
          )}
        </View>
      )}
    </Sheet>
  );
}

const STEP_ICONS: Record<Step['kind'], IconName> = {
  start: 'map-pin-user-line',
  walk: 'walk-line',
  wait: 'time-line',
  ride: 'bus-line',
  alight: 'map-pin-2-line',
  arrive: 'flag-2-line',
};

function StepRow({ step, tt, last }: { step: Step; tt: Timetable; last: boolean }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  const ride = step.kind === 'ride' ? step.leg : null;
  const accent = ride ? (lineColor(tt, ride)?.bg ?? colors.primary) : step.kind === 'arrive' ? colors.primary : colors.textMuted;

  let title: string;
  let detail: string | null = null;
  switch (step.kind) {
    case 'start':
      title = t('journey.start', { place: step.place });
      break;
    case 'walk':
      title = t('journey.walk', { min: step.minutes, place: step.to });
      detail = t('itinerary.walkMeters', { m: step.meters });
      break;
    case 'wait':
      title = t('journey.wait', { min: step.minutes, stop: step.stop });
      break;
    case 'ride':
      title = t('journey.ride', { headsign: step.leg.headsign });
      detail = `${step.leg.stops[0]} · ${tn('journey.stops', step.leg.stops.length - 1, {
        count: step.leg.stops.length - 1,
        min: step.minutes,
      })} · ${step.leg.realtime ? t('journey.realtime') : t('journey.scheduled')}`;
      break;
    case 'alight':
      title = t('journey.alight', { stop: step.stop });
      if (step.transfer) detail = t('journey.transfer');
      break;
    case 'arrive':
      title = t('journey.arrive', { place: step.place });
      break;
  }

  // Screen readers get the text as one element (time included), and the list of stops as a button of its own: a
  // button inside an `accessible` view can't be reached.
  return (
    <View style={styles.step}>
      <Text style={styles.stepTime} accessibilityElementsHidden importantForAccessibility="no">
        {hhmm(step.time)}
      </Text>
      <View style={styles.rail}>
        <View style={[styles.stepIcon, { borderColor: accent }]}>
          <Icon name={STEP_ICONS[step.kind]} size={14} color={accent} />
        </View>
        {!last && <View style={[styles.railLine, ride ? { backgroundColor: accent, width: 4 } : null]} />}
      </View>
      <View style={styles.stepBody}>
        <View
          style={styles.stepText}
          accessible
          accessibilityLabel={`${hhmm(step.time)}, ${ride ? `${ride.line}, ` : ''}${title}${detail ? `, ${detail}` : ''}`}
        >
          {ride && (
            <View style={styles.rideHead}>
              <LineBadge tt={tt} network={ride.network} line={ride.line} limited={ride.limited} />
            </View>
          )}
          <Text style={[styles.stepTitle, step.kind === 'arrive' && styles.stepStrong]}>{title}</Text>
          {detail && <Text style={styles.muted}>{detail}</Text>}
        </View>
        {ride && ride.stops.length > 2 && (
          <>
            <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" hitSlop={6}>
              <Text style={styles.link}>{open ? t('journey.hideStops') : t('journey.showStops')}</Text>
            </Pressable>
            {open && <Text style={styles.stopList}>{ride.stops.slice(1, -1).join('\n')}</Text>}
          </>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: {
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.bg,
  },
  // JourneyRow: same layout and text sizes as a departure row of the bus widget.
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 6 },
  rowBadges: { flexDirection: 'row', alignItems: 'center', gap: 3, minWidth: 34 },
  rowMore: { fontSize: 12, fontWeight: '700', color: c.textSecondary },
  rowMiddle: { flex: 1 },
  rowTitle: { fontSize: 15, fontWeight: '600', color: c.text },
  rowRight: { alignItems: 'flex-end' },
  rowWait: { fontSize: 15, fontWeight: '700', color: c.text, fontVariant: ['tabular-nums'] },
  rowStatus: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  pressed: { backgroundColor: c.pressed },
  more: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
  },
  moreText: { flex: 1, fontSize: 14, fontWeight: '600', color: c.primary },
  cardTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  cardTimes: { fontSize: 17, fontWeight: '700', color: c.text, fontVariant: ['tabular-nums'] },
  cardDuration: { fontSize: 15, fontWeight: '700', color: c.primary },
  chain: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 6 },
  chainItem: { flexDirection: 'row', alignItems: 'center' },
  walkChip: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  walkText: { fontSize: 12, color: c.textSecondary, fontWeight: '600' },
  cardBottom: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  muted: { fontSize: 12, color: c.textMuted, flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  badge: {
    minWidth: 34,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  badgeText: { fontSize: 13, fontWeight: '800' },
  badgeNet: { fontSize: 9, fontWeight: '800', opacity: 0.9 },
  sheet: { gap: 4, flexShrink: 1 },
  stepsScroll: { flexShrink: 1 },
  sheetHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 4 },
  sheetTitle: { fontSize: 18, fontWeight: '700', color: c.text, fontVariant: ['tabular-nums'] },
  // Never shrinks: only the steps scroll when the sheet is capped to a short window.
  sheetSub: { paddingHorizontal: 4, paddingBottom: 8, flexShrink: 0 },
  steps: { paddingHorizontal: 4, paddingBottom: 8 },
  step: { flexDirection: 'row', gap: 10, minHeight: 48 },
  stepTime: { width: 44, fontSize: 13, fontWeight: '600', color: c.textSecondary, fontVariant: ['tabular-nums'], paddingTop: 3 },
  rail: { width: 24, alignItems: 'center' },
  stepIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.bg,
  },
  railLine: { flex: 1, width: 2, backgroundColor: c.border, marginVertical: 2, borderRadius: 2 },
  stepText: { gap: 2 },
  stepBody: { flex: 1, gap: 2, paddingBottom: 14, paddingTop: 2 },
  rideHead: { flexDirection: 'row', marginBottom: 2 },
  stepTitle: { fontSize: 14, color: c.text },
  stepStrong: { fontWeight: '700' },
  link: { fontSize: 12, fontWeight: '600', color: c.primary, paddingTop: 2 },
  stopList: { fontSize: 12, lineHeight: 18, color: c.textSecondary, paddingTop: 2 },
}));
