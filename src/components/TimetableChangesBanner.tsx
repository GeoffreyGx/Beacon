// Home alert "Your timetable has changed": shown while the change history (src/lib/edtHistory.ts) has unread
// entries. It only says that something changed; "See the changes" opens the history screen (/changes), which
// marks them read. Dismissing it marks them read too. Part of the home alert stack (`AlertStack`), in the info
// colours.
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Banner, BannerText } from './Banner';
import { markChangesViewed, useChangeHistory } from '../lib/edtHistory';
import { t } from '../lib/i18n';
import { makeStyles, useAppTheme } from '../lib/theme';

export function TimetableChangesBanner({ badge }: { badge?: string }) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const { unread } = useChangeHistory();
  if (!unread) return null;
  const tint = { bg: colors.infoBg, border: colors.infoBorder, text: colors.infoText };
  // Folded under other alerts (badge shown): a tap expands the stack, so no buttons of our own.
  const interactive = badge === undefined;

  return (
    <Banner
      colors={tint}
      icon="calendar-2-line"
      title={t('edtChanges.title')}
      badge={badge}
      onDismiss={() => markChangesViewed()}
    >
      <BannerText color={tint.text}>{t('edtChanges.body')}</BannerText>
      {interactive && (
        <View style={styles.actions}>
          <Pressable
            onPress={() => router.push('/changes')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonText}>{t('edtChanges.open')}</Text>
          </Pressable>
        </View>
      )}
    </Banner>
  );
}

const useStyles = makeStyles((c) => ({
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
  button: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, backgroundColor: c.infoButton },
  buttonText: { fontSize: 14, fontWeight: '700', color: c.onInfoButton },
  pressed: { opacity: 0.7 },
}));
