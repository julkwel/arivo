import { describe, expect, it } from 'vitest';
import { linesTotal, parseInvoice, parseItemRow, rowsFromOcr, scanExpenses, spreadGap, totalGap, type ReviewLine } from '../invoice';

const item = (row: string) => {
  const l = parseItemRow(row, 'MGA');
  return l && [l.label, l.quantity, l.unitPrice, l.amount];
};

describe('invoice rows', () => {
  it('reads quantity, unit price and amount, spaces grouping thousands', () => {
    expect(item('Ciment 42.5 sac 50kg   10   32 000   320 000')).toEqual(['Ciment 42.5 sac 50kg', 10, 32000, 320000]);
    expect(item('Tôle bac 3m  12  45.500  546.000')).toEqual(['Tôle bac 3m', 12, 45500, 546000]);
    expect(item('Peinture blanche 20L 1 185 000 185 000')).toEqual(['Peinture blanche 20L', 1, 185000, 185000]);
  });

  it('finds the quantity from the price and the amount when it is apart', () => {
    // "25 barres" sits in the label: 462 500 / 18 500 = 25.
    expect(item('Fer de 8   25 barres   18 500 Ar   462 500 Ar')).toEqual(['Fer de 8 25 barres', 25, 18500, 462500]);
    expect(item('Sable 3 m3 45 000 135 000')).toEqual(['Sable 3 m3', 3, 45000, 135000]);
  });

  it('takes a leading quantity and the "x" notation', () => {
    expect(item('3 x Sac de chaux 12 000 36 000')).toEqual(['Sac de chaux', 3, 12000, 36000]);
    expect(item('2 Brouette 85 000')).toEqual(['Brouette', 2, 42500, 85000]);
  });

  it('keeps a lone amount as one unit, decimals in euros, OCR slips in digits', () => {
    expect(item("Main d'oeuvre 150 000")).toEqual(["Main d'oeuvre", 1, 150000, 150000]);
    expect(parseItemRow('Vis inox 2,5 4,00 10,00 €', 'EUR')).toMatchObject({ quantity: 2.5, unitPrice: 400, amount: 1000 });
    expect(item('Clous 10 kg 2 8 5OO 17 OOO')).toEqual(['Clous 10 kg', 2, 8500, 17000]);
    // A blurred last 0 at the edge of a receipt reads as C.
    expect(parseInvoice(['JOINT CIMENT BLANC', '1 x 12 000      12 00C'], 'MGA', '2026-12-12').lines[0]).toMatchObject({ amount: 12000 });
  });

  it('skips totals, taxes, contacts and headers', () => {
    expect(item('TOTAL 1 200 000')).toBeNull();
    expect(item('Sous-total 1 000 000')).toBeNull();
    expect(item('TVA 20% 200 000')).toBeNull();
    expect(item('Tél : 034 12 345 67')).toBeNull();
    expect(item('Désignation  Qté  P.U  Montant')).toBeNull();
    expect(item('034 12 345 67')).toBeNull();
  });
});

describe('rows from OCR pieces', () => {
  it('joins pieces at the same height, even on a tilted photo, left to right', () => {
    const box = (x: number, y: number, width = 80) => ({ x, y, width, height: 20 });
    // Read column by column, the photo going down 2° to the right.
    const tilt = Math.tan((2 * Math.PI) / 180);
    const pieces = [
      { text: 'Ciment', box: box(10, 100 + 10 * tilt), angle: 2 },
      { text: 'Fer de 8', box: box(10, 140 + 10 * tilt), angle: 2 },
      { text: '320 000', box: box(900, 100 + 900 * tilt), angle: 2 },
      { text: '10', box: box(500, 100 + 500 * tilt, 20), angle: 2 },
      { text: '462 500', box: box(900, 140 + 900 * tilt), angle: 2 },
    ];
    expect(rowsFromOcr(pieces)).toEqual(['Ciment  10  320 000', 'Fer de 8  462 500']);
  });

  it('keeps the engine order without positions', () => {
    expect(rowsFromOcr([{ text: 'A 1\nB 2' }, { text: 'C 3' }])).toEqual(['A 1', 'B 2', 'C 3']);
  });
});

describe('invoice', () => {
  const rows = [
    'QUINCAILLERIE SOA',
    'Lot II M 45 Analakely - Tél 034 11 222 33',
    'FACTURE N° 2026-118   Date : 08/12/2026',
    'Désignation  Qté  P.U  Montant',
    'Ciment 42.5 sac 50kg  10  32 000  320 000',
    'Fer de 8  25  18 500  462 500',
    'Sable 3 m3 45 000 135 000',
    'Sous-total  917 500',
    'Remise  17 500',
    'NET A PAYER  900 000 Ar',
    'Merci de votre visite',
  ];

  it('finds the vendor, the date, the currency, the items and the total to pay', () => {
    const inv = parseInvoice(rows, 'EUR', '2026-12-12');
    expect(inv).toMatchObject({ vendor: 'QUINCAILLERIE SOA', date: '2026-12-08', currency: 'MGA', total: 900000 });
    expect(inv.lines.map((l) => [l.label, l.amount])).toEqual([
      ['Ciment 42.5 sac 50kg', 320000],
      ['Fer de 8', 462500],
      ['Sable 3 m3', 135000],
    ]);
    // The discount makes the lines exceed the total: the review screen shows the gap.
    expect(totalGap(inv.total, inv.lines)).toBe(-17500);
  });

  it('reads a total printed on the row below, and dates written in words', () => {
    const inv = parseInvoice(['Brico Tana', 'le 3 décembre 2026', 'Pointes 1 5 000', 'TOTAL', '5 000 Ar'], 'MGA', '2026-12-12');
    expect(inv).toMatchObject({ date: '2026-12-03', total: 5000 });
  });

  it('reads receipts with the quantity on the row below the name, and a total in words', () => {
    const inv = parseInvoice(
      ['SUPER BRICO', 'CIMENT 42.5', '  2 x 32 500     65 000', 'POINTES 70', '1 x 8 500   8 500', 'Arrêtée la présente facture à la somme de 73 500 Ariary.'],
      'MGA',
      '2026-12-12',
    );
    expect(inv.lines.map((l) => [l.label, l.quantity, l.unitPrice, l.amount])).toEqual([
      ['CIMENT 42.5', 2, 32500, 65000],
      ['POINTES 70', 1, 8500, 8500],
    ]);
    expect(inv.total).toBe(73500);
  });

  it('ignores dates in the future and returns nothing when nothing is readable', () => {
    expect(parseInvoice(['Livraison prévue le 20/12/2026'], 'MGA', '2026-12-12').date).toBeNull();
    expect(parseInvoice(['~~~', ''], 'MGA', '2026-12-12')).toEqual({ vendor: null, date: null, currency: null, total: null, lines: [] });
  });
});

describe('expenses from a scan', () => {
  const lines: ReviewLine[] = [
    { label: 'Ciment', quantity: 10, unitPrice: 32000, amount: 320000, category: 'housing' },
    { label: 'Pointes', quantity: 1, unitPrice: 5000, amount: 5000, category: 'other' },
  ];
  const base = { lines, total: 325000, accountId: 3, date: '2026-12-08', category: 'housing', vendor: 'Quincaillerie Soa', quantity: String };

  it('compares the printed total with the lines', () => {
    expect(linesTotal(lines)).toBe(325000);
    expect(totalGap(325000, lines)).toBe(0);
    expect(totalGap(330000, lines)).toBe(5000);
    expect(totalGap(null, lines)).toBeNull();
  });

  it('spreads a discount or a tax over the lines to match the printed total', () => {
    const discounted = spreadGap(lines, -32500);
    expect(discounted.map((l) => l.amount)).toEqual([288000, 4500]);
    expect(linesTotal(discounted)).toBe(292500);
    expect(linesTotal(spreadGap(lines, 1001))).toBe(326001);
    // Nothing to spread, or a gap that would wipe the lines out.
    expect(spreadGap(lines, 0)).toBe(lines);
    expect(spreadGap(lines, -325000)).toBe(lines);
  });

  it('makes one expense per line with its own category', () => {
    expect(scanExpenses({ ...base, mode: 'lines' }).map((e) => [e.type, e.amount, e.category, e.note, e.accountId, e.date])).toEqual([
      ['expense', 320000, 'housing', 'Ciment ×10 · Quincaillerie Soa', 3, '2026-12-08'],
      ['expense', 5000, 'other', 'Pointes · Quincaillerie Soa', 3, '2026-12-08'],
    ]);
  });

  it('or a single expense of the total, with the detail in its note', () => {
    expect(scanExpenses({ ...base, mode: 'single' })).toMatchObject([
      { amount: 325000, category: 'housing', note: 'Quincaillerie Soa : Ciment ×10, Pointes' },
    ]);
    const many = Array.from({ length: 80 }, (_, i) => ({ ...lines[0], label: `Article numéro ${i}` }));
    expect(scanExpenses({ ...base, mode: 'single', lines: many })[0].note).toHaveLength(500);
  });

  it('puts every expense of the invoice in the chosen project', () => {
    expect(scanExpenses({ ...base, mode: 'lines', projectId: 7 }).map((e) => e.projectId)).toEqual([7, 7]);
    expect(scanExpenses({ ...base, mode: 'single' })[0].projectId).toBeNull();
  });
});
