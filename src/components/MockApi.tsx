// Development builds only: "Use mock API" (onboarding, Réglages → Développement). Asks for the address
// of the mock server (tests/mock-api/, Mockoon), checks it answers, signs out and switches (lib/mockApi.ts).
// Development-only labels, not translated.
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { normalizeMockUrl, probeMockApi, setMockApi, suggestedMockUrl, useMockApi } from '../lib/mockApi';
import { useSession } from '../lib/sessionContext';
import { makeStyles, useAppTheme } from '../lib/theme';
import { OutlineButton, PrimaryButton } from './Buttons';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

/** Current state and the button to switch (`onSwitched`: after signing out and switching). Nothing in release builds. */
export function MockApiControls({ onSwitched }: { onSwitched?: () => void }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const { url } = useMockApi();
  const { signOut } = useSession();
  const [open, setOpen] = useState(false);
  if (!__DEV__) return null;

  if (url)
    return (
      <View style={styles.active}>
        <View style={styles.row}>
          <Icon name="flask-line" size={18} color={colors.alerts.maintenance.text} />
          <Text style={styles.activeText} numberOfLines={2}>
            API mock : {url}
          </Text>
        </View>
        <Pressable
          onPress={async () => {
            await signOut();
            await setMockApi(null);
            onSwitched?.();
          }}
          accessibilityRole="button"
          hitSlop={8}
        >
          <Text style={styles.link}>Revenir aux vrais services</Text>
        </Pressable>
      </View>
    );

  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" hitSlop={8} style={styles.useButton}>
        <Icon name="flask-line" size={16} color={colors.textSecondary} />
        <Text style={styles.useText}>Utiliser une API mock</Text>
      </Pressable>
      <MockApiSheet
        visible={open}
        onClose={() => setOpen(false)}
        onApply={async (next) => {
          await signOut();
          await setMockApi(next);
          setOpen(false);
          onSwitched?.();
        }}
      />
    </>
  );
}

function MockApiSheet({
  visible,
  onClose,
  onApply,
}: {
  visible: boolean;
  onClose: () => void;
  onApply: (url: string) => Promise<void>;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} avoidKeyboard>
      {/* Remount on open: starts from the suggestion each time. */}
      {visible && <MockApiForm onClose={onClose} onApply={onApply} />}
    </Sheet>
  );
}

function MockApiForm({ onClose, onApply }: { onClose: () => void; onApply: (url: string) => Promise<void> }) {
  const styles = useStyles();
  const { colors, scheme } = useAppTheme();
  const [text, setText] = useState(suggestedMockUrl);
  const [error, setError] = useState<string | null>(null);
  /** The address that failed the check: "use anyway" applies it without checking again. */
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const url = normalizeMockUrl(text);
    if (!url) {
      setError('Adresse invalide : http(s)://hôte:port, sans chemin.');
      return;
    }
    setBusy(true);
    setError(null);
    const problem = unreachable === url ? null : await probeMockApi(url);
    if (problem) {
      setBusy(false);
      setUnreachable(url);
      setError(`Serveur mock injoignable (${problem}). Lancez-le avec « npm run mock:api ».`);
      return;
    }
    await onApply(url);
  };

  return (
    <View style={styles.form}>
      <Text style={styles.title}>API mock</Text>
      <Text style={styles.hint}>
        Adresse du serveur mock (Mockoon, dossier tests/mock-api/ du dépôt). Les requêtes vers l’université et Izly y sont
        envoyées à la place des vrais services. Changer d’API vous déconnecte.
      </Text>
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={(v) => {
          setText(v);
          setError(null);
          setUnreachable(null);
        }}
        placeholder={`http://192.168.1.10:3001`}
        placeholderTextColor={colors.textFaint}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        keyboardAppearance={scheme}
        returnKeyType="go"
        onSubmitEditing={submit}
        accessibilityLabel="Adresse de l’API mock"
      />
      {error && <Text style={styles.error}>{error}</Text>}
      {busy ? (
        <ActivityIndicator color={colors.textMuted} />
      ) : (
        <>
          <PrimaryButton
            icon="flask-line"
            label={unreachable && unreachable === normalizeMockUrl(text) ? 'Utiliser quand même' : 'Utiliser'}
            onPress={submit}
          />
          <OutlineButton label="Annuler" onPress={onClose} />
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  useButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  useText: { fontSize: 14, fontWeight: '600', color: c.textSecondary },
  // The maintenance-alert tint: hard to miss that the app isn't talking to the real services.
  active: {
    gap: 6,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.alerts.maintenance.border,
    backgroundColor: c.alerts.maintenance.bg,
    alignItems: 'center',
  },
  activeText: { flexShrink: 1, fontSize: 14, fontWeight: '600', color: c.alerts.maintenance.text },
  link: { fontSize: 14, fontWeight: '600', color: c.primary },
  form: { gap: 12, padding: 4 },
  title: { fontSize: 18, fontWeight: '700', color: c.text },
  hint: { fontSize: 14, lineHeight: 19, color: c.textSecondary },
  input: {
    fontSize: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    color: c.text,
    backgroundColor: c.bg,
  },
  error: { fontSize: 14, color: c.danger },
}));
