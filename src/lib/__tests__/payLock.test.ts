import { flush, freshModule } from '../../../tests/helpers';

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

type LA = { getEnrolledLevelAsync: jest.Mock; authenticateAsync: jest.Mock };
function load(level: number, result: object | Error = { success: true }) {
  return freshModule(() => {
    const la = require('expo-local-authentication') as LA;
    la.getEnrolledLevelAsync.mockResolvedValue(level);
    if (result instanceof Error) la.authenticateAsync.mockRejectedValue(result);
    else la.authenticateAsync.mockResolvedValue(result);
    return { ...(require('../payLock') as typeof import('../payLock')), la };
  });
}

test('asks for biometrics or the passcode before paying', async () => {
  const m = load(3);
  await expect(m.confirmPayment()).resolves.toBe(true);
  expect(m.la.authenticateAsync).toHaveBeenCalledWith(expect.objectContaining({ disableDeviceFallback: false }));
});

test('a failed or cancelled prompt refuses the payment', async () => {
  await expect(load(3, { success: false, error: 'user_cancel' }).confirmPayment()).resolves.toBe(false);
  await expect(load(1, { success: false, error: 'authentication_failed' }).confirmPayment()).resolves.toBe(false);
});

test('lets the user pay on a phone without any lock', async () => {
  const m = load(0);
  await expect(m.confirmPayment()).resolves.toBe(true);
  expect(m.la.authenticateAsync).not.toHaveBeenCalled();
  await expect(load(3, { success: false, error: 'passcode_not_set' }).confirmPayment()).resolves.toBe(true);
});

test('does not lock the user out when the native module fails', async () => {
  await expect(load(3, new Error('native crash')).confirmPayment()).resolves.toBe(true);
});

test('skipped when turned off in Réglages', async () => {
  const m = load(3);
  m.setPayLockEnabled(false);
  await flush();
  await expect(m.confirmPayment()).resolves.toBe(true);
  expect(m.la.authenticateAsync).not.toHaveBeenCalled();
});

test('a double tap shows one prompt', async () => {
  const m = load(3);
  const [a, b] = await Promise.all([m.confirmPayment(), m.confirmPayment()]);
  expect([a, b]).toEqual([true, true]);
  expect(m.la.authenticateAsync).toHaveBeenCalledTimes(1);
});
