// Dev-only: shows this device's native push token (APNs: hex, FCM: the registration token) so a push can be
// sent by hand, e.g. from Apple's Push Notifications Console (icloud.developer.apple.com, "development"
// environment for dev builds). Tap to copy. Nothing is sent anywhere. Debug labels, not translated.
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Notifications from 'expo-notifications';
import { Icon } from '../components/Icon';
import { makeStyles, useAppTheme } from '../lib/theme';

type State = { kind: 'loading' } | { kind: 'token'; value: string } | { kind: 'error'; message: string };

export function PushToken() {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    Notifications.getDevicePushTokenAsync()
      .then((t) => alive && setState({ kind: 'token', value: String(t.data) }))
      .catch((e: unknown) => alive && setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
    };
  }, []);

  const copy = async () => {
    if (state.kind !== 'token') return;
    await Clipboard.setStringAsync(state.value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Pressable
      onPress={copy}
      disabled={state.kind !== 'token'}
      accessibilityRole="button"
      accessibilityLabel="Copier le jeton de notification"
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Icon name={copied ? 'check-line' : 'rss-line'} size={18} color={colors.primary} />
      <View style={styles.flex1}>
        <Text style={styles.label}>
          {Platform.OS === 'ios' ? 'Jeton APNs' : 'Jeton FCM'}
          {copied ? ' · copié' : state.kind === 'token' ? ' · toucher pour copier' : ''}
        </Text>
        {state.kind === 'loading' && <Text style={styles.hint}>Demande en cours…</Text>}
        {state.kind === 'token' && (
          <Text style={styles.token} selectable>
            {state.value}
          </Text>
        )}
        {state.kind === 'error' && <Text style={styles.hint}>Indisponible : {state.message}</Text>}
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  flex1: { flex: 1 },
  label: { fontSize: 14, fontWeight: '600', color: c.text },
  hint: { fontSize: 12, color: c.textMuted },
  token: { fontSize: 11, color: c.textSecondary, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
  pressed: { opacity: 0.6 },
}));
