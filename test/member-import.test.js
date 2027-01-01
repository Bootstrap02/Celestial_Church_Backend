import { describe, expect, it } from 'vitest';
import { passwordProblem } from '../src/services/password-policy.js';
import { bankFor, cleanMember, fillMissingFields, fixEmail, parishHeadFields, parishName, planImport, regionCodeFor, regionFor, tidyAccountNumber, tidyName, tidyPhone } from '../src/services/member-import.js';
import { buildXlsx } from '../src/services/xlsx-writer.js';
import { readXlsx, sheetObjects } from '../src/services/xlsx-reader.js';

const form = (over = {}) => ({
  __row: 2, 'Submission ID': 's1', 'Submitted At': '2026-12-10T10:00:00Z', 'First Name': 'ADA', 'Last Name': 'Okafor',
  'Email Address': 'Ada@Example.com ', 'Phone Number': 8012345678, 'Current Position / Office in the Church': 'Parish Shepherd',
  'Bank Name': 'GTB', 'Bank Account Number': 123456789, "Account Holder's Name": 'Ada Okafor',
  'Name of Your Church / Parish': 'CCC Grace', 'Generated Parish Code': 'LAS886', 'Current Service Status': 'Transfer', ...over,
});

describe('tidying form answers', () => {
  it('fixes names, phones and bank names', () => {
    expect(tidyName('ADEYEMI ')).toBe('Adeyemi');
    expect(tidyName('McDonald')).toBe('McDonald');
    expect(tidyPhone(8080210806)).toBe('08080210806');
    expect(tidyPhone('+2349131020068')).toBe('09131020068');
    expect(tidyPhone('08038979021/08059452793')).toBe('08038979021');
    expect(tidyPhone(1234)).toBe('');
    for (const [text, code] of [['gtb', '058'], ['First  Bank', '011'], ['Guranty Trust Bank', '058'], ['o. pay account', '100004'], ['eco bank plc.', '050'], ['UBA', '033'], ['none', undefined]]) {
      expect(bankFor(text)?.code).toBe(code);
    }
  });

  it('pads short account numbers and flags them', () => {
    expect(tidyAccountNumber(2010420076)).toEqual({ number: '2010420076', padded: false });
    expect(tidyAccountNumber(123456789)).toEqual({ number: '0123456789', padded: true });
    expect(tidyAccountNumber('3065630942 8060439222').number).toBe('');
  });

  it('builds a member with a plain-shepherd title and a transfer status', () => {
    const member = cleanMember(form());
    expect(member).toMatchObject({ firstName: 'Ada', email: 'ada@example.com', appointment: 'priest', status: 'transfer', code: 'LAS886' });
    expect(member.bankAccount).toMatchObject({ bankCode: '058', accountNumber: '0123456789' });
    expect(member.notes.join(' ')).toMatch(/leading 0/);
  });
});

describe('planning the import', () => {
  it('keeps the newest of a repeat submission, numbers clashes, and skips bad emails', () => {
    const plan = planImport([
      form({ __row: 2, 'Submission ID': 'a', 'Submitted At': '2026-12-10' }),
      form({ __row: 3, 'Submission ID': 'b', 'Submitted At': '2026-12-26' }),
      form({ __row: 4, 'Submission ID': 'c', 'Email Address': 'bola@example.com', 'First Name': 'Bola' }),
      form({ __row: 5, 'Submission ID': 'd', 'Email Address': 'broken.example.com', 'First Name': 'Broken' }),
    ]);
    expect(plan.map((p) => p.action)).toEqual(['skip', 'create', 'create', 'skip']);
    expect(plan[1].shepherdNumber).toBe('LAS886');
    expect(plan[2].shepherdNumber).toBe('LAS886-2');
    for (const p of plan.filter((entry) => entry.action === 'create')) {
      expect(p.password).toHaveLength(10);
      expect(passwordProblem(p.password, { email: p.email })).toBeFalsy();
    }
    expect(plan[3].problems.join(' ')).toMatch(/not valid/);
  });

  it('keeps passwords from an earlier sheet and fixes email endings and regions', () => {
    const [kept] = planImport([form({ 'Email Address': 'ada@gmail', 'Region Where Your Parish Is Located': 'OYO STATE CENTRAL REGIONAL HQ' })], {
      knownPasswords: new Map([['ada@gmail.com', 'Kept-Pass-123']]),
    });
    expect(kept.email).toBe('ada@gmail.com');
    expect(kept.password).toBe('Kept-Pass-123');
    expect(kept.region.name).toBe('Oyo Central Region');
    expect(fixEmail('x@gmil.com').email).toBe('x@gmail.com');
  });

  it('makes regions from the names the church gave, not from the state', () => {
    const name = (text) => regionFor(text).name;
    expect(name('OYO STATE CENTRAL REGIONAL HQ')).toBe('Oyo Central Region');
    expect(name('Oyo central region')).toBe('Oyo Central Region');
    expect(name('OYO CENTRAL REGIONAL')).toBe('Oyo Central Region');
    expect(name('OYO STATE REGIONAL')).toBe('Oyo Region');
    expect(name('Ondo North Regional')).toBe('Ondo North Region');
    expect(name('ONDO NORTHERN REGION')).toBe('Ondo North Region');
    expect(name('Ondo/ Ekiti Region.')).toBe('Ondo Ekiti Region');
    expect(name('FCT ABUJA CENTRAL')).toBe('Abuja Central Region');
    expect(name('OGUN S')).toBe('Ogun Region');
    expect(name('LAGOS STATE C')).toBe('Lagos C Region');
    expect(regionFor('Oke Eletu ijede Road').name).toBe('Ogun Region'); // an address: falls back to the state
    expect(regionFor('', 'somewhere far').name).toBe('Region to be confirmed');
    expect(regionCodeFor('oyo central')).toBe('OYC');
    expect(regionCodeFor('oyo', new Set())).toBe('OY');
    expect(regionCodeFor('oyo central', new Set(['OYC']))).toBe('OYC2');
    expect(parishName('CCC LIVING WATERS CATHEDRAL, 5-7 ORANGE LANE')).toBe('CCC LIVING WATERS CATHEDRAL');
    expect(cleanMember(form({ 'Current Position / Office in the Church': 'Assistant' })).headsParish).toBe(false);
  });
});

describe('parish head details', () => {
  it('copies the filler name, phone, email and title onto the parish', () => {
    const fields = parishHeadFields(
      cleanMember(form({ 'Current Position / Office in the Church': 'Superintendent' })),
      'ada@example.com',
    );
    expect(fields).toEqual({
      headTitle: 'Superintendent',
      headName: 'Ada Okafor',
      headPhone: '08012345678',
      headEmail: 'ada@example.com',
    });
  });

  it('only fills fields that are still empty', () => {
    const unit = { headName: 'Old Name', headPhone: '', headEmail: '', headTitle: '' };
    fillMissingFields(unit, parishHeadFields(cleanMember(form()), 'ada@example.com'));
    expect(unit.headName).toBe('Old Name');
    expect(unit.headPhone).toBe('08012345678');
    expect(unit.headEmail).toBe('ada@example.com');
    expect(unit.headTitle).toBe('Parish Shepherd');
  });

  it('leaves the title empty when the form has no position', () => {
    const fields = parishHeadFields(cleanMember(form({ 'Current Position / Office in the Church': '' })), 'ada@example.com');
    expect(fields).not.toHaveProperty('headTitle');
  });
});

describe('xlsx reader', () => {
  it('reads back what the writer wrote', () => {
    const bytes = buildXlsx({ sheets: [{ name: 'Login details', columns: [{ width: 10 }, { width: 10 }], rows: [['Action', 'Email'], ['create', 'a@b.co & c'], ['skip', 'x <y>']] }] });
    const rows = sheetObjects(readXlsx(Buffer.from(bytes)).sheet('Login details'));
    expect(rows.map((row) => [row.Action, row.Email])).toEqual([['create', 'a@b.co & c'], ['skip', 'x <y>']]);
  });
});
