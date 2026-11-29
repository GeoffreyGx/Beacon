import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Appearance, Text } from 'react-native';
import { __store as keychain } from 'expo-secure-store';
import { setLang } from '../../../tests/i18n';
import { flush } from '../../../tests/helpers';
import { t } from '../../lib/i18n';
import { AppThemeProvider, useAppTheme } from '../../lib/theme';
import { OutlineButton, PrimaryButton, Segmented, ThemePicker } from '../Buttons';

function Scheme() {
  return <Text testID="scheme">{useAppTheme().scheme}</Text>;
}

beforeEach(() => setLang('fr'));

test('PrimaryButton / OutlineButton call onPress, not when disabled', async () => {
  const onPress = jest.fn();
  await render(
    <>
      <PrimaryButton label="Payer" onPress={onPress} />
      <PrimaryButton label="Indisponible" onPress={onPress} disabled />
      <OutlineButton label="Se déconnecter" onPress={onPress} danger />
    </>,
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Payer' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Indisponible' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Se déconnecter' }));
  expect(onPress).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'Indisponible' })).toBeDisabled();
});

test('Segmented is a radio group', async () => {
  const onChange = jest.fn();
  await render(
    <Segmented
      options={[
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ]}
      value="a"
      onChange={onChange}
    />,
  );
  expect(screen.getByRole('radio', { name: 'A' })).toBeSelected();
  await fireEvent.press(screen.getByRole('radio', { name: 'B' }));
  expect(onChange).toHaveBeenCalledWith('b');
});

test('ThemePicker switches the theme, saves it and applies it to the OS appearance', async () => {
  const setColorScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {});
  await render(
    <AppThemeProvider>
      <ThemePicker />
      <Scheme />
    </AppThemeProvider>,
  );
  await act(() => flush());
  await fireEvent.press(screen.getByRole('radio', { name: t('theme.dark') }));
  expect(screen.getByTestId('scheme')).toHaveTextContent('dark');
  expect(screen.getByRole('radio', { name: t('theme.dark') })).toBeSelected();
  await act(() => flush());
  expect(keychain.get('pref_theme_mode')).toBe('dark');
  expect(setColorScheme).toHaveBeenLastCalledWith('dark');
});

test('the saved theme is restored on launch', async () => {
  keychain.set('pref_theme_mode', 'dark');
  await render(
    <AppThemeProvider>
      <Scheme />
    </AppThemeProvider>,
  );
  await act(() => flush());
  expect(screen.getByTestId('scheme')).toHaveTextContent('dark');
});
