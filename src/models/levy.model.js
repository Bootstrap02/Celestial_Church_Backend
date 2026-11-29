import mongoose from 'mongoose';
import { ENTRY_STATUSES, LEVY_KINDS, LEVY_STATUSES } from '../services/levy.js';

// A payment called by a superintendent, general superintendent or regional head (including the standing Thanksgiving and Christmas payments). Paid by hand to the caller and
// confirmed by him; it is separate from the central ledger and never shared as earnings.
const entrySchema = new mongoose.Schema(
  {
    parish: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganisationUnit', required: true },
    parishName: { type: String, default: '' },
    payerPerson: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true },
    payerName: { type: String, default: '' },
    status: { type: String, enum: ENTRY_STATUSES, default: 'owing' },
    reference: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },
    note: { type: String, default: '' },
    submittedAt: { type: Date, default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '' },
  },
  { _id: false },
);

const levySchema = new mongoose.Schema(
  {
    kind: { type: String, enum: LEVY_KINDS, default: 'called' },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    reason: { type: String, default: '', maxlength: 1000 },
    payTo: { type: String, default: '', maxlength: 300 },
    amountKobo: { type: Number, required: true, min: 100 },
    dueDate: { type: String, default: null },
    position: { type: String, enum: ['superintendent', 'general-superintendent', 'regional-head'], required: true },
    unit: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganisationUnit', required: true },
    unitName: { type: String, default: '' },
    status: { type: String, enum: LEVY_STATUSES, required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true },
    createdByPerson: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true, index: true },
    createdByName: { type: String, default: '' },
    approverPerson: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', default: null, index: true },
    decision: {
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      note: { type: String, default: '' },
    },
    entries: { type: [entrySchema], default: [] },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);
levySchema.index({ 'entries.payerPerson': 1 });

export const Levy = mongoose.models.Levy ?? mongoose.model('Levy', levySchema);
