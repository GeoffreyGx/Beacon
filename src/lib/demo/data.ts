// Fictional data of the demo mode (see ./index.ts): the same timetable, rooms and Izly account as the
// development mock API (scripts/gen-mock-api.mjs), computed on the device relative to today (Paris time),
// so the demo always shows a current week. Pure functions, no React Native.
import type { Campus, Favori, RoomEvent } from '../edt-core';
import { formatCounter, type IzlyBalance, type IzlyCounter, type IzlyOperation, type OperationStatus } from '../izly/parse';
import { addDays, mondayOf, parisEpoch, parisParts, todayKey } from '../time';

// ---- Timetable --------------------------------------------------------------------------------

const CAMPUSES = [
  { letter: 'CERI', rooms: ['Amphi Ada Lovelace', 'S1', 'S2', 'Salle TP 1', 'Salle TP 2'] },
  { letter: 'Centre-ville', rooms: ['Amphi AT03', 'Salle 2E07', 'Salle 0W05'] },
  { letter: 'IUT', rooms: ['Amphi IUT', 'Salle B101'] },
  { letter: 'Agrosciences', rooms: ['Amphi Agro', 'Salle A12'] },
];

const roomCode = (name: string) => `DEMO-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`;

export const demoSalles = (): Campus[] =>
  CAMPUSES.map((c) => ({
    letter: c.letter,
    names: c.rooms.map((name) => ({ name, code: roomCode(name), searchString: name.toLowerCase() })),
  }));

export const demoFavoris = (): Favori[] => [
  {
    id: 1,
    name: 'L3 Informatique – Groupe 1 (démo)',
    defaut: true,
    saPromo: false,
    createdAt: { date: '2026-09-01 08:00:00.000000', timezone: 'Europe/Paris' },
  },
  {
    id: 2,
    name: 'M1 Intelligence artificielle (démo)',
    defaut: false,
    saPromo: true,
    createdAt: { date: '2026-09-15 10:00:00.000000', timezone: 'Europe/Paris' },
  },
];

type Fields = { subject: string; teacher?: string; group?: string; room?: string; type?: string };

const title = ({ subject, teacher, group, room, type }: Fields) =>
  [
    `Matière : ${subject}`,
    teacher && `Enseignant : ${teacher}`,
    group && `TD : ${group}`,
    'Promotion : L3 INFORMATIQUE (démo)',
    room && `Salle : ${room}`,
    type && `Type : ${type}`,
  ]
    .filter(Boolean)
    .join('\n') + '\n';

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** ISO instant of `hhmm` (Paris wall clock) on Paris day `day`. */
const iso = (day: string, hhmm: string) => new Date(parisEpoch(day, minutes(hhmm))).toISOString();

const event = (day: string, start: string, end: string, fields: Fields): RoomEvent => ({
  start: iso(day, start),
  end: iso(day, end),
  title: title(fields),
  type: fields.type ?? '',
  code: null,
  memo: null,
  favori: '',
});

/** A week of classes (`week` relative to the current one), with variations from one week to the next. */
function personalWeek(monday: string, week: number, favori: number): RoomEvent[] {
  const d = (weekday: number) => addDays(monday, week * 7 + weekday);
  const ai = favori === 2;
  const events = [
    // Monday
    event(d(0), '08:30', '10:00', {
      subject: ai ? 'Apprentissage automatique' : 'Algorithmique avancée',
      teacher: 'Ada Lovelace',
      room: 'Amphi Ada Lovelace',
      type: 'CM',
    }),
    event(d(0), '10:15', '12:15', { subject: 'Bases de données', teacher: 'Edgar Codd', group: 'G1', room: 'S2', type: 'TD' }),
    event(d(0), '14:00', '16:00', {
      subject: 'Programmation web',
      teacher: 'Tim Berners-Lee',
      group: 'G1',
      room: 'Salle TP 1',
      type: 'TP',
    }),
    // Tuesday: morning at CERI, afternoon in Centre-ville (travel slot in between)
    event(d(1), '09:00', '12:00', {
      subject: 'Systèmes et réseaux',
      teacher: 'Radia Perlman',
      group: 'G1',
      room: 'Salle TP 2',
      type: 'TP',
    }),
    { ...event(d(1), '12:15', '13:15', { subject: '' }), title: 'Temps de déplacement\n' },
    event(d(1), '14:00', '16:00', { subject: 'Droit du numérique', teacher: 'Olympe de Gouges', room: 'Amphi AT03', type: 'CM' }),
    // Wednesday: exam in the morning
    event(d(2), '08:30', '10:30', {
      subject: ai ? 'Apprentissage automatique' : 'Algorithmique avancée',
      teacher: 'Ada Lovelace',
      room: 'Amphi Ada Lovelace',
      type: 'Evaluation',
    }),
    // Thursday
    event(d(3), '10:15', '12:15', { subject: 'Anglais', teacher: 'Jane Austen', group: 'G1', room: 'S1', type: 'TD' }),
    event(d(3), '13:30', '15:30', {
      subject: 'Génie logiciel',
      teacher: 'Margaret Hamilton',
      room: 'Amphi Ada Lovelace',
      type: week === 1 ? 'Annulation' : 'CM',
    }),
    // Friday
    event(d(4), '08:30', '10:00', {
      subject: 'Intelligence artificielle',
      teacher: 'Alan Turing',
      room: 'Amphi Ada Lovelace',
      type: 'CM',
    }),
    event(d(4), '10:15', '12:15', {
      subject: 'Intelligence artificielle',
      teacher: 'Alan Turing',
      group: 'G1',
      room: 'S2',
      type: 'TD',
    }),
  ];
  if (week !== 2) return events;
  // A public holiday on Thursday in two weeks: marker only, no classes that day.
  const thursday = d(3);
  return [
    ...events.filter((e) => parisParts(new Date(e.start)).day !== thursday),
    {
      ...event(thursday, '00:00', '00:00', { subject: '' }),
      end: iso(d(4), '00:00'),
      title: 'Férié : jour férié (démo)\n',
    },
  ];
}

/** Last week to two weeks ahead, for one of `demoFavoris()` (`today`: Paris day, for tests). */
export function demoPersonalEvents(favori: number, today = todayKey()): RoomEvent[] {
  const monday = mondayOf(today);
  return [-1, 0, 1, 2].flatMap((w) => personalWeek(monday, w, favori));
}

const SLOTS = [
  ['08:30', '10:00'],
  ['10:15', '12:15'],
  ['14:00', '16:00'],
  ['16:15', '18:15'],
];
const SUBJECTS = ['Mathématiques', 'Physique', 'Économie', 'Biologie', 'Histoire', 'Statistiques', 'Chimie'];
const TEACHERS = ['Marie Curie', 'Emmy Noether', 'Henri Poincaré', 'Sophie Germain', 'Blaise Pascal'];

/** Classes in a room this week and next: about two slots in three are taken, a different pattern per room. */
export function demoRoomEvents(code: string, today = todayKey()): RoomEvent[] {
  const rooms = demoSalles().flatMap((c) => c.names);
  const r = rooms.findIndex((room) => room.code === code);
  if (r < 0) return [];
  const room = rooms[r];
  const monday = mondayOf(today);
  const out: RoomEvent[] = [];
  for (const week of [0, 1])
    for (let day = 0; day < 5; day++)
      SLOTS.forEach(([start, end], s) => {
        if ((r + day + s + week) % 3 === 0) return;
        const n = r + day * 4 + s;
        out.push(
          event(addDays(monday, week * 7 + day), start, end, {
            subject: SUBJECTS[n % SUBJECTS.length],
            teacher: TEACHERS[n % TEACHERS.length],
            group: s % 2 ? `G${(n % 3) + 1}` : undefined,
            room: room.name,
            type: s % 2 ? 'TD' : 'CM',
          }),
        );
      });
  return out;
}

// ---- Izly -------------------------------------------------------------------------------------

const ddmmyyyy = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export function demoIzlyBalance(now = new Date()): IzlyBalance {
  const { day, minutes: min } = parisParts(now);
  return { amount: 12.3, asOf: `${ddmmyyyy(day)} à ${hhmm(min)}`, fetchedAt: now.getTime() };
}

const STATUS_TEXT: Record<OperationStatus, string> = {
  success: 'Succès',
  pending: 'En attente',
  refunded: 'Remboursé',
  other: '',
};

/** Top-ups and payments of the last days, newest first (same order as `sortOperations`). */
export function demoIzlyOperations(today = todayKey()): IzlyOperation[] {
  const op = (
    kind: IzlyOperation['kind'],
    days: number,
    time: string,
    label: string,
    amount: number,
    status: OperationStatus = 'success',
  ): IzlyOperation => ({ kind, label, day: addDays(today, days), time, amount, status, statusText: STATUS_TEXT[status] });
  return [
    op('payment', 0, '12:04', 'Paiement - Restaurant Agroparc', -3.3),
    op('payment', -1, '12:21', 'Paiement - Cafétéria', -1.1),
    op('topup', -2, '08:02', 'Rechargement - Carte bancaire', 20),
    op('payment', -3, '12:09', 'Paiement - Restaurant Sainte-Marthe', -3.3, 'pending'),
    op('payment', -6, '11:58', 'Paiement - Restaurant Agroparc', -3.3, 'refunded'),
    op('topup', -9, '18:40', 'Rechargement - Carte bancaire', 15),
  ];
}

export const demoIzlyCounters = (): IzlyCounter[] =>
  [
    { TypeId: 3, Type: 'Crédit Izly', Value: 1230, Order: 1 },
    { TypeId: 1, Type: 'Repas à tarif social', Value: 2, Order: 2 },
  ].map(formatCounter);
