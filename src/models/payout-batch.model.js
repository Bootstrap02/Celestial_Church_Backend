import mongoose from 'mongoose';

// One payout list per month. Once approved it is frozen. Sending to Paystack may only ever
// use a batch with status 'approved'; the scheduler and the manual button both check it.
const payoutBatchSchema = new mongoose.Schema(
  {
    period: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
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
    // Sending progress. `requestedAt` is the Accountant General pressing "Send now" (needs approval too).
    sending: {
      requestedAt: { type: Date, default: null },
      startedAt: { type: Date, default: null },
      lastChunkAt: { type: Date, default: null },
      completedAt: { type: Date, default: null },
      leaseUntil: { type: Date, default: null },
    },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

// Only one live (pending or approved) payout per month; a rejected one can be prepared again.
payoutBatchSchema.index(
  { period: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['pending', 'approved'] } } },
);

export const PayoutBatch =
  mongoose.models.PayoutBatch ?? mongoose.model('PayoutBatch', payoutBatchSchema);
