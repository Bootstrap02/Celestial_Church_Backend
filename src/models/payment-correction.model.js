import mongoose from 'mongoose';
import { CORRECTION_KINDS, CORRECTION_STATUSES } from '../services/payment-correction.js';

// A request to correct a payment. The payment itself is never edited; approval adds a reversal
// (and, for an amendment, a replacement) to the ledger.
const stepSchema = new mongoose.Schema(
  {
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    byName: { type: String, default: '' },
    at: { type: Date, default: null },
    note: { type: String, default: '' },
  },
  { _id: false },
);

const paymentCorrectionSchema = new mongoose.Schema(
  {
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true, index: true },
    parish: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganisationUnit', required: true },
    kind: { type: String, enum: CORRECTION_KINDS, required: true },
    status: { type: String, enum: CORRECTION_STATUSES, default: 'review', index: true },
    changes: { type: mongoose.Schema.Types.Mixed, default: {} },
    reason: { type: String, required: true, maxlength: 1000 },
    // What the record said when the request was made, so reviewers see before and after.
    original: { type: mongoose.Schema.Types.Mixed, required: true },
    initiatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserAccount',
      required: true,
      index: true,
    },
    initiatedByName: { type: String, default: '' },
    review: { type: stepSchema, default: () => ({}) }, // the financial admin who escalated or rejected it
    decision: { type: stepSchema, default: () => ({}) }, // the Accountant General's approval or rejection
    reversalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    replacementId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    applyError: { type: String, default: '' },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const PaymentCorrection =
  mongoose.models.PaymentCorrection ?? mongoose.model('PaymentCorrection', paymentCorrectionSchema);
