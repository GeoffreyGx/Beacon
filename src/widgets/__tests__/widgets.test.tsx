import { act, renderHook } from '@testing-library/react-native';
import { __store as keychain } from 'expo-secure-store';
import { setLang } from '../../../tests/i18n';
import { flush } from '../../../tests/helpers';
import { DEFAULT_WIDGETS, WIDGETS, widgetById } from '../registry';
import { useWidgetLayout } from '../useWidgetLayout';

test('registry: unique ids, translated titles, valid defaults', async () => {
  await setLang('en');
  const ids = WIDGETS.map((w) => w.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const w of WIDGETS) {
    expect(w.title()).toBeTruthy();
    expect(w.description()).toBeTruthy();
  }
  expect(DEFAULT_WIDGETS.every((id) => widgetById(id))).toBe(true);
  expect(widgetById('nope')).toBeUndefined();
});

describe('useWidgetLayout', () => {
  const layout = async () => {
    const hook = await renderHook(() => useWidgetLayout());
    await act(() => flush());
    return hook.result;
  };

  it('starts with the default widgets', async () => {
    expect((await layout()).current.ids).toEqual(DEFAULT_WIDGETS);
  });

  it('restores the saved layout, dropping widgets that no longer exist', async () => {
    keychain.set('pref_home_widgets', JSON.stringify(['rooms', 'removed-widget', 3, 'today']));
    expect((await layout()).current.ids).toEqual(['rooms', 'today']);
  });

  it('keeps the defaults when the saved layout is corrupt', async () => {
    keychain.set('pref_home_widgets', '{oops');
    expect((await layout()).current.ids).toEqual(DEFAULT_WIDGETS);
  });

  it('adds (once), moves and removes widgets, and saves each change', async () => {
    const result = await layout();
    await act(async () => result.current.add('rooms'));
    await act(async () => result.current.add('rooms'));
    expect(result.current.ids).toEqual(['today', 'bus', 'rooms']);
    await act(async () => result.current.move('rooms', -1));
    expect(result.current.ids).toEqual(['today', 'rooms', 'bus']);
    await act(async () => result.current.move('today', -1)); // already first
    await act(async () => result.current.move('bus', 1)); // already last
    expect(result.current.ids).toEqual(['today', 'rooms', 'bus']);
    await act(async () => result.current.remove('today'));
    expect(result.current.ids).toEqual(['rooms', 'bus']);
    await act(() => flush());
    expect(JSON.parse(keychain.get('pref_home_widgets')!)).toEqual(['rooms', 'bus']);
  });
});
