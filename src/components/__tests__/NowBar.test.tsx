import { setLang } from '../../../tests/i18n';
import { t } from '../../lib/i18n';
import { formatDuration } from '../NowBar';

test('formatDuration: minutes, hours, days (rounded up, never negative)', async () => {
  await setLang('fr');
  expect(formatDuration(-5)).toBe(t('duration.min', { m: 0 }));
  expect(formatDuration(0.2)).toBe(t('duration.min', { m: 1 }));
  expect(formatDuration(59)).toBe(t('duration.min', { m: 59 }));
  expect(formatDuration(60)).toBe(t('duration.hours', { h: 1, mm: '00' }));
  expect(formatDuration(125)).toBe(t('duration.hours', { h: 2, mm: '05' }));
  expect(formatDuration(24 * 60)).toBe(t('duration.days', { d: 1 }));
  expect(formatDuration(2 * 24 * 60 + 3 * 60 + 10)).toBe(t('duration.daysHours', { d: 2, h: 3 }));
});
