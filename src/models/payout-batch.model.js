import mongoose from 'mongoose';

// One payout list per month. Once approved it is frozen. Nothing here sends money: sending to
// Paystack is a separate, later step that may only use batches with status 'approved'.
const payoutBatchSchema = new mongoose.Schema(
  {
    period: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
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
    preparedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true },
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
