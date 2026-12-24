// Home header ("now bar"): today's date and what matters right now, on a background that follows the context
// (see HeroBackground). What to show comes from src/lib/nowPlan.ts (the timetable, and where you are when the
// location context is on); this file draws it. Class, restaurant and bus views share one layout: text on the
// left, the key number on the right (ring of the time left / until the class, restaurant attendance, next
// departure). A bus shown while the restaurants are open gets their attendance as chips under it. A strip of
// today's classes closes the bar, except when a bus or the restaurant fills it. When the place changed what is
// shown, a tag next to the date says where you are. A debug override (dev builds) can fake it all.
import { useEffect, useMemo, useState } from 'react';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { lineColor, nextDepartures, type Timetable } from '../lib/bus';
import { useBusPrefs } from '../lib/busPrefs';
import { attendancePercent, campusOfRoom, RESTOS, type Attendance } from '../lib/crous';
import { planJourneys, type RideLeg } from '../lib/journey';
import { LIBRARIES, type Flow, type LibraryStatus, hoursLabel } from '../lib/libraries';
import { dayContext, planNow, resolveBus, toItems, type BusPlan, type Item } from '../lib/nowPlan';
import { usePersonalData } from '../lib/personalData';
import { usePlace, type Place, type Site } from '../lib/placeContext';
import { useSession } from '../lib/sessionContext';
import { makeStyles, useAppTheme } from '../lib/theme';
import { useDebug, withDebugLimited } from '../lib/debugOverride';
import { dateLabel, formatMinutes, parisParts } from '../lib/time';
import { useRealtime, useTimetable, useZouTimetable } from '../lib/useBus';
import { useAttendance, useLibrary, useNow } from '../lib/useLive';
import Svg, { Circle } from 'react-native-svg';
import { HeroBackground, type HeroMode } from './HeroBackground';
import { Icon } from './Icon';
import { journeyDetail } from './Journey';
import { t, type TranslationKey } from '../lib/i18n';

const TICK_MS = 15_000;

/** 35 → "35 min", 95 → "1 h 35", 1600 → "1 j 2 h" */
export function formatDuration(totalMin: number) {
  const m = Math.max(0, Math.ceil(totalMin));
  if (m < 60) return t('duration.min', { m });
  if (m < 24 * 60) return t('duration.hours', { h: Math.floor(m / 60), mm: String(m % 60).padStart(2, '0') });
  const d = Math.floor(m / (24 * 60));
  const h = Math.floor((m % (24 * 60)) / 60);
  return h ? t('duration.daysHours', { d, h }) : t('duration.days', { d });
}

const hhmm = (ms: number) => formatMinutes(parisParts(new Date(ms)).minutes);

/** Campus names, as on the campus signs (not translated). */
const SITE_NAMES: Record<Site, string> = { centre: 'Centre-ville', agroparc: 'Agroparc' };

/** Campus name of each room (via the room list), resolved lazily. undefined = still loading. */
function useRoomCampuses(token: string | null | undefined, rooms: (string | undefined)[], overrides?: Record<string, string>) {
  const [known, setKnown] = useState<Record<string, string | null>>({});
  const missing = [...new Set(rooms.filter((r): r is string => !!r && !(r in known) && !overrides?.[r]))];
  const key = missing.join('\n');
  useEffect(() => {
    if (!token || !key) return;
    let cancelled = false;
    for (const room of key.split('\n')) {
      campusOfRoom(token, room)
        .catch(() => null)
        .then((c) => !cancelled && setKnown((k) => ({ ...k, [room]: c })));
    }
    return () => {
      cancelled = true;
    };
  }, [token, key]);
  return (room: string | undefined): string | null | undefined => (room ? (overrides?.[room] ?? known[room]) : null);
}

export function NowBar({ focused, insets }: { focused: boolean; insets: EdgeInsets }) {
  const data = usePersonalData();
  const { override, placeOverride } = useDebug();
  const { token } = useSession();
  const busPrefs = useBusPrefs();
  const styles = useStyles();
  const { colors } = useAppTheme();
  const realNow = useNow(TICK_MS, focused);
  // Debug scenario: its fake clock keeps running from when it was picked.
  // (The clock ticks every TICK_MS: right after picking, realNow can still be older than setAt.)
  const now = override ? override.now + Math.max(0, realNow - override.setAt) : realNow;
  const events = override ? override.events : data.events;
  const travel = override ? override.travel : data.travel;
  const holidays = override ? override.holidays : data.holidays;
  const { day: today, minutes: nowMin } = parisParts(new Date(now));

  const items = useMemo(() => toItems(events), [events]);
  const travelItems = useMemo(() => toItems(travel), [travel]);
  const day = dayContext(now, items, travelItems, holidays);
  const campusOf = useRoomCampuses(token, day.rooms, override?.campuses);
  // Where you are (location context, opt-in); the debug panel can fake it.
  const realPlace = usePlace(focused && !placeOverride, busPrefs.homeStop);
  const place = placeOverride ? placeOverride.place : realPlace;
  const plan = planNow(day, campusOf, busPrefs, place);
  const { view } = plan;

  const loading = data.loading && !events;
  const mode: HeroMode = loading ? 'loading' : plan.mode;

  const showBus = !loading && !!plan.bus;
  const rt = useRealtime(focused && showBus);
  const { timetable, error: busError } = useTimetable(focused && showBus, rt);
  // From your position: the nearest stop with a line there (undefined while the timetable loads).
  const bus = plan.bus && resolveBus(plan.bus, timetable, busPrefs.homeStop);

  const lunch = !loading && view.kind === 'lunch';
  const { attendance, error: crousError } = useAttendance(lunch ? plan.restoId : null, lunch && focused);

  const compactNext = plan.compactNext && <NextLine next={plan.compactNext} now={now} compact />;
  const library = plan.libraryId && <LibraryLine id={plan.libraryId} active={focused} />;
  const busBlock = plan.bus && (
    <>
      {bus ? (
        <>
          <BusCard plan={bus} timetable={timetable} error={busError} rt={rt} now={now} />
          {bus.walkM != null && (
            <Text style={styles.detail} numberOfLines={1}>
              {t('now.busFrom', { stop: bus.from, distance: bus.walkM })}
            </Text>
          )}
        </>
      ) : bus === undefined && !busError ? (
        <ActivityIndicator color={colors.onAccent} style={styles.spinner} />
      ) : (
        <Text style={styles.detail}>{busError ? t('bus.unavailable', { error: busError }) : t('now.noStopNearby')}</Text>
      )}
      {plan.restoChips.length > 0 && (
        <View style={styles.restos}>
          <Icon name="restaurant-line" size={14} color={colors.onAccent} />
          {plan.restoChips.map((id) => (
            <LiveRestoChip key={id} id={id} active={focused} />
          ))}
        </View>
      )}
    </>
  );

  let content;
  if (loading) {
    content = <ActivityIndicator color={colors.onAccent} style={styles.spinner} />;
  } else if (view.kind === 'class') {
    const current = view.item;
    const progress = Math.min(1, Math.max(0, (now - current.start) / (current.end - current.start)));
    content = (
      <View
        accessibilityLabel={t('now.inProgressA11y', {
          subject: current.subject,
          left: formatDuration((current.end - now) / 60000),
        })}
      >
        <View style={styles.classRow}>
          <View style={styles.classText}>
            <Text style={styles.kicker}>
              {t('now.inProgress')}
              {current.type ? ` · ${current.type.toUpperCase()}` : ''}
            </Text>
            <Text style={styles.subject} numberOfLines={2}>
              {current.subject}
            </Text>
            <ClassMeta item={current} />
          </View>
          <Ring progress={progress} label={formatDuration((current.end - now) / 60000)} />
        </View>
      </View>
    );
  } else if (view.kind === 'soon') {
    const soon = view.item;
    const wait = formatDuration((soon.start - now) / 60000);
    content = (
      <>
        <View
          accessibilityLabel={`${t('now.soonA11y', { wait, subject: soon.subject })}${soon.room ? t('now.soonRoomA11y', { room: soon.room }) : ''}`}
        >
          <View style={styles.classRow}>
            <View style={styles.classText}>
              <Text style={styles.kicker}>
                {t('now.next')}
                {soon.type ? ` · ${soon.type.toUpperCase()}` : ''}
              </Text>
              <Text style={styles.subject} numberOfLines={2}>
                {soon.subject}
              </Text>
              <ClassMeta item={soon} />
            </View>
            {/* Fills up as the class gets closer. */}
            <Ring progress={1 - (soon.start - now) / view.window} label={wait} />
          </View>
        </View>
        {library}
      </>
    );
  } else if (view.kind === 'toClass') {
    const item = view.item;
    content = (
      <>
        <Text style={styles.kicker}>
          {view.started ? t('now.inProgress') : t('now.next')}
          {item.type ? ` · ${item.type.toUpperCase()}` : ''}
        </Text>
        <Text style={styles.subject} numberOfLines={2}>
          {item.subject}
        </Text>
        <ClassMeta item={item} />
        <Text style={styles.detail}>
          {view.started
            ? t('now.startedAgo', { wait: formatDuration((now - item.start) / 60000) })
            : t('now.startsIn', { wait: formatDuration((item.start - now) / 60000) })}
        </Text>
        <View style={styles.section}>{busBlock}</View>
      </>
    );
  } else if (view.kind === 'free') {
    content = (
      <>
        <View style={styles.row}>
          <Icon name="sun-line" size={22} color={colors.onAccent} />
          <Text style={styles.greeting}>{t('now.goodDay')}</Text>
        </View>
        <Text style={styles.detail}>
          {view.reason === 'holiday' ? t('now.holiday') : view.reason === 'weekend' ? t('now.weekend') : t('now.noClassToday')}
        </Text>
        {library}
      </>
    );
  } else if (view.kind === 'night') {
    const late = nowMin >= 18 * 60 || nowMin < 5 * 60;
    content = (
      <>
        <View style={styles.row}>
          <Icon name={late ? 'moon-line' : 'check-line'} size={22} color={colors.onAccent} />
          <Text style={styles.greeting}>{late ? t('now.goodNight') : t('now.dayOver')}</Text>
        </View>
        <Text style={styles.detail}>{t('now.noMoreClasses')}</Text>
        {busBlock ? <View style={styles.section}>{busBlock}</View> : compactNext}
        {plan.needsHomeStop && <HomeStopHint />}
      </>
    );
  } else if (view.kind === 'bus') {
    content = busBlock;
  } else if (view.kind === 'lunch' && !plan.restoId && plan.restoChips.length > 0) {
    // Not on your class's campus: both restaurants, to pick one.
    content = (
      <>
        <View style={styles.row}>
          <Icon name="restaurant-line" size={14} color={colors.onAccent} />
          <Text style={styles.kicker}>{t('now.resto')}</Text>
        </View>
        <View style={styles.restoRows}>
          {plan.restoChips.map((id) => (
            <LiveRestoRow key={id} id={id} active={focused} />
          ))}
        </View>
        {compactNext}
      </>
    );
  } else if (view.kind === 'lunch') {
    const percent = attendance && attendancePercent(attendance);
    content = (
      <>
        <View style={styles.classRow}>
          <View style={styles.classText}>
            <View style={styles.row}>
              <Icon name="restaurant-line" size={14} color={colors.onAccent} />
              <Text style={styles.kicker}>{t('now.resto')}</Text>
            </View>
            {attendance ? (
              <>
                <Text style={styles.subject} numberOfLines={2}>
                  {attendance.name}
                </Text>
                <View style={styles.row}>
                  <Text style={styles.hours}>
                    {attendance.count}
                    {attendance.capacity ? ` / ${attendance.capacity}` : ''} {t('now.meals')}
                  </Text>
                  {attendance.full && (
                    <View style={styles.pill}>
                      <Text style={styles.pillText}>{t('resto.full')}</Text>
                    </View>
                  )}
                </View>
                {!attendance.upToDate && <Text style={styles.detail}>{t('now.stale')}</Text>}
              </>
            ) : crousError ? (
              <Text style={styles.detail}>{t('now.attendanceUnavailable', { error: crousError })}</Text>
            ) : (
              <ActivityIndicator color={colors.onAccent} style={styles.spinner} />
            )}
          </View>
          {percent != null ? (
            <Ring progress={percent / 100} label={`${percent} %`} />
          ) : (
            attendance && <Text style={styles.big}>{attendance.count}</Text>
          )}
        </View>
        {compactNext}
      </>
    );
  } else if (view.kind === 'next') {
    content = (
      <>
        <NextLine next={view.item} now={now} compact={false} />
        {plan.needsHomeStop && <HomeStopHint />}
      </>
    );
  } else {
    content = <Text style={styles.title}>{t('now.noUpcoming')}</Text>;
  }

  return (
    <View style={[styles.hero, { paddingTop: insets.top + 10, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]}>
      <HeroBackground mode={mode} classType={plan.classType} />
      <View style={styles.inner}>
        <View style={styles.dateRow}>
          <Text style={styles.date}>{dateLabel(today)}</Text>
          {!loading && plan.located && place && <PlaceTag place={place} />}
          {override && <Text style={styles.debugTag}>DEBUG · {override.label}</Text>}
        </View>
        <View style={styles.content}>{content}</View>
        {!loading && plan.showStrip && <DayStrip items={plan.todays} now={now} />}
      </View>
    </View>
  );
}

/** Where you are, when it changed what the bar shows: "◎ Campus Agroparc" / "◎ Hors campus". */
function PlaceTag({ place }: { place: Place }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const label = place.site ? t('now.placeCampus', { name: SITE_NAMES[place.site] }) : t('now.placeOffCampus');
  return (
    <View style={styles.placeTag} accessible accessibilityLabel={t('now.placeA11y', { place: label })}>
      <Icon name="focus-3-line" size={12} color={colors.onAccent} />
      <Text style={styles.placeText}>{label}</Text>
    </View>
  );
}

const FLOW_LABEL: Record<Flow, TranslationKey> = {
  FLUID: 'library.flowFluid',
  MODERATE: 'library.flowModerate',
  DENSE: 'library.flowDense',
};

/** The campus library in one line: "📖 BU Agroparc · 45 % · Ferme à 19:00". */
function LibraryLine({ id, active }: { id: string; active: boolean }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const { status, error } = useLibrary(id, active);
  const library = LIBRARIES.find((l) => l.id === id);
  if (!library || (!status && error)) return null;
  const parts = [t('now.library', { name: library.label })];
  if (status) parts.push(libraryState(status), hoursLabel(status));
  return (
    <View style={[styles.row, styles.libraryLine]}>
      <Icon name="book-open-line" size={14} color={colors.onAccent} />
      <Text style={[styles.detail, styles.flex1]} numberOfLines={1}>
        {[...new Set(parts)].join(' · ')}
      </Text>
      {!status && <ActivityIndicator color={colors.onAccent} />}
    </View>
  );
}

function libraryState(status: LibraryStatus) {
  if (!status.open) return t('library.closed');
  if (status.occupancy !== null) return t('library.percent', { percent: status.occupancy });
  return status.flow ? t(FLOW_LABEL[status.flow]) : t('library.open');
}

/** A restaurant's chip under the bus, with its own attendance poll. */
function LiveRestoChip({ id, active }: { id: string; active: boolean }) {
  const { attendance, error } = useAttendance(id, active);
  const label = RESTOS.find((r) => r.id === id)?.label ?? id;
  return <RestoChip label={label} attendance={attendance} failed={!!error} />;
}

/** A restaurant and its attendance on one line: "Agroparc   312 / 900 meals". */
function LiveRestoRow({ id, active }: { id: string; active: boolean }) {
  const styles = useStyles();
  const { attendance, error } = useAttendance(id, active);
  const label = RESTOS.find((r) => r.id === id)?.label ?? id;
  return (
    <View style={styles.row}>
      <Text style={[styles.title, styles.flex1]} numberOfLines={1}>
        {label}
      </Text>
      {attendance?.full && (
        <View style={styles.pill}>
          <Text style={styles.pillText}>{t('resto.full')}</Text>
        </View>
      )}
      <Text style={styles.hours}>
        {attendance
          ? `${attendance.count}${attendance.capacity ? ` / ${attendance.capacity}` : ''} ${t('now.meals')}`
          : error
            ? '–'
            : '…'}
      </Text>
    </View>
  );
}

/** Pin + room, then the class hours: "📍 S2.05 · 14:00 – 15:30". */
function ClassMeta({ item }: { item: Item }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  return (
    <View style={styles.row}>
      {item.room && (
        <>
          <Icon name="map-pin-2-line" size={16} color={colors.onAccent} />
          <Text style={styles.room} numberOfLines={1}>
            {item.room}
          </Text>
        </>
      )}
      <Text style={styles.hours}>
        {hhmm(item.start)} – {hhmm(item.end)}
      </Text>
    </View>
  );
}

const RING = 76;
const RING_STROKE = 6;

/** Circular gauge with a duration in the middle (time left in class / before it starts). */
function Ring({ progress, label }: { progress: number; label: string }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const r = (RING - RING_STROKE) / 2;
  const circumference = 2 * Math.PI * r;
  const p = Math.min(1, Math.max(0, progress));
  return (
    <View style={styles.ring} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={RING} height={RING}>
        <Circle cx={RING / 2} cy={RING / 2} r={r} stroke="rgba(255,255,255,0.25)" strokeWidth={RING_STROKE} fill="none" />
        <Circle
          cx={RING / 2}
          cy={RING / 2}
          r={r}
          stroke={colors.onAccent}
          strokeWidth={RING_STROKE}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference * p} ${circumference}`}
          transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
        />
      </Svg>
      <View style={styles.ringCenter}>
        <Text style={styles.ringLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {label}
        </Text>
      </View>
    </View>
  );
}

/**
 * Today at a glance: one segment per class between the first start and the last end,
 * past classes faded, the current one solid, and a tick at the current time.
 */
function DayStrip({ items, now }: { items: Item[]; now: number }) {
  const styles = useStyles();
  const start = items[0].start;
  const end = Math.max(...items.map((i) => i.end));
  const span = Math.max(1, end - start);
  const pct = (ms: number) => ((ms - start) / span) * 100;
  const nowPct = pct(now);
  return (
    <View style={styles.strip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.stripTrack}>
        {items.map((i, index) => (
          <View
            key={`${i.start}-${index}`}
            style={[
              styles.stripSeg,
              {
                left: `${pct(i.start)}%`,
                width: `${pct(i.end) - pct(i.start)}%`,
                opacity: i.end <= now ? 0.35 : i.start <= now ? 1 : 0.6,
              },
            ]}
          />
        ))}
        {nowPct >= 0 && nowPct <= 100 && <View style={[styles.stripNow, { left: `${nowPct}%` }]} />}
      </View>
      <View style={styles.stripLabels}>
        <Text style={styles.stripLabel}>{hhmm(start)}</Text>
        <Text style={styles.stripLabel}>{hhmm(end)}</Text>
      </View>
    </View>
  );
}

function HomeStopHint() {
  const styles = useStyles();
  return <Text style={[styles.detail, styles.hint]}>{t('now.homeStopHint')}</Text>;
}

/** "Agroparc 142" (+ "complet") in the compact restaurants line. */
function RestoChip({ label, attendance, failed }: { label: string; attendance: Attendance | null; failed: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.chip}>
      <Text style={styles.chipLabel}>{label}</Text>
      <Text style={styles.chipValue}>{attendance ? attendance.count : failed ? '–' : '…'}</Text>
      {attendance?.full && (
        <View style={styles.pill}>
          <Text style={styles.pillText}>{t('resto.full')}</Text>
        </View>
      )}
    </View>
  );
}

const BUS_TITLES = {
  travel: 'now.busTravel',
  toCampus: 'now.busToCampus',
  home: 'now.busHome',
} as const satisfies Record<BusPlan['kind'], TranslationKey>;

export function BusCard({
  plan,
  timetable,
  error,
  rt,
  now,
}: {
  plan: BusPlan;
  timetable: Timetable | null;
  error: string | null;
  rt: Parameters<typeof nextDepartures>[1];
  now: number;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const { limitedBuses } = useDebug();
  const deps = useMemo(
    // A few extra in case some are cancelled; cancelled buses aren't shown.
    () =>
      timetable
        ? withDebugLimited(
            nextDepartures(timetable, rt, plan.from, plan.to, now, 6)
              .filter((x) => !x.canceled)
              .slice(0, 3),
            limitedBuses,
          )
        : null,
    [timetable, rt, plan.from, plan.to, now, limitedBuses],
  );

  const [d, ...later] = deps ?? [];
  // No direct bus: the next journey with a change (planned once a minute). A stop missing from the timetable is a
  // ZOU! coach stop whose timetable isn't on the device yet: get it.
  const zou = useZouTimetable(!!timetable && !timetable.stopCoords[plan.from], true);
  const minute = Math.floor(now / 60_000) * 60_000;
  const direct = !deps || !!d;
  const journey = useMemo(
    () =>
      timetable && !direct
        ? planJourneys(timetable, rt, { kind: 'stop', name: plan.from }, { kind: 'stop', name: plan.to }, minute, 1).find(
            (j) => j.rides > 0,
          )
        : undefined,
    [timetable, rt, direct, plan.from, plan.to, minute],
  );
  const ride = journey?.legs.find((l): l is RideLeg => l.kind === 'ride');
  const line = d ?? ride;
  const badgeColor = line ? (lineColor(timetable!, line)?.bg ?? colors.accent) : colors.accent;

  // Two lines: route + next departure, then the arrival note (or the trip kind) + later departures.
  let note: string = t(BUS_TITLES[plan.kind]);
  if (!deps && error) note = t('bus.unavailable', { error });
  else if (zou.loading) note = t('itinerary.zouLoading');
  else if (zou.error) note = t('bus.unavailable', { error: zou.error });
  // The planner looks less far ahead than 24 h: don't say more than what is known.
  else if (deps && !d && !journey) note = t('now.noBus');
  else if (plan.arriveBy && plan.context && (d ?? journey)) note = arrivalNote((d ?? journey)!, plan.arriveBy, plan.context);
  else if (journey) note = journeyDetail(journey);

  // Tap: the journeys between the two stops, step by step (transfers, ZOU! coaches…).
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/itinerary', params: { from: plan.from, to: plan.to } })}
      accessibilityRole="button"
      accessibilityHint={t('now.busItineraryA11y')}
      style={({ pressed }) => [styles.bus, pressed && { opacity: 0.75 }]}
    >
      <View style={styles.row}>
        <Icon name="bus-line" size={16} color={colors.onAccent} />
        <Text style={styles.route} numberOfLines={1} accessibilityLabel={`${plan.from} → ${plan.to}`}>
          → {plan.to}
        </Text>
        {d ? (
          <View style={styles.busNext}>
            {/* Stretched together: the limited-stop tag is exactly as tall as the line badge. */}
            <View style={styles.badges}>
              <View style={[styles.lineBadge, { backgroundColor: colors.onAccent }]}>
                <Text style={[styles.lineText, { color: badgeColor }]}>{d.line}</Text>
              </View>
              {d.limited && <LimitedTag />}
            </View>
            <Text style={styles.busEta}>{eta(d, now)}</Text>
            <LiveIcon live={d.realtime} size={14} />
          </View>
        ) : ride ? (
          <View style={styles.busNext}>
            <View style={styles.badges}>
              <View style={[styles.lineBadge, { backgroundColor: colors.onAccent }]}>
                <Text style={[styles.lineText, { color: badgeColor }]}>{ride.line}</Text>
              </View>
              {journey!.rides > 1 && <Text style={styles.laterText}>+{journey!.rides - 1}</Text>}
            </View>
            <Text style={styles.busEta}>{eta({ expected: ride.departure }, now)}</Text>
            <LiveIcon live={ride.realtime} size={14} />
          </View>
        ) : (
          ((!deps && !error) || zou.loading) && <ActivityIndicator color={colors.onAccent} style={styles.busNext} />
        )}
      </View>
      <View style={styles.row}>
        <Text style={[styles.detail, styles.busNote]} numberOfLines={1}>
          {note}
        </Text>
        {later.length > 0 && (
          <Text style={styles.laterText} numberOfLines={1}>
            {t('now.then', { times: later.map((x) => eta(x, now)).join(' · ') })}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

/** Wait before a departure: "6 min" (or the time when ≥ 1 h, "Now" when due). */
function eta(d: { expected: number }, now: number) {
  const mins = Math.round((d.expected - now) / 60_000);
  if (mins <= 0) return t('bus.now');
  if (mins >= 60) return hhmm(d.expected);
  return t('duration.min', { m: mins });
}

/** Limited-stop trip (C3 DIRECT): a bolt next to the line badge, spelled out for screen readers. */
function LimitedTag() {
  const styles = useStyles();
  const { colors } = useAppTheme();
  return (
    <View style={styles.limited} accessible accessibilityLabel={t('bus.limited')}>
      <Icon name="flashlight-fill" size={14} color={colors.onAccent} />
    </View>
  );
}

/** Realtime indicator: green when the time comes from the live feed, grey when scheduled only. */
function LiveIcon({ live, size }: { live: boolean; size: number }) {
  return (
    <View accessibilityLabel={live ? t('now.live') : t('now.scheduled')}>
      <Icon name="rss-line" size={size} color={live ? '#4ade80' : '#9ca3af'} />
    </View>
  );
}

/** "Arrives 12 min before Algorithmique" / "Arrives 5 min after Algorithmique starts". */
function arrivalNote(d: { arrival: number }, classStart: number, subject: string) {
  const margin = Math.round((classStart - d.arrival) / 60_000);
  return margin >= 0 ? t('now.arriveBefore', { min: margin, subject }) : t('now.arriveAfter', { min: -margin, subject });
}

function NextLine({ next, now, compact }: { next: Item; now: number; compact: boolean }) {
  const styles = useStyles();
  const wait = formatDuration((next.start - now) / 60000);
  const what = [next.subject, next.room].filter(Boolean).join(' · ');
  if (compact) {
    return (
      <Text style={[styles.detail, styles.compactNext]} numberOfLines={1}>
        {t('now.nextIn', { wait, what })}
      </Text>
    );
  }
  return (
    <>
      <Text style={styles.kicker}>{t('now.next')}</Text>
      <Text style={styles.big}>{t('now.in', { wait })}</Text>
      <Text style={styles.title} numberOfLines={1}>
        {what}
      </Text>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  hero: { paddingBottom: 16, overflow: 'visible' },
  inner: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: 8 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  date: { fontSize: 15, fontWeight: '700', color: c.onAccent, opacity: 0.85, flexShrink: 1 },
  debugTag: {
    marginLeft: 'auto',
    fontSize: 10,
    fontWeight: '800',
    color: c.onAccent,
    backgroundColor: 'rgba(0,0,0,0.35)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
  },
  placeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  placeText: { fontSize: 11, fontWeight: '700', color: c.onAccent, opacity: 0.9 },
  libraryLine: { marginTop: 6, gap: 6 },
  flex1: { flex: 1 },
  content: { gap: 3 },
  section: { gap: 3, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kicker: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: c.onAccent, opacity: 0.8, flexShrink: 1 },
  title: { fontSize: 16, fontWeight: '700', color: c.onAccent },
  room: { fontSize: 16, fontWeight: '800', color: c.onAccent, flexShrink: 1 },
  hours: { fontSize: 13, color: c.onAccent, opacity: 0.8, fontVariant: ['tabular-nums'] },
  subject: { fontSize: 22, fontWeight: '800', color: c.onAccent },
  classRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  classText: { flex: 1, gap: 4 },
  ring: { width: RING, height: RING },
  ringCenter: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: RING_STROKE + 4,
  },
  ringLabel: { fontSize: 16, fontWeight: '800', color: c.onAccent, fontVariant: ['tabular-nums'], textAlign: 'center' },
  strip: { marginTop: 10, gap: 4 },
  stripTrack: { height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.15)' },
  stripSeg: { position: 'absolute', top: 0, bottom: 0, borderRadius: 4, backgroundColor: c.onAccent },
  stripNow: {
    position: 'absolute',
    top: -4,
    height: 16,
    width: 3,
    marginLeft: -1.5,
    borderRadius: 2,
    backgroundColor: c.onAccent,
  },
  stripLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  stripLabel: { fontSize: 11, fontWeight: '600', color: c.onAccent, opacity: 0.7, fontVariant: ['tabular-nums'] },
  greeting: { fontSize: 20, fontWeight: '800', color: c.onAccent },
  big: { fontSize: 24, fontWeight: '800', color: c.onAccent, fontVariant: ['tabular-nums'] },
  detail: { fontSize: 13, color: c.onAccent, opacity: 0.9 },
  compactNext: { marginTop: 6 },
  hint: { marginTop: 6, fontSize: 12 },
  pill: { backgroundColor: c.live, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  spinner: { alignSelf: 'flex-start', marginVertical: 6 },
  restos: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  restoRows: { gap: 6, marginTop: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  chipLabel: { fontSize: 13, color: c.onAccent, opacity: 0.9 },
  chipValue: { fontSize: 14, fontWeight: '800', color: c.onAccent, fontVariant: ['tabular-nums'] },
  laterText: { fontSize: 13, fontWeight: '600', color: c.onAccent, opacity: 0.85, fontVariant: ['tabular-nums'] },
  bus: { gap: 4 },
  route: { fontSize: 17, fontWeight: '800', color: c.onAccent, flex: 1 },
  busNext: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },
  busEta: { fontSize: 20, fontWeight: '800', color: c.onAccent, fontVariant: ['tabular-nums'] },
  busNote: { flex: 1 },
  lineBadge: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  badges: { flexDirection: 'row', alignItems: 'stretch', gap: 4 },
  limited: { borderWidth: 1.5, borderColor: c.onAccent, borderRadius: 6, paddingHorizontal: 4, justifyContent: 'center' },
  lineText: { fontSize: 15, fontWeight: '800' },
}));
