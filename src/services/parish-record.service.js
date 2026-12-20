import { mongoose } from '../config/database.js';
import { Appointment } from '../models/appointment.model.js';
import { OrganisationUnit } from '../models/organisation-unit.model.js';
import { Payment } from '../models/payment.model.js';
import { Person } from '../models/person.model.js';
import { VirtualAccount } from '../models/virtual-account.model.js';
import { ancestorsOf } from './hierarchy.js';
import { periodOf } from './payment-record.js';
import { buildParishRecord, parishRecordToXlsx, searchParishes } from './parish-record.js';

function fail(message, code, status) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function ensureDatabaseReady() {
  if (mongoose.connection.readyState !== 1)
    throw fail('Database access is unavailable.', 'DATABASE_UNAVAILABLE', 503);
}

async function priestNames() {
  const now = new Date();
  // The head of each unit (a parish's shepherd, a superintendency's Superintendent, and so on).
  const appointments = await Appointment.find({
    startDate: { $lte: now },
    $or: [{ endDate: null }, { endDate: { $gt: now } }],
  }).lean();
  const people = await Person.find({ _id: { $in: appointments.map((a) => a.person) } })
    .select('firstName lastName')
    .lean();
  const nameOf = new Map(people.map((p) => [String(p._id), `${p.firstName} ${p.lastName}`]));
  return new Map(appointments.map((a) => [String(a.unit), nameOf.get(String(a.person)) ?? '']));
}

/** Find a parish by the shepherd's name or the parish's name (or code). */
export async function searchParishRecords(query) {
  ensureDatabaseReady();
  const [parishes, shepherds] = await Promise.all([
    OrganisationUnit.find({ status: 'active' }).select('name code').lean(),
    priestNames(),
  ]);
  const items = parishes.map((p) => ({
    id: String(p._id),
    name: p.name,
    code: p.code,
    priestName: shepherds.get(String(p._id)) ?? '',
  }));
  return { items: searchParishes(items, query) };
}

async function load(parishId) {
  ensureDatabaseReady();
  if (!mongoose.isValidObjectId(parishId)) throw fail('Parish not found.', 'NOT_FOUND', 404);
  const parish = await OrganisationUnit.findOne({ _id: parishId }).lean();
  if (!parish) throw fail('Parish not found.', 'NOT_FOUND', 404);
  const [rows, unitRows, shepherds, account] = await Promise.all([
    Payment.find({ parish: parish._id }).lean(),
    OrganisationUnit.find({}).select('type name parent').lean(),
    priestNames(),
    VirtualAccount.findOne({ parish: parish._id, status: 'active' }).lean(),
  ]);
  const units = unitRows.map((u) => ({
    id: String(u._id),
    type: u.type,
    name: u.name,
    parentId: u.parent ? String(u.parent) : null,
  }));
  const region = ancestorsOf(units, parish._id).find((u) => u.type === 'region');
  return buildParishRecord({
    parish: {
      id: String(parish._id),
      name: parish.name,
      code: parish.code,
      billingStartPeriod: parish.billingStartPeriod,
      regionName: region?.name ?? '',
      priestName: shepherds.get(String(parish._id)) || 'Vacant',
    },
    payments: rows.map((row) => ({
      id: String(row._id),
      paidAt: row.paidAt,
      period: row.period,
      coversPeriod: row.coversPeriod,
      amountKobo: row.amountKobo,
      estimatedIncomeKobo: row.estimatedIncomeKobo,
      source: row.source,
      reference: row.reference,
      note: row.note,
      reversalOf: row.reversalOf,
      correctionOf: row.correctionOf,
      unclaimedKobo: row.unclaimedKobo,
      centralKobo: row.centralKobo,
      feeKobo: row.feeKobo ?? 0,
      lines: row.lines.map((l) => ({ key: l.key, shareKobo: l.shareKobo })),
    })),
    currentPeriod: periodOf(new Date()),
    account: account ? { accountNumber: account.accountNumber, bankName: account.bankName } : null,
  });
}

export const parishRecord = (parishId) => load(parishId);
export async function parishRecordXlsx(parishId) {
  return Buffer.from(parishRecordToXlsx(await load(parishId)));
}
