import { mongoose } from '../config/database.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { Payment } from '../models/payment.model.js';
import { buildMonthlyReport, reportToXlsx } from './report.js';

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1) {
    const error = new Error('Database access is unavailable.');
    error.code = 'DATABASE_UNAVAILABLE';
    error.status = 503;
    throw error;
  }
}

async function load(period) {
  ensureDatabaseReady();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period ?? ''))) {
    const error = new Error('Choose a month like 2026-10.');
    error.code = 'VALIDATION_ERROR';
    error.status = 400;
    throw error;
  }
  const [rows, unitRows] = await Promise.all([
    Payment.find({ period }).lean(),
    OrganisationUnit.find({}).select('type name parent').lean(),
  ]);
  const units = unitRows.map((unit) => ({
    id: String(unit._id),
    type: unit.type,
    name: unit.name,
    parentId: unit.parent ? String(unit.parent) : null,
  }));
  const payments = rows.map((row) => ({
    parishId: String(row.parish),
    period: row.period,
    coversPeriod: row.coversPeriod ?? row.period,
    amountKobo: row.amountKobo,
    estimatedIncomeKobo: row.estimatedIncomeKobo ?? 0,
    lines: row.lines.map((line) => ({ key: line.key, shareKobo: line.shareKobo })),
    unclaimedKobo: row.unclaimedKobo,
    centralKobo: row.centralKobo,
    feeKobo: row.feeKobo ?? 0,
    reversalOf: row.reversalOf ?? null,
  }));
  return buildMonthlyReport({ payments, units, period });
}

export const monthlyReport = (period) => load(period);
export async function monthlyReportXlsx(period) {
  return Buffer.from(reportToXlsx(await load(period)));
}
