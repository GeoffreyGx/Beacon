// Privacy policy (Réglages → À propos): Markdown from the Beacon server (`lib/legal.ts`), cached
// for offline use. The cached copy shows at once while a fresh one downloads.
import { ActivityIndicator, Platform, ScrollView, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton, PrimaryButton } from '../components/Buttons';
import { Markdown } from '../components/Markdown';
import { refreshPrivacyPolicy, usePrivacyPolicy } from '../lib/legal';
import { makeStyles, useAppTheme } from '../lib/theme';
import { t } from '../lib/i18n';

export default function PrivacyScreen() {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { text, loading, error } = usePrivacyPolicy();

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            loading ? (
              <ActivityIndicator color={colors.textMuted} />
            ) : (
              <IconButton icon="refresh-line" label={t('common.retry')} onPress={() => refreshPrivacyPolicy()} />
            ),
        }}
      />
      <ScrollView
        style={styles.flex}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingBottom: (Platform.OS === 'ios' ? 0 : insets.bottom) + 24 }]}
      >
        {text ? (
          <>
            {error && <Text style={styles.note}>{t('privacy.offlineCopy')}</Text>}
            <Markdown source={text} />
          </>
        ) : error ? (
          <View style={styles.center}>
            <Text style={styles.message}>{t('privacy.loadFailed')}</Text>
            <PrimaryButton icon="refresh-line" label={t('common.retry')} onPress={() => refreshPrivacyPolicy()} />
          </View>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={colors.textMuted} />
          </View>
        )}
      </ScrollView>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.bg },
  content: { padding: 20, gap: 14, width: '100%', maxWidth: 720, alignSelf: 'center' },
  center: { paddingVertical: 48, gap: 16, alignItems: 'center' },
  message: { fontSize: 15, lineHeight: 21, color: c.textSecondary, textAlign: 'center' },
  note: { fontSize: 12, color: c.textMuted },
}));
