import { setLang } from '../../../tests/i18n';
import {
  addDays,
  addMonths,
  dateLabel,
  dayLabel,
  formatMinutes,
  mondayOf,
  monthGrid,
  monthLabel,
  parisEpoch,
  parisParts,
  savedAtLabel,
  shortDayLabel,
  todayKey,
  weekday,
  addWeekdays,
  isWeekend,
  weekdayOnOrAfter,
} from '../time';

describe('parisParts', () => {
  it('uses Paris time whatever the device time zone (tests run in Los Angeles)', () => {
    expect(parisParts(new Date('2026-11-27T23:30:00Z'))).toEqual({ day: '2026-11-28', minutes: 30 }); // UTC+1
    expect(parisParts(new Date('2026-07-01T21:59:00Z'))).toEqual({ day: '2026-07-01', minutes: 23 * 60 + 59 }); // UTC+2
    expect(parisParts(new Date('2026-07-01T22:00:00Z'))).toEqual({ day: '2026-07-02', minutes: 0 });
  });

  it('handles the DST switches', () => {
    // 29 March 2026: 02:00 → 03:00
    expect(parisParts(new Date('2026-03-29T00:59:00Z')).minutes).toBe(60 + 59);
    expect(parisParts(new Date('2026-03-29T01:00:00Z')).minutes).toBe(3 * 60);
    // 25 October 2026: 03:00 → 02:00
    expect(parisParts(new Date('2026-10-25T00:30:00Z')).minutes).toBe(2 * 60 + 30);
    expect(parisParts(new Date('2026-10-25T01:30:00Z')).minutes).toBe(2 * 60 + 30);
  });

  it('returns the same answer from its per-minute cache', () => {
    const d = new Date('2026-11-28T10:15:30Z');
    expect(parisParts(d)).toBe(parisParts(new Date('2026-11-28T10:15:59Z')));
  });
});

test('todayKey is the Paris day', () => {
  jest.useFakeTimers({ now: new Date('2026-11-27T23:30:00Z') });
  expect(todayKey()).toBe('2026-11-28');
});

describe('day keys', () => {
  it('addDays crosses months, years and DST', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
  });

  it('weekday: 0 = Sunday', () => {
    expect(weekday('2026-11-29')).toBe(0);
    expect(weekday('2026-11-30')).toBe(1);
    expect(weekday('2026-11-28')).toBe(6);
  });

  it('weekends: skipped by addWeekdays, moved to Monday by weekdayOnOrAfter', () => {
    // 2026-11-27 = Friday, 28 = Saturday, 29 = Sunday, 30 = Monday.
    expect(['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'].map(isWeekend)).toEqual([false, true, true, false]);
    expect(weekdayOnOrAfter('2026-11-28')).toBe('2026-11-30');
    expect(weekdayOnOrAfter('2026-11-29')).toBe('2026-11-30');
    expect(weekdayOnOrAfter('2026-11-27')).toBe('2026-11-27');
    expect(addWeekdays('2026-11-27', 1)).toBe('2026-11-30');
    expect(addWeekdays('2026-11-30', -1)).toBe('2026-11-27');
    expect(addWeekdays('2026-11-26', 1)).toBe('2026-11-27');
    expect(addWeekdays('2026-11-27', 6)).toBe('2026-12-07');
    expect(addWeekdays('2026-11-30', 0)).toBe('2026-11-30');
  });

  it('mondayOf', () => {
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // Sunday belongs to the week before
    expect(mondayOf('2027-01-01')).toBe('2026-12-28');
  });

  it('addMonths', () => {
    expect(addMonths('2026-11', 1)).toBe('2026-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-05', -17)).toBe('2024-12');
  });

  it('monthGrid starts on Monday and pads whole weeks', () => {
    const grid = monthGrid('2026-11'); // 1 Nov 2026 is a Sunday
    expect(grid.length % 7).toBe(0);
    expect(grid.slice(0, 7)).toEqual([null, null, null, null, null, null, '2026-11-01']);
    expect(grid.filter(Boolean)).toHaveLength(30);
    expect(grid[grid.length - 1]).toBeNull(); // 30 Nov is a Monday
    expect(monthGrid('2027-02').filter(Boolean)).toHaveLength(28);
    expect(monthGrid('2028-02').filter(Boolean)).toHaveLength(29);
  });
});

test('formatMinutes', () => {
  expect(formatMinutes(0)).toBe('00:00');
  expect(formatMinutes(9 * 60 + 5)).toBe('09:05');
  expect(formatMinutes(23 * 60 + 59)).toBe('23:59');
});

describe('parisEpoch', () => {
  it('converts Paris wall-clock time to an instant', () => {
    expect(new Date(parisEpoch('2026-11-28', 8 * 60)).toISOString()).toBe('2026-11-28T07:00:00.000Z');
    expect(new Date(parisEpoch('2026-07-01', 8 * 60)).toISOString()).toBe('2026-07-01T06:00:00.000Z');
    expect(new Date(parisEpoch('2026-11-28', 0)).toISOString()).toBe('2026-11-27T23:00:00.000Z');
  });

  it('is DST-safe', () => {
    expect(new Date(parisEpoch('2026-03-29', 12 * 60)).toISOString()).toBe('2026-03-29T10:00:00.000Z');
    expect(new Date(parisEpoch('2026-10-25', 12 * 60)).toISOString()).toBe('2026-10-25T11:00:00.000Z');
  });

  it('round-trips with parisParts', () => {
    for (const day of ['2026-01-15', '2026-03-29', '2026-06-21', '2026-10-25', '2026-12-31'])
      for (const minutes of [0, 7 * 60 + 45, 12 * 60, 23 * 60 + 59])
        expect(parisParts(new Date(parisEpoch(day, minutes)))).toEqual({ day, minutes });
  });
});

describe('labels', () => {
  it('French', async () => {
    await setLang('fr');
    expect(dayLabel('2026-11-30')).toBe('Lundi 30 novembre 2026');
    expect(dateLabel('2026-11-30')).toBe('Lundi 30 novembre');
    expect(monthLabel('2026-11')).toBe('Novembre 2026');
    expect(shortDayLabel('2026-11-30')).toMatch(/^Lun\.? 30 nov\.?$/);
  });

  it('English', async () => {
    await setLang('en');
    expect(dateLabel('2026-11-30')).toBe('Monday 30 November');
    expect(monthLabel('2026-11')).toBe('November 2026');
  });

  it('Latin and Ancient Greek are built by hand', async () => {
    await setLang('la');
    expect(dayLabel('2026-11-29')).toBe('Dies Solis, 29 Novembris 2026');
    expect(shortDayLabel('2026-11-30')).toBe('Lun. 30 Nov.');
    expect(monthLabel('2026-08')).toBe('Augustus 2026');
    await setLang('grc');
    expect(dateLabel('2026-11-30')).toBe('Δευτέρα, 30 Νοεμβρίου');
  });

  it('labels are calendar dates, whatever the device time zone', async () => {
    await setLang('en');
    // Midnight UTC is still the previous evening in Los Angeles: the label must not shift.
    expect(dateLabel('2026-12-01')).toBe('Tuesday 1 December');
  });
});

test('savedAtLabel: the time today, the day and time before (Paris)', async () => {
  await setLang('fr');
  const now = Date.parse('2026-12-09T18:00:00+01:00');
  expect(savedAtLabel(Date.parse('2026-12-09T00:30:00+01:00'), now)).toBe('00:30');
  expect(savedAtLabel(Date.parse('2026-12-08T23:45:00+01:00'), now)).toMatch(/^Mar\.? 8 déc\.?, 23:45$/);
});
