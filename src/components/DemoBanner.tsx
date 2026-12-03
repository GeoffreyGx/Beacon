// Home screen banner while the demo mode is on (lib/demo): says the data is fictional and how to leave.
// Not dismissible: the demo must never be mistaken for a real account.
import { Banner, BannerText } from './Banner';
import { isDemoToken } from '../lib/demo';
import { useSession } from '../lib/sessionContext';
import { t } from '../lib/i18n';
import { useAppTheme } from '../lib/theme';

export function DemoBanner() {
  const { colors } = useAppTheme();
  const { token } = useSession();
  if (!isDemoToken(token)) return null;
  const tint = colors.alerts.maintenance;
  return (
    <Banner colors={tint} icon="flask-line" title={t('demo.bannerTitle')}>
      <BannerText color={tint.text}>{t('demo.bannerBody')}</BannerText>
    </Banner>
  );
}
