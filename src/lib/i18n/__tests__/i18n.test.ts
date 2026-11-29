import { setLang } from '../../../../tests/i18n';
import { ar } from '../ar';
import { de } from '../de';
import { el } from '../el';
import { en } from '../en';
import { es } from '../es';
import { fi } from '../fi';
import { fr } from '../fr';
import { grc } from '../grc';
import { getLang, intlLocale, LANGUAGE_NAMES, t, tn } from '../index';
import { it as itLang } from '../it';
import { ja } from '../ja';
import { ko } from '../ko';
import { la } from '../la';
import { nb } from '../nb';
import { nl } from '../nl';
import { pl } from '../pl';
import { pt } from '../pt';
import { sv } from '../sv';
import { zh } from '../zh';

const LANGS: Record<string, Record<string, string>> = {
  ar,
  de,
  el,
  en,
  es,
  fi,
  grc,
  it: itLang,
  ja,
  ko,
  la,
  nb,
  nl,
  pl,
  pt,
  sv,
  zh,
};
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe.each(Object.entries(LANGS))('%s translations', (code, strings) => {
  it('has exactly the French keys', () => {
    expect(Object.keys(strings).sort()).toEqual(Object.keys(fr).sort());
  });

  it('keeps the French placeholders in every string', () => {
    const wrong = Object.entries(fr).filter(([key, french]) => {
      const s = strings[key];
      return s !== undefined && placeholders(s).join() !== placeholders(french).join();
    });
    expect(wrong.map(([key]) => key)).toEqual([]);
  });

  it('has no empty string', () => {
    expect(
      Object.entries(strings)
        .filter(([, s]) => !s.trim())
        .map(([k]) => k),
    ).toEqual([]);
  });

  it('is listed in the language picker', () => {
    expect(LANGUAGE_NAMES).toHaveProperty(code);
  });
});

describe('t / tn', () => {
  it('fills placeholders and leaves unknown ones', async () => {
    await setLang('fr');
    expect(t('common.timeRange', { start: '08:00', end: '09:30' })).toBe('08:00 à 09:30');
    expect(t('duration.min', {})).toBe('{m} min');
  });

  it('follows the current language', async () => {
    await setLang('en');
    expect(getLang()).toBe('en');
    expect(intlLocale()).toBe('en-GB');
    expect(t('common.timeRange', { start: '8', end: '9' })).toBe(
      en['common.timeRange'].replace('{start}', '8').replace('{end}', '9'),
    );
  });

  it('uses the singular for 0 in French only', async () => {
    await setLang('fr');
    expect(tn('rooms.count', 0)).toBe(t('rooms.count_one', { count: 0 }));
    expect(tn('rooms.count', 2)).toBe(t('rooms.count_other', { count: 2 }));
    await setLang('en');
    expect(tn('rooms.count', 0)).toBe(t('rooms.count_other', { count: 0 }));
    expect(tn('rooms.count', 1)).toBe(t('rooms.count_one', { count: 1 }));
  });

  it('formats Arabic dates with Latin digits', async () => {
    await setLang('ar');
    expect(new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2026, 10, 28))).toBe('28');
  });
});
