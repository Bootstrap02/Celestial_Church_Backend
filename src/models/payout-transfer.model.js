import mongoose from 'mongoose';

// One transfer per person per approved payout. The unique reference means a retry can never
// pay the same person twice.
const payoutTransferSchema = new mongoose.Schema(
  {
    batch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PayoutBatch',
      required: true,
      index: true,
    },
    person: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true },
    amountKobo: { type: Number, required: true, min: 1 },
    reference: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['pending', 'success', 'failed', 'reversed', 'skipped-no-bank'],
      default: 'pending',
      index: true,
    },
    provider: { type: String, default: 'mock' },
    transferCode: { type: String, default: null },
    failureReason: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);
payoutTransferSchema.index({ batch: 1, person: 1 }, { unique: true });

export const PayoutTransfer =
  mongoose.models.PayoutTransfer ?? mongoose.model('PayoutTransfer', payoutTransferSchema);
