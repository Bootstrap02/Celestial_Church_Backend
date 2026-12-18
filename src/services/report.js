import { ancestorsOf } from './hierarchy.js';
import { EARNER_KEYS } from './financial-rules.js';
import { buildXlsx } from './xlsx-writer.js';

/**
 * Pure monthly report for the Accountant General. BY REGION by default (every region in one
 * sheet); parish detail is something he looks up himself. Amounts are integer kobo.
 *
 * Money is counted in the month it ARRIVED (`period`), matching how earnings are credited.
 * Reversals are negative ledger rows, so corrections net out automatically.
 *
 * @param payments ledger rows { parishId, period, coversPeriod, amountKobo, estimatedIncomeKobo,
 *                 lines:[{key, shareKobo}], unclaimedKobo, centralKobo, reversalOf }
 * @param units    [{ id, type, name, parentId }]
 */

export const REPORT_LEVEL_LABELS = Object.freeze({
  archdiocese: 'Archdiocese',
  superintendent: 'Superintendent',
  'general-superintendent': 'General Superintendent',
  'regional-head': 'Regional Head',
});

const NO_REGION = { id: 'none', name: 'Not placed under a region' };

function regionOf(units, parishId) {
  const region = ancestorsOf(units, parishId).find((unit) => unit.type === 'region');
  return region ? { id: String(region.id), name: region.name } : NO_REGION;
}

function emptyRow(region) {
  return {
    regionId: region.id,
    region: region.name,
    parishesPaid: 0,
    payments: 0,
    receivedKobo: 0,
    estimatedIncomeKobo: 0,
    shares: Object.fromEntries(EARNER_KEYS.map((key) => [key, 0])),
    unclaimedKobo: 0,
    centralKobo: 0,
    feeKobo: 0,
    backlogKobo: 0,
  };
}

export function buildMonthlyReport({ payments, units, period }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period ?? '')))
    throw new Error('Choose a month like 2026-10.');
  const rows = new Map();
  const parishNet = new Map();
  for (const payment of payments) {
    if (payment.period !== period) continue;
    const region = regionOf(units, payment.parishId);
    if (!rows.has(region.id)) rows.set(region.id, emptyRow(region));
    const row = rows.get(region.id);
    if (!payment.reversalOf) row.payments += 1;
    row.receivedKobo += payment.amountKobo;
    row.estimatedIncomeKobo += payment.estimatedIncomeKobo ?? 0;
    for (const line of payment.lines)
      if (line.key in row.shares) row.shares[line.key] += line.shareKobo;
    row.unclaimedKobo += payment.unclaimedKobo ?? 0;
    row.centralKobo += payment.centralKobo ?? 0;
    row.feeKobo += payment.feeKobo ?? 0;
    // Money that arrived this month but settles an EARLIER month is backlog being cleared.
    if ((payment.coversPeriod ?? payment.period) < payment.period)
      row.backlogKobo += payment.amountKobo;
    const key = `${region.id}|${payment.parishId}`;
    parishNet.set(key, (parishNet.get(key) ?? 0) + payment.amountKobo);
  }
  for (const [key, net] of parishNet) {
    if (net > 0) rows.get(key.split('|')[0]).parishesPaid += 1;
  }
  const list = [...rows.values()].sort((a, b) => a.region.localeCompare(b.region));
  const totals = emptyRow({ id: 'total', name: 'All regions' });
  for (const row of list) {
    totals.parishesPaid += row.parishesPaid;
    totals.payments += row.payments;
    for (const field of [
      'receivedKobo',
      'estimatedIncomeKobo',
      'unclaimedKobo',
      'centralKobo',
      'feeKobo',
      'backlogKobo',
    ])
      totals[field] += row[field];
    for (const key of EARNER_KEYS) totals.shares[key] += row.shares[key];
  }
  return { period, rows: list, totals };
}

const money = (kobo) => kobo / 100;

/** The report as an Excel workbook: one sheet, one row per region, a totals row at the bottom. */
export function reportToXlsx(report) {
  const header = [
    'Region',
    'Parishes that paid',
    'Payments',
    'Received (₦)',
    'Estimated income (₦)',
    ...EARNER_KEYS.map((key) => `${REPORT_LEVEL_LABELS[key] ?? key} share (₦)`),
    'Unclaimed, vacant levels (₦)',
    'Stays in central account (₦)',
    'Paystack fees (₦)',
    'Backlog cleared this month (₦)',
  ];
  const line = (row, bold = false) => [
    { v: row.region, bold },
    { v: row.parishesPaid, type: 'int', bold },
    { v: row.payments, type: 'int', bold },
    { v: money(row.receivedKobo), type: 'money', bold },
    { v: money(row.estimatedIncomeKobo), type: 'money', bold },
    ...EARNER_KEYS.map((key) => ({ v: money(row.shares[key]), type: 'money', bold })),
    { v: money(row.unclaimedKobo), type: 'money', bold },
    { v: money(row.centralKobo), type: 'money', bold },
    { v: money(row.feeKobo), type: 'money', bold },
    { v: money(row.backlogKobo), type: 'money', bold },
  ];
  const rows = [header, ...report.rows.map((row) => line(row)), line(report.totals, true)];
  const columns = [
    { width: 30 },
    { width: 12 },
    { width: 10 },
    ...Array(header.length - 3).fill({ width: 18, type: 'money' }),
  ];
  return buildXlsx({ sheets: [{ name: `Report ${report.period}`, columns, rows }] });
}
