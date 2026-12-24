import { fireEvent, render, screen } from '@testing-library/react-native';
import { setLang } from '../../../tests/i18n';
import type { Timetable } from '../../lib/bus';
import type { RoomEvent } from '../../lib/edt';
import { t } from '../../lib/i18n';
import { DateBar } from '../DateBar';
import { EventSheet } from '../EventSheet';
import { OptionSheet } from '../OptionSheet';
import { StopPicker } from '../StopPicker';

beforeEach(() => setLang('fr'));

const timetable = {
  stopNames: { a: 'Université', b: 'Gare Centre', c: 'Grand Avignon', d: 'St Lazare' },
  trips: [
    {
      id: '1',
      line: 'C3',
      service: 's',
      limited: false,
      headsign: '',
      stops: [
        ['a', 0],
        ['c', 60],
        ['d', 120],
      ],
    },
    {
      id: '2',
      line: 'T1',
      service: 's',
      limited: false,
      headsign: '',
      stops: [
        ['b', 0],
        ['d', 60],
      ],
    },
  ],
} as unknown as Timetable;

describe('StopPicker', () => {
  const pick = (props: Partial<Parameters<typeof StopPicker>[0]> = {}) =>
    render(
      <StopPicker visible title="Arrêt" value={null} timetable={timetable} onSelect={jest.fn()} onClose={jest.fn()} {...props} />,
    );
  const names = () =>
    screen
      .getAllByRole('button')
      .map((b) => b.props.accessibilityLabel ?? '')
      .filter(Boolean);
  const labels = () =>
    screen.queryAllByText(/^(Université|Gare Centre|Grand Avignon|St Lazare|Aucun|Aucune)$/).map((n) => n.props.children);

  it('lists every stop, alphabetically, with the pinned ones first', async () => {
    await pick({
      pinned: [
        { name: 'St Lazare', icon: 'home-5-line', a11y: 'Domicile : St Lazare' },
        { name: 'Ailleurs', icon: 'map-pin-2-line', a11y: 'x' },
      ],
    });
    expect(labels()).toEqual(['St Lazare', 'Gare Centre', 'Grand Avignon', 'Université']);
    expect(names()).toContain('Domicile : St Lazare');
  });

  it('searches ignoring case, accents and spaces', async () => {
    await pick();
    await fireEvent.changeText(screen.getByPlaceholderText(t('bus.searchStop')), 'UNIVERSITE');
    expect(labels()).toEqual(['Université']);
    await fireEvent.changeText(screen.getByPlaceholderText(t('bus.searchStop')), 'grandavi');
    expect(labels()).toEqual(['Grand Avignon']);
    await fireEvent.changeText(screen.getByPlaceholderText(t('bus.searchStop')), 'zzz');
    expect(screen.getByText(t('bus.noStop'))).toBeOnTheScreen();
  });

  it('says that the ZOU! stops are still coming, or missing', async () => {
    await pick({ zouLoading: true });
    expect(screen.getByText(t('itinerary.zouLoading'))).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByPlaceholderText(t('bus.searchStop')), 'Carpentras');
    expect(screen.queryByText(t('bus.noStop'))).toBeNull();
    await pick({ zouError: 'HTTP 503' });
    expect(screen.getByText(t('itinerary.zouUnavailable', { error: 'HTTP 503' }))).toBeOnTheScreen();
  });

  it('offers "none" when allowed, and reports the choice', async () => {
    const onSelect = jest.fn();
    await pick({ allowNone: true, onSelect, value: 'Gare Centre' });
    await fireEvent.press(screen.getByText(t('common.none')));
    await fireEvent.press(screen.getByText('Grand Avignon'));
    expect(onSelect.mock.calls).toEqual([[null], ['Grand Avignon']]);
  });

  it('shows the loading error instead of the list', async () => {
    await pick({ timetable: null, error: 'HTTP 503' });
    expect(screen.getByText(t('bus.unavailable', { error: 'HTTP 503' }))).toBeOnTheScreen();
  });
});

test('OptionSheet marks the selected option and reports the new one', async () => {
  const onSelect = jest.fn();
  await render(
    <OptionSheet
      visible
      title="Langue"
      options={[
        { value: 'fr', label: 'Français' },
        { value: 'la', label: 'Latina', detail: 'Latin' },
      ]}
      value="fr"
      onSelect={onSelect}
      onClose={jest.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: 'Français' })).toBeSelected();
  expect(screen.getByText('Latin')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Latina'));
  expect(onSelect).toHaveBeenCalledWith('la');
});

test('EventSheet shows the class details in Paris time', async () => {
  const event: RoomEvent = {
    start: '2026-11-30T07:00:00Z',
    end: '2026-11-30T09:00:00Z',
    title: 'Matière : Algorithmique\nEnseignant : Ada Lovelace\nSalle : S2 CERI\nType : CM\nRemarque : Apporter un PC',
    type: 'CM',
    code: null,
    memo: 'Contrôle surprise',
    favori: '',
  };
  await render(<EventSheet event={event} onClose={jest.fn()} />);
  expect(screen.getByText('Algorithmique')).toBeOnTheScreen();
  expect(screen.getByText(/Lundi 30 novembre 2026 · 08:00–\s*10:00/)).toBeOnTheScreen();
  expect(screen.getByText('Ada Lovelace')).toBeOnTheScreen();
  expect(screen.getByText('S2 CERI')).toBeOnTheScreen();
  expect(screen.getByText(/Apporter un PC/)).toBeOnTheScreen();
  expect(screen.getByText('Contrôle surprise')).toBeOnTheScreen();
  expect(screen.queryByText('Type')).not.toBeOnTheScreen();
});

describe('DateBar', () => {
  const bar = (props: Partial<Parameters<typeof DateBar>[0]> = {}) => {
    const handlers = { onDayChange: jest.fn(), onLive: jest.fn(), onRefresh: jest.fn() };
    return render(
      <DateBar day="2026-11-30" dateLabel="Lun. 30 nov." dateA11yLabel="lundi 30 novembre" live {...handlers} {...props} />,
    ).then(() => handlers);
  };

  it('moves by a day, or a week in the week view', async () => {
    const day = await bar();
    await fireEvent.press(screen.getByRole('button', { name: t('date.prevDay') }));
    await fireEvent.press(screen.getByRole('button', { name: t('date.nextDay') }));
    expect(day.onDayChange.mock.calls).toEqual([['2026-11-29'], ['2026-12-01']]);
  });

  it('week view', async () => {
    const week = await bar({ step: 7 });
    await fireEvent.press(screen.getByRole('button', { name: t('date.nextWeek') }));
    expect(week.onDayChange).toHaveBeenCalledWith('2026-12-07');
  });

  it('LIVE is inert while live, brings back to now otherwise; refresh', async () => {
    const live = await bar();
    expect(screen.getByRole('button', { name: t('date.live') })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: t('common.reload') }));
    expect(live.onRefresh).toHaveBeenCalled();
    const moved = await bar({ live: false });
    await fireEvent.press(screen.getByRole('button', { name: t('date.backToNow') }));
    expect(moved.onLive).toHaveBeenCalled();
  });
});
