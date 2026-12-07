// Réglages → Notifications: how timetable changes are announced (src/lib/edtBackground.ts: off = in the app
// only, periodic = background check + local notification, instant = pushes from the Beacon server, see
// src/lib/edtPush.ts) and which timetable is watched (src/lib/edtWatch.ts: one of the favoris, or the one shown
// in Mon EDT). Instant mode asks for consent first (what the server receives) and isn't offered in demo mode
// or without a Beacon server.
import { useState } from 'react';
import { Alert, Platform, Pressable, Text } from 'react-native';
import { Icon } from './Icon';
import { OptionSheet } from './OptionSheet';
import { setEdtNotifyModeDetailed, useEdtNotifyMode, type NotifyMode } from '../lib/edtBackground';
import { usePushAvailable, type PushFailure } from '../lib/edtPush';
import { setWatchedTimetable, useWatchState } from '../lib/edtWatch';
import { isDemoToken } from '../lib/demo';
import { useSession } from '../lib/sessionContext';
import { t } from '../lib/i18n';
import { makeStyles, useAppTheme } from '../lib/theme';

const failureText = (reason: PushFailure) =>
  reason === 'denied'
    ? t('settings.edtNotifyDenied')
    : reason === 'noLink'
      ? t('settings.edtInstantError.noLink', { tab: t('tabs.timetable') })
      : t(`settings.edtInstantError.${reason}`);

/** Instant mode: what the server will receive, before anything is sent. */
const confirmInstant = () =>
  new Promise<boolean>((resolve) =>
    Alert.alert(
      t('settings.edtInstantConsentTitle'),
      t('settings.edtInstantConsent'),
      [
        { text: t('common.cancel'), style: 'cancel', onPress: () => resolve(false) },
        { text: t('settings.edtInstantAccept'), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
const modeLabel = (mode: NotifyMode) => t(`settings.edtNotifyMode.${mode}`);
const modeHint = (mode: NotifyMode) =>
  mode === 'periodic' && Platform.OS === 'ios' ? t('settings.edtNotifyHint.periodicIos') : t(`settings.edtNotifyHint.${mode}`);

/** Value of the "follow Mon EDT" option in the picker. */
const SHOWN = 'shown';

export function EdtNotifySettings() {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const { mode, restricted } = useEdtNotifyMode();
  const { pref, favoris } = useWatchState();
  const { token } = useSession();
  const [failure, setFailure] = useState<{ reason: PushFailure; detail: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pushAvailable = usePushAvailable();
  // Instant mode stays listed while it is on (so it can be seen and turned off), whatever happens.
  const modes: NotifyMode[] =
    (pushAvailable && !isDemoToken(token)) || mode === 'instant' ? ['off', 'periodic', 'instant'] : ['off', 'periodic'];
  const [sheet, setSheet] = useState<'mode' | 'watch' | null>(null);

  const watched = pref === null || pref === undefined ? null : (favoris?.find((f) => f.id === pref) ?? null);
  // Only worth a choice with several timetables (without favoris, events_perso is the only one).
  const canPick = !!favoris && favoris.length > 1;

  return (
    <>
      <Pressable
        onPress={() => setSheet('mode')}
        disabled={mode === undefined || busy}
        accessibilityRole="button"
        accessibilityLabel={`${t('settings.edtNotify')}, ${mode ? modeLabel(mode) : ''}`}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <Icon name="calendar-2-line" size={18} color={colors.primary} />
        <Text style={[styles.label, styles.flex1]}>{t('settings.edtNotify')}</Text>
        {mode && <Text style={styles.value}>{modeLabel(mode)}</Text>}
        <Icon name="arrow-right-s-line" size={20} color={colors.textMuted} />
      </Pressable>
      {mode && <Text style={styles.hint}>{modeHint(mode)}</Text>}
      {failure && (
        <Text style={styles.hint}>
          {failureText(failure.reason)}
          {/* The exact cause, for debugging (not translated). */}
          {__DEV__ && failure.detail ? `\n[${failure.detail}]` : ''}
        </Text>
      )}
      {mode === 'periodic' && restricted && <Text style={styles.hint}>{t('settings.edtNotifyRestricted')}</Text>}

      {canPick && (
        <Pressable
          onPress={() => setSheet('watch')}
          accessibilityRole="button"
          accessibilityLabel={`${t('settings.edtWatch')}, ${watched?.name ?? t('settings.edtWatchShown', { tab: t('tabs.timetable') })}`}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <Icon name="focus-3-line" size={18} color={colors.primary} />
          <Text style={[styles.label, styles.flex1]}>{t('settings.edtWatch')}</Text>
          <Text style={styles.value} numberOfLines={1}>
            {watched?.name ?? t('settings.edtWatchShown', { tab: t('tabs.timetable') })}
          </Text>
          <Icon name="arrow-right-s-line" size={20} color={colors.textMuted} />
        </Pressable>
      )}

      <OptionSheet
        visible={sheet === 'mode'}
        title={t('settings.edtNotify')}
        options={modes.map((m) => ({ value: m, label: modeLabel(m) }))}
        value={mode ?? 'off'}
        onClose={() => setSheet(null)}
        onSelect={async (value) => {
          setSheet(null);
          const next = value as NotifyMode;
          if (next === mode) return;
          if (next === 'instant' && !(await confirmInstant())) return;
          setBusy(true);
          setFailure(
            await setEdtNotifyModeDetailed(next).catch((e: unknown) => ({
              reason: 'later' as const,
              detail: e instanceof Error ? e.message : String(e),
            })),
          );
          setBusy(false);
        }}
      />
      <OptionSheet
        visible={sheet === 'watch'}
        title={t('settings.edtWatch')}
        options={[
          { value: SHOWN, label: t('settings.edtWatchShown', { tab: t('tabs.timetable') }) },
          ...(favoris ?? []).map((f) => ({ value: String(f.id), label: f.name })),
        ]}
        value={watched ? String(watched.id) : SHOWN}
        onClose={() => setSheet(null)}
        onSelect={(value) => {
          setSheet(null);
          setWatchedTimetable(value === SHOWN ? null : Number(value));
        }}
      />
    </>
  );
}

const useStyles = makeStyles((c) => ({
  flex1: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 14, fontWeight: '600', color: c.text },
  value: { fontSize: 14, color: c.textSecondary, maxWidth: 160 },
  hint: { fontSize: 12, color: c.textMuted },
  pressed: { opacity: 0.6 },
}));
