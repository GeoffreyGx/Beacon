import {
  errorText,
  formatCounter,
  formatEuros,
  parisDateTime,
  parseAmount,
  parseBalance,
  parseOperations,
  sortOperations,
  type IzlyOperation,
} from '../parse';

// Non-breaking spaces as produced by toLocaleString('fr-FR').
const norm = (s: string) => s.replace(/[  ]/g, ' ');

test('parseAmount', () => {
  expect(parseAmount('+9,54€')).toBe(9.54);
  expect(parseAmount('-1 234,50 €')).toBe(-1234.5);
  expect(parseAmount('- 3,10')).toBe(-3.1);
  expect(parseAmount('1.234,5')).toBe(1234.5);
  expect(parseAmount('12')).toBe(12);
  expect(parseAmount('Solde indisponible')).toBeNull();
});

describe('parseBalance', () => {
  it('reads the home page balance and its date', () => {
    const html = `<div><p class="balance-heading-date">Solde au 16/11/2026 à 23:23</p>
      <p id="balance" class="h1">+9,54<sup>€</sup></p></div>`;
    expect(parseBalance(html)).toEqual({ amount: 9.54, asOf: 'Solde au 16/11/2026 à 23:23' });
  });

  it('returns null on another page (login form)', () => {
    expect(parseBalance('<form id="logon"></form>')).toBeNull();
    expect(parseBalance('<p id="balance">--</p>')).toBeNull();
  });
});

describe('parseOperations', () => {
  const item = (date: string, type: string, amount: string, badge: string, dateClass = 'oeration-date') => `
    <li class="list-group-item operation">
      <span class="${dateClass}">${date}</span>
      <span class="operation-type">${type}</span>
      <span class="operation-amount">${amount}</span>
      <span class="badge badge-${badge}">${badge === 'success' ? 'Succès' : 'En attente'}</span>
    </li>`;

  it('reads each operation (including Izly\'s "oeration-date" typo)', () => {
    const html = `<ul>${item('16/11/2026 12:05', 'Paiement', '-3,30 €', 'success')}${item(
      '15/11/2026 08:00',
      'Rechargement - Espèces',
      '+20,00 €',
      'secondary',
      'operation-date',
    )}</ul>`;
    expect(parseOperations(html, 'payment')).toEqual([
      {
        kind: 'payment',
        label: 'Paiement',
        day: '2026-11-16',
        time: '12:05',
        amount: -3.3,
        status: 'success',
        statusText: 'Succès',
      },
      {
        kind: 'payment',
        label: 'Rechargement - Espèces',
        day: '2026-11-15',
        time: '08:00',
        amount: 20,
        status: 'pending',
        statusText: 'En attente',
      },
    ]);
  });

  it('maps the badges and skips unreadable items', () => {
    const html = `${item('01/10/2026 10:00', 'Remboursement', '+1,00', 'warning')}${item('??', 'x', '+1', 'success')}`;
    expect(parseOperations(html, 'topup').map((o) => o.status)).toEqual(['refunded']);
    expect(parseOperations('<p>Aucun événement</p>', 'transfer')).toEqual([]);
  });

  it('sortOperations: newest first, without changing the input', () => {
    const ops = [
      { day: '2026-11-15', time: '08:00' },
      { day: '2026-11-16', time: '07:00' },
      { day: '2026-11-16', time: '12:00' },
    ] as IzlyOperation[];
    expect(sortOperations(ops).map((o) => `${o.day} ${o.time}`)).toEqual([
      '2026-11-16 12:00',
      '2026-11-16 07:00',
      '2026-11-15 08:00',
    ]);
    expect(ops[0].day).toBe('2026-11-15');
  });
});

test('formatCounter / formatEuros', () => {
  expect(norm(formatCounter({ TypeId: 3, Type: 'Crédit', Value: 123456, Order: 1 }).value)).toBe('1 234,56 €');
  expect(formatCounter({ TypeId: 1, Type: 'Repas', Value: 4.6, Order: 2 })).toEqual({ typeId: 1, label: 'Repas', value: '5' });
  expect(norm(formatEuros(0))).toBe('0,00 €');
});

test('parisDateTime reads Paris wall-clock times', () => {
  expect(new Date(parisDateTime('17/11/2026 00:09:30')!).toISOString()).toBe('2026-11-16T23:09:30.000Z');
  expect(new Date(parisDateTime('01/07/2026 12:00')!).toISOString()).toBe('2026-07-01T10:00:00.000Z');
  expect(parisDateTime('demain')).toBeNull();
});

test('errorText', () => {
  expect(errorText(JSON.stringify({ Title: 'Erreur', ErrorMessage: '<b>Solde</b> insuffisant', ErrorCode: 42 }))).toBe(
    'Erreur : Solde insuffisant (code 42)',
  );
  expect(errorText(JSON.stringify({ ErrorMessage: 'Oups' }))).toBe('Oups');
  expect(errorText('<html><title> Maintenance &amp; mise à jour </title></html>')).toBe('Maintenance & mise à jour');
  expect(errorText('plain text')).toBe('');
});
