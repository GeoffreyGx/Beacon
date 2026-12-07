// Preference storage in the keychain (small values only).
import { getItem, removeItem, setItem } from './storage';

export const getPref = (key: string) => getItem(`pref_${key}`);
export const setPref = (key: string, value: string) => setItem(`pref_${key}`, value);
export const removePref = (key: string) => removeItem(`pref_${key}`);
