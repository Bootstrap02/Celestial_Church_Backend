import { describe, expect, it } from 'vitest';
import { buildBankLetterPdf, buildBankListXlsx, letterReference, ngn, periodLabel } from '../src/services/bank-letter.js';
import { buildPdf, plain, textWidth, wrapText } from '../src/services/pdf-writer.js';

const text = (bytes) => new TextDecoder('latin1').decode(bytes);
const rows = (n) =>
  Array.from({ length: n }, (_, i) => ({
    personId: `p${i}`,
    accountName: `Person ${i} (Test) \\ Name`,
    bankName: 'Zenith Bank',
    accountNumber: String(1000000000 + i),
    amountKobo: 123_456,
  }));
const data = (n) => ({
  period: '2026-11',
  list: { rows: rows(n), totalKobo: 123_456 * n },
  account: { bankName: 'Zenith Bank', accountName: 'Celestial Church', accountNumber: '1234567890' },
  addressee: 'The Manager, Zenith Bank, Falomo',
  preparedAt: '2026-12-15T07:00:00Z',
  approvals: [
    { label: 'Accountant General', byName: 'A. One', at: '2026-12-07T09:00:00Z' },
    { label: 'Director of Admin', byName: 'B. Two', at: '2026-12-08T09:00:00Z' },
    { label: 'Pastor', byName: 'C. Three', at: '2026-12-09T09:00:00Z' },
  ],
});
const pageCount = (bytes) => (text(bytes).match(/\/Type \/Page /g) ?? []).length;

describe('pdf writer', () => {
  it('writes a valid, plain-ASCII PDF with a correct xref table', () => {
    const bytes = buildPdf({ pages: [[{ t: 'text', x: 50, y: 700, text: 'Hello (world)' }]] });
    const body = text(bytes);
    expect(body.startsWith('%PDF-1.4')).toBe(true);
    expect(body.trimEnd().endsWith('%%EOF')).toBe(true);
    const start = Number(/startxref\n(\d+)/.exec(body)[1]);
    expect(body.slice(start, start + 4)).toBe('xref');
    // every xref offset points at "N 0 obj"
    const offsets = [...body.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offsets.forEach((offset, index) => expect(body.slice(offset, offset + `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`));
    expect(body).toContain('Hello \\(world\\)');
  });
  it('removes accents and measures text', () => {
    expect(plain('Ọlá Adéyẹmi “x” – ₦')).toBe('Ola Adeyemi "x" - ?');
    expect(textWidth('iiii', 10)).toBeLessThan(textWidth('MMMM', 10));
    expect(wrapText('one two three four five six', 40, 10).length).toBeGreaterThan(1);
  });
});

describe('bank letter', () => {
  it('names the month, the reference and the amount', () => {
    expect(periodLabel('2026-11')).toBe('November 2026');
    expect(letterReference('2026-11')).toBe('CCN-PAY-2026-11');
    expect(ngn(123_456)).toBe('NGN 1,234.56');
  });
  it('makes one page for a short list and more for a long one', () => {
    expect(pageCount(buildBankLetterPdf(data(5)))).toBe(1);
    expect(pageCount(buildBankLetterPdf(data(80)))).toBeGreaterThan(1);
  });
  it('carries the total, the debit account, every account number and the three signatories', () => {
    const body = text(buildBankLetterPdf(data(5)));
    expect(body).toContain('NGN 6,172.80');
    expect(body).toContain('1234567890');
    for (let i = 0; i < 5; i += 1) expect(body).toContain(String(1000000000 + i));
    for (const name of ['A. One', 'B. Two', 'C. Three', 'Accountant General', 'Director of Admin', 'Pastor'])
      expect(body).toContain(name);
    expect(body).toContain('CCN-PAY-2026-11');
  });
  it('writes the same list as a spreadsheet', () => {
    const bytes = buildBankListXlsx(data(3));
    expect(bytes[0]).toBe(0x50); // "PK"
    expect(bytes[1]).toBe(0x4b);
  });
});
