import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { __store as keychain } from 'expo-secure-store';
import { flush, json, mockFetch } from '../../../tests/helpers';
import { mockApiUrl, setMockApi } from '../../lib/mockApi';
import { SessionProvider } from '../../lib/sessionContext';
import { MockApiControls } from '../MockApi';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { hostUri: '192.168.1.42:8081' } } }));

const renderControls = async (onSwitched = jest.fn()) => {
  await render(
    <SessionProvider>
      <MockApiControls onSwitched={onSwitched} />
    </SessionProvider>,
  );
  await act(() => flush());
  return onSwitched;
};

afterEach(() => setMockApi(null));

test('suggests the dev machine, checks the server, signs out and switches', async () => {
  keychain.set('edt_token', 'real-token');
  const fetch = mockFetch(() => json({ name: 'Beacon mock API' }));
  const onSwitched = await renderControls();
  await fireEvent.press(screen.getByText('Utiliser une API mock'));
  expect(screen.getByLabelText('Adresse de l’API mock')).toHaveDisplayValue('http://192.168.1.42:3001');
  await fireEvent.press(screen.getByText('Utiliser'));
  await act(() => flush());
  expect(fetch.mock.calls[0][0]).toBe('http://192.168.1.42:3001/beacon-mock');
  expect(mockApiUrl()).toBe('http://192.168.1.42:3001');
  expect(keychain.has('edt_token')).toBe(false);
  expect(onSwitched).toHaveBeenCalled();
  expect(screen.getByText('API mock : http://192.168.1.42:3001')).toBeOnTheScreen();
});

test('rejects an invalid address; an unreachable server can still be used on purpose', async () => {
  mockFetch(() => Promise.reject(new TypeError('Network request failed')));
  await renderControls();
  await fireEvent.press(screen.getByText('Utiliser une API mock'));
  const input = screen.getByLabelText('Adresse de l’API mock');
  await fireEvent.changeText(input, '192.168.1.42');
  await fireEvent.press(screen.getByText('Utiliser'));
  expect(screen.getByText(/Adresse invalide/)).toBeOnTheScreen();

  await fireEvent.changeText(input, 'http://10.0.2.2:3001');
  await fireEvent.press(screen.getByText('Utiliser'));
  await act(() => flush());
  expect(screen.getByText(/Serveur mock injoignable \(Network request failed\)/)).toBeOnTheScreen();
  expect(mockApiUrl()).toBeNull();
  await fireEvent.press(screen.getByText('Utiliser quand même'));
  await act(() => flush());
  expect(mockApiUrl()).toBe('http://10.0.2.2:3001');
});

test('"Revenir aux vrais services" signs out and turns the mock off', async () => {
  await setMockApi('http://192.168.1.42:3001');
  keychain.set('edt_token', 'mock-token');
  await renderControls();
  await fireEvent.press(screen.getByText('Revenir aux vrais services'));
  await act(() => flush());
  expect(mockApiUrl()).toBeNull();
  expect(keychain.has('edt_token')).toBe(false);
  expect(screen.getByText('Utiliser une API mock')).toBeOnTheScreen();
});
