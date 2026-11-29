import { fireEvent, render, screen } from '@testing-library/react-native';
import { setLang } from '../../../tests/i18n';
import type { Alert } from '../../lib/alerts';
import type { Release, UpdateStatus } from '../../lib/appUpdate';
import { t } from '../../lib/i18n';
import { AlertStack } from '../AlertStack';

// The alert and update stores are tested on their own (src/lib/__tests__): here they are replaced by
// what the hooks return, to test what the stack shows.
const mockState = { alerts: [] as Alert[], update: null as { status: UpdateStatus; release: Release } | null };
const mockDismissAlert = jest.fn();
const mockDismissUpdateBanner = jest.fn();
const mockInstallUpdate = jest.fn();
jest.mock('../../lib/alerts', () => ({
  ...jest.requireActual('../../lib/alerts'),
  useVisibleAlerts: () => mockState.alerts,
  dismissAlert: (key: string) => mockDismissAlert(key),
  refreshAlerts: jest.fn(),
}));
jest.mock('../../lib/appUpdate', () => ({
  useUpdateBanner: () => mockState.update,
  refreshUpdate: jest.fn(),
  dismissUpdateBanner: () => mockDismissUpdateBanner(),
  installUpdate: (r: Release) => mockInstallUpdate(r),
}));

const alert = (key: string, style: Alert['style'], extra: Partial<Alert> = {}): Alert => ({
  key,
  style,
  title: { fr: `Titre ${key}`, en: `Title ${key}` },
  content: `Texte ${key}`,
  startsAt: null,
  endsAt: null,
  dismissible: true,
  unverified: false,
  ...extra,
});
const release: Release = { version: '1.2.0', code: 41, url: 'https://github.com/x.apk', size: 48e6, name: 'Beacon.apk' };

beforeEach(async () => {
  await setLang('fr');
  mockState.alerts = [];
  mockState.update = null;
});

test('renders nothing without alerts', async () => {
  await render(<AlertStack />);
  expect(screen.toJSON()).toBeNull();
});

test('one alert: shown in the app language, with its close button', async () => {
  mockState.alerts = [alert('a', 'normal')];
  await render(<AlertStack />);
  expect(screen.getByText('Titre a')).toBeOnTheScreen();
  expect(screen.getByText('Texte a')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: t('alerts.dismiss') }));
  expect(mockDismissAlert).toHaveBeenCalledWith('a');
});

test('non-dismissible and unverified alerts', async () => {
  mockState.alerts = [alert('a', 'major', { dismissible: false, unverified: true })];
  await render(<AlertStack />);
  expect(screen.queryByRole('button', { name: t('alerts.dismiss') })).not.toBeOnTheScreen();
  expect(screen.getByText(t('alerts.unverified'))).toBeOnTheScreen();
});

test('several alerts: the most important on top with "+N", expanded on tap, folded back', async () => {
  mockState.alerts = [alert('m', 'maintenance'), alert('n', 'normal')];
  mockState.update = { status: { kind: 'available', release }, release };
  await render(<AlertStack />);
  // Collapsed: only the top card (maintenance comes before the update, the update before normal alerts).
  expect(screen.getByText('Titre m')).toBeOnTheScreen();
  expect(screen.getByText('+2')).toBeOnTheScreen();
  expect(screen.queryByText('Titre n')).not.toBeOnTheScreen();

  await fireEvent.press(screen.getByHintText(t('alerts.expandHint', { count: 3 })));
  const titles = screen.getAllByText(/^(Titre [mn]|Mise à jour disponible)$/).map((n) => n.props.children);
  expect(titles).toEqual(['Titre m', t('update.title'), 'Titre n']);

  await fireEvent.press(screen.getByText(t('alerts.collapse')));
  expect(screen.queryByText('Titre n')).not.toBeOnTheScreen();
});

describe('update banner', () => {
  it('offers Later / Update with the version and size', async () => {
    mockState.update = { status: { kind: 'available', release }, release };
    await render(<AlertStack />);
    expect(screen.getByText(t('update.message', { version: '1.2.0', size: 48 }))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(t('update.later')));
    expect(mockDismissUpdateBanner).toHaveBeenCalled();
    await fireEvent.press(screen.getByText(t('update.install')));
    expect(mockInstallUpdate).toHaveBeenCalledWith(release);
  });

  it('shows the download progress, then the error', async () => {
    mockState.update = { status: { kind: 'downloading', release, progress: 0.42 }, release };
    await render(<AlertStack />);
    expect(screen.getByText(t('settings.updateDownloading', { percent: 42 }))).toBeOnTheScreen();
    expect(screen.queryByText(t('update.install'))).not.toBeOnTheScreen();

    mockState.update = { status: { kind: 'error', release }, release };
    await screen.rerender(<AlertStack />);
    expect(screen.getByText(t('update.failed'))).toBeOnTheScreen();
  });
});
