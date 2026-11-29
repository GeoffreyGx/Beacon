// "Carte étudiant": shows the cached digital student card (an image rendered by the
// university's mobile backend). Fetching / refreshing happens in the background with
// the saved credentials (lib/studentCard.ts) while the current card stays on screen;
// the CAS login page (CardLogin) is only used when there are no usable saved credentials.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Text, useWindowDimensions, View } from 'react-native';
import { Stack } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton, PrimaryButton } from '../components/Buttons';
import { CardLogin } from '../components/CardLogin';
import { FullscreenBarcode } from '../components/FullscreenBarcode';
import {
  loadStudentCard,
  refreshStudentCard,
  refreshStudentCardWithTicket,
  studentCardState,
  useStudentCard,
} from '../lib/studentCard';
import { makeStyles, useAppTheme } from '../lib/theme';
import { intlLocale, t } from '../lib/i18n';

export default function CardScreen() {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const headerHeight = useHeaderHeight();
  const { card, refreshing, error, needsLogin } = useStudentCard();
  // Signing in through the CAS page (no usable saved credentials).
  const [casLogin, setCasLogin] = useState(false);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  // Width / height of the card image, known once it has loaded (ID-1 card until then).
  const [ratio, setRatio] = useState(85.6 / 53.98);

  useEffect(() => {
    loadStudentCard().then(() => {
      if (!studentCardState().card) refreshStudentCard();
    });
  }, []);

  const refresh = () => {
    if (needsLogin) setCasLogin(true);
    else refreshStudentCard();
  };

  const header = (
    <Stack.Screen
      options={{
        headerRight: () =>
          casLogin ? (
            <IconButton icon="close-line" label={t('card.cancel')} onPress={() => setCasLogin(false)} />
          ) : refreshing ? (
            <ActivityIndicator color={colors.textMuted} />
          ) : (
            <IconButton icon="refresh-line" label={t('card.refresh')} onPress={refresh} />
          ),
      }}
    />
  );

  if (casLogin) {
    return (
      <>
        {header}
        <CardLogin
          onTicket={(ticket) => {
            setCasLogin(false);
            refreshStudentCardWithTicket(ticket);
          }}
        />
      </>
    );
  }

  if (card === undefined || (card === null && refreshing)) {
    return (
      <View style={styles.center}>
        {header}
        <ActivityIndicator color={colors.textMuted} />
        {card === null && <Text style={styles.muted}>{t('card.fetching')}</Text>}
      </View>
    );
  }

  const maxWidth = Math.min(width - insets.left - insets.right - 32, 640);
  // Leave room for the header, the button and the caption below the card.
  const maxHeight = height - insets.top - insets.bottom - headerHeight - 160;
  const cardWidth = Math.max(0, Math.min(maxWidth, maxHeight * ratio));
  return (
    // Not scrollable: everything fits, centred in the space below the header
    // (translucent on iOS, so the content starts under it there).
    <View
      style={[
        styles.flex,
        styles.content,
        { paddingTop: (Platform.OS === 'ios' ? headerHeight : 0) + 16, paddingBottom: insets.bottom + 16 },
      ]}
    >
      {header}
      {card && (
        <Image
          source={{ uri: card.cardUri }}
          style={{ width: cardWidth, height: cardWidth / ratio }}
          resizeMode="contain"
          accessibilityLabel={t('home.card.title')}
          onLoad={(e) => {
            const { width: w, height: h } = e.nativeEvent.source;
            if (w > 0 && h > 0) setRatio(w / h);
          }}
        />
      )}
      {error && <Text style={styles.error}>{t('card.fetchError', { error })}</Text>}
      {card ? (
        <>
          <PrimaryButton icon="barcode-line" label={t('card.showBarcode')} onPress={() => setBarcodeOpen(true)} />
          <Text style={styles.muted}>
            {t('card.updated', { date: new Date(card.fetchedAt).toLocaleDateString(intlLocale()) })}
          </Text>
          <FullscreenBarcode uri={card.barcodeUri} visible={barcodeOpen} onClose={() => setBarcodeOpen(false)} />
        </>
      ) : (
        <PrimaryButton icon="login-box-line" label={t('common.signIn')} onPress={() => setCasLogin(true)} />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.bg },
  content: { alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: c.bg },
  muted: { color: c.textMuted, fontSize: 13, textAlign: 'center' },
  error: { color: c.danger, fontSize: 14, textAlign: 'center' },
}));
