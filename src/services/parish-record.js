import { buildInvoice } from './arrears.js';
import { EARNER_KEYS } from './financial-rules.js';
import { REPORT_LEVEL_LABELS } from './report.js';
import { buildXlsx } from './xlsx-writer.js';

/**
 * Pure parish-level record for the Accountant General: find ONE parish (by shepherd's name or by
 * parish name) and see its entire financial record. Amounts are integer kobo.
 */

const norm = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * @param parishes [{ id, name, code, priestName }]
 * @returns up to `limit` matches: every word typed must appear in the parish name, code or shepherd's name.
 */
export function searchParishes(parishes, query, limit = 20) {
  const words = norm(query).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  return parishes
    .filter((parish) => {
      const hay = norm(`${parish.name} ${parish.code} ${parish.priestName ?? ''}`);
      return words.every((word) => hay.includes(word));
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
}

function kindOf(payment) {
  if (payment.reversalOf) return 'reversal';
  if (payment.correctionOf || payment.source === 'correction') return 'correction';
  return 'payment';
}

/**
 * @param parish   { id, name, code, billingStartPeriod, regionName, priestName }
 * @param payments ledger rows { id, paidAt, period, coversPeriod, amountKobo, estimatedIncomeKobo, source,
 *                 reference, note, reversalOf, correctionOf, lines:[{key, shareKobo}], unclaimedKobo, centralKobo }
 * @param account  { accountNumber, bankName } | null
 */
export function buildParishRecord({ parish, payments, currentPeriod, account = null }) {
  const sorted = [...payments].sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));
  const totals = {
    receivedKobo: 0,
    estimatedIncomeKobo: 0,
    unclaimedKobo: 0,
    centralKobo: 0,
    feeKobo: 0,
    shares: Object.fromEntries(EARNER_KEYS.map((key) => [key, 0])),
  };
  const months = new Map();
  for (const payment of payments) {
    totals.receivedKobo += payment.amountKobo;
    totals.estimatedIncomeKobo += payment.estimatedIncomeKobo ?? 0;
    totals.unclaimedKobo += payment.unclaimedKobo ?? 0;
    totals.centralKobo += payment.centralKobo ?? 0;
    totals.feeKobo += payment.feeKobo ?? 0;
    for (const line of payment.lines ?? [])
      if (line.key in totals.shares) totals.shares[line.key] += line.shareKobo;
    const month = months.get(payment.period) ?? {
      period: payment.period,
      receivedKobo: 0,
      payments: 0,
    };
    month.receivedKobo += payment.amountKobo;
    if (!payment.reversalOf) month.payments += 1;
    months.set(payment.period, month);
  }
  const invoice = buildInvoice({
    parishName: parish.name,
    startPeriod: parish.billingStartPeriod,
    currentPeriod,
    payments,
  });
  return {
    parish: {
      id: parish.id,
      name: parish.name,
      code: parish.code,
      region: parish.regionName ?? '',
      priestName: parish.priestName ?? 'Vacant',
      billingStartPeriod: parish.billingStartPeriod ?? null,
    },
    account: account ? { accountNumber: account.accountNumber, bankName: account.bankName } : null,
    totals,
    months: [...months.values()].sort((a, b) => b.period.localeCompare(a.period)),
    unpaid: invoice.unpaid,
    overdueCount: invoice.overdueCount,
    payments: sorted.map((payment) => ({
      id: payment.id,
      kind: kindOf(payment),
      paidAt: new Date(payment.paidAt).toISOString(),
      period: payment.period,
      coversPeriod: payment.coversPeriod ?? payment.period,
      amountKobo: payment.amountKobo,
      source: payment.source,
      reference: payment.reference ?? '',
      note: payment.note ?? '',
    })),
  };
}

const money = (kobo) => kobo / 100;
const KIND_LABEL = { payment: 'Payment', reversal: 'Reversal', correction: 'Corrected payment' };
const SOURCE_LABEL = {
  paystack: 'Paystack',
  'manual-history': 'Entered by staff',
  correction: 'Correction',
};

export function parishRecordToXlsx(record) {
  const { parish, totals } = record;
  const summary = [
    ['Item', 'Value'],
    ['Parish', parish.name],
    ['Code', parish.code],
    ['Region', parish.region],
    ['Parish shepherd', parish.priestName],
    ['Billing started', parish.billingStartPeriod ?? ''],
    [
      'Payment account',
      record.account
        ? `${record.account.accountNumber} (${record.account.bankName})`
        : 'Not created yet',
    ],
    ['Months unpaid', { v: record.unpaid.length, type: 'int' }],
    ['Total received (₦)', { v: money(totals.receivedKobo), type: 'money' }],
    ['Estimated income (₦)', { v: money(totals.estimatedIncomeKobo), type: 'money' }],
    ...EARNER_KEYS.map((key) => [
      `${REPORT_LEVEL_LABELS[key] ?? key} share (₦)`,
      { v: money(totals.shares[key]), type: 'money' },
    ]),
    ['Unclaimed, vacant levels (₦)', { v: money(totals.unclaimedKobo), type: 'money' }],
    ['Stays in central account (₦)', { v: money(totals.centralKobo), type: 'money' }],
    ['Paystack fees (₦)', { v: money(totals.feeKobo), type: 'money' }],
  ];
  const months = [
    ['Month received', 'Payments', 'Received (₦)'],
    ...record.months.map((m) => [
      m.period,
      { v: m.payments, type: 'int' },
      { v: money(m.receivedKobo), type: 'money' },
    ]),
  ];
  const payments = [
    ['Date', 'Type', 'Month received', 'Month settled', 'Amount (₦)', 'How', 'Reference', 'Note'],
    ...record.payments.map((p) => [
      p.paidAt.slice(0, 10),
      KIND_LABEL[p.kind],
      p.period,
      p.coversPeriod,
      { v: money(p.amountKobo), type: 'money' },
      SOURCE_LABEL[p.source] ?? p.source,
      p.reference,
      p.note,
    ]),
  ];
  const unpaid = [
    ['Month owed', 'Status'],
    ...record.unpaid.map((u) => [u.period, u.status === 'overdue' ? 'Overdue' : 'Due']),
  ];
  return buildXlsx({
    sheets: [
      { name: 'Summary', columns: [{ width: 34 }, { width: 40 }], rows: summary },
      {
        name: 'By month',
        columns: [{ width: 16 }, { width: 10 }, { width: 18, type: 'money' }],
        rows: months,
      },
      {
        name: 'All payments',
        columns: [
          { width: 12 },
          { width: 18 },
          { width: 14 },
          { width: 14 },
          { width: 16, type: 'money' },
          { width: 18 },
          { width: 24 },
          { width: 40 },
        ],
        rows: payments,
      },
      { name: 'Unpaid months', columns: [{ width: 16 }, { width: 14 }], rows: unpaid },
    ],
  });
}
