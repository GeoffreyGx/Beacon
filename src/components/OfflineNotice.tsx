// Says the timetable shown is the offline copy (offlineCache.ts) and since when: after a failed download
// ("Hors ligne"), or while a download takes long ("Mise à jour…"; a quick one shows nothing). Tapping it tries
// again at once (spinner while it runs; the notice stays until a download succeeds). `card`: home screen;
// `inline`: an icon only (Mon EDT's status bar), shown only when offline (Mon EDT's refresh button shows updates).
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { usePersonalData, type SyncState } from '../lib/personalData';
import { makeStyles, useAppTheme } from '../lib/theme';
import { savedAtLabel } from '../lib/time';
import { t } from '../lib/i18n';

/** A download running longer than this shows "Mise à jour…" (the offline copy is shown meanwhile). */
export const UPDATING_DELAY_MS = 3000;

/** `sync`, with 'updating' only once it has lasted UPDATING_DELAY_MS. */
function useShownSync(sync: SyncState): SyncState {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (sync !== 'updating') return;
    const timer = setTimeout(() => setSlow(true), UPDATING_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [sync]);
  return sync === 'updating' && !slow ? 'fresh' : sync;
}

export function OfflineNotice({ variant }: { variant: 'card' | 'inline' }) {
  const { sync: rawSync, savedAt, reload, refreshing } = usePersonalData();
  const sync = useShownSync(rawSync);
  const styles = useStyles();
  const { colors } = useAppTheme();
  if (sync === 'fresh' || savedAt === null || (variant === 'inline' && sync !== 'offline')) return null;

  const when = savedAtLabel(savedAt);
  const offline = sync === 'offline';
  const icon = (
    <Icon name={offline ? 'wifi-off-line' : 'refresh-line'} size={variant === 'card' ? 18 : 14} color={colors.textSecondary} />
  );
  const a11y = `${offline ? t('offline.title') : t('offline.updating')}. ${t('offline.timetableSaved', { when })}`;

  if (variant === 'inline') {
    return (
      <Pressable
        onPress={reload}
        disabled={refreshing}
        accessibilityRole="button"
        accessibilityLabel={a11y}
        accessibilityHint={t('common.retry')}
        accessibilityState={{ busy: refreshing }}
        hitSlop={8}
      >
        {icon}
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={reload}
      disabled={refreshing}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityHint={t('common.retry')}
      accessibilityState={{ busy: refreshing }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      {icon}
      <View style={styles.body}>
        <Text style={styles.title}>{offline ? t('offline.title') : t('offline.updating')}</Text>
        <Text style={styles.text}>{t('offline.timetableSaved', { when })}</Text>
      </View>
      {offline &&
        (refreshing ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Text style={styles.retry}>{t('common.retry')}</Text>
        ))}
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.surfaceAlt,
  },
  pressed: { backgroundColor: c.pressed },
  body: { flex: 1, gap: 1 },
  title: { fontSize: 14, fontWeight: '700', color: c.text },
  text: { fontSize: 12, color: c.textMuted },
  retry: { fontSize: 13, fontWeight: '600', color: c.primary },
}));
