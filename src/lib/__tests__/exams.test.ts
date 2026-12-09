import type { RoomEvent } from '../edt-core';
import { daysUntil, isExam, upcomingExams } from '../exams';

const ev = (start: string, end: string, subject: string, type = 'Evaluation', room = 'Amphi A'): RoomEvent => ({
  start,
  end,
  title: `Matière : ${subject}\nSalle : ${room}\nType : ${type}`,
  type,
  code: null,
  memo: null,
  favori: '',
});

const NOW = Date.parse('2026-12-09T10:00:00+01:00');

describe('upcomingExams', () => {
  it('keeps exams not over yet, the next one first, in Paris time', () => {
    const exams = upcomingExams(
      [
        ev('2026-12-15T08:30:00+01:00', '2026-12-15T10:30:00+01:00', 'Réseaux'),
        ev('2026-12-10T14:00:00+01:00', '2026-12-10T16:00:00+01:00', 'Maths'),
        ev('2026-12-08T08:30:00+01:00', '2026-12-08T10:30:00+01:00', 'Passé'),
        ev('2026-12-09T09:00:00+01:00', '2026-12-09T11:00:00+01:00', 'En cours'),
        ev('2026-12-11T08:30:00+01:00', '2026-12-11T10:30:00+01:00', 'Cours', 'CM'),
        ev('2026-12-12T08:30:00+01:00', '2026-12-12T10:30:00+01:00', 'Annulé', 'Annulation'),
      ],
      NOW,
    );
    expect(exams.map((e) => e.subject)).toEqual(['En cours', 'Maths', 'Réseaux']);
    expect(exams[1]).toMatchObject({ day: '2026-12-10', start: 14 * 60, end: 16 * 60, room: 'Amphi A' });
  });

  it('merges the same exam listed once per room', () => {
    const exams = upcomingExams(
      [
        ev('2026-12-10T14:00:00+01:00', '2026-12-10T16:00:00+01:00', 'Maths', 'Evaluation', 'Amphi A'),
        ev('2026-12-10T14:00:00+01:00', '2026-12-10T16:00:00+01:00', 'Maths', 'Evaluation', 'Amphi B'),
        ev('2026-12-10T14:00:00+01:00', '2026-12-10T16:00:00+01:00', 'Maths', 'Evaluation', 'Amphi A'),
      ],
      NOW,
    );
    expect(exams).toHaveLength(1);
    expect(exams[0].room).toBe('Amphi A, Amphi B');
  });

  it('falls back to the first title line without a subject', () => {
    const e = { ...ev('2026-12-10T14:00:00+01:00', '2026-12-10T16:00:00+01:00', ''), title: 'Partiel de L3\n' };
    expect(upcomingExams([e], NOW)[0].subject).toBe('Partiel de L3');
    expect(isExam(e)).toBe(true);
  });
});

test('daysUntil counts calendar days across DST and months', () => {
  expect(daysUntil('2026-12-09', '2026-12-09')).toBe(0);
  expect(daysUntil('2026-12-09', '2026-12-10')).toBe(1);
  expect(daysUntil('2026-03-28', '2026-03-30')).toBe(2);
  expect(daysUntil('2026-12-30', '2027-01-02')).toBe(3);
});
