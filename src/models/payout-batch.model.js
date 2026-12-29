import mongoose from 'mongoose';
import { BATCH_STATUSES, LIVE_STATUSES } from '../services/disbursement.js';

// One payout list per month. It waits for three approvals in turn (Accountant General, Director of
// Admin, Pastor). Only after the third is the bank letter released; then a person records that it
// went to the bank and, later, that the bank paid. This system never moves money itself.
const payoutBatchSchema = new mongoose.Schema(
  {
    period: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    status: {
      type: String,
      enum: BATCH_STATUSES,
      default: 'pending',
      index: true,
    },
    lines: {
      type: [
        {
          _id: false,
          person: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true },
          earnedKobo: { type: Number, required: true, min: 1 },
          payments: Number,
        },
      ],
      default: [],
    },
    totalKobo: { type: Number, required: true, min: 0 },
    receivedKobo: { type: Number, required: true },
    centralKobo: { type: Number, required: true },
    warnings: {
      type: [{ _id: false, person: mongoose.Schema.Types.ObjectId, earnedKobo: Number }],
      default: [],
    },
    fingerprint: { type: String, required: true },
    // null and automatic=true when the scheduler prepared it on the 1st
    preparedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    automatic: { type: Boolean, default: false },
    // While still pending the list is kept current automatically (late history entries, corrections).
    refreshedAt: { type: Date, default: null },
    // One entry per approval given, in order.
    approvals: {
      type: [
        {
          _id: false,
          step: { type: String, enum: ['accountant', 'director', 'pastor'], required: true },
          by: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true },
          byName: { type: String, trim: true, default: '' },
          at: { type: Date, required: true },
          note: { type: String, trim: true, maxlength: 1000, default: '' },
        },
      ],
      default: [],
    },
    // Set on rejection: who, when and why (and at which step).
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 1000, default: '' },
    // The bank leg. sentAt = the letter and list were taken to the bank. paidAt = the bank paid and replied.
    bank: {
      sentAt: { type: Date, default: null },
      sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
      sentByName: { type: String, trim: true, default: '' },
      sentNote: { type: String, trim: true, maxlength: 500, default: '' },
      confirmedAt: { type: Date, default: null },
      confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
      confirmedByName: { type: String, trim: true, default: '' },
      paidOn: { type: String, default: '' },
      reference: { type: String, trim: true, default: '' },
      receiptUrl: { type: String, trim: true, default: '' },
      note: { type: String, trim: true, maxlength: 500, default: '' },
      // How many people and how much the letter carried (the people with checked bank details).
      listedCount: { type: Number, default: 0 },
      listedKobo: { type: Number, default: 0 },
    },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

// Only one live payout per month; a rejected one can be prepared again.
payoutBatchSchema.index(
  { period: 1 },
  { unique: true, partialFilterExpression: { status: { $in: LIVE_STATUSES } } },
);

export const PayoutBatch =
  mongoose.models.PayoutBatch ?? mongoose.model('PayoutBatch', payoutBatchSchema);
