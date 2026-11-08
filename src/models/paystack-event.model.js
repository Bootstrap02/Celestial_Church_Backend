import mongoose from 'mongoose';

// Every webhook we act on or set aside, once. The unique key makes a repeated delivery harmless.
const paystackEventSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // e.g. "charge.success:<reference>"
    type: { type: String, required: true },
    reference: { type: String, default: null },
    status: {
      type: String,
      enum: ['processed', 'unmatched', 'ignored', 'error'],
      required: true,
      index: true,
    },
    detail: { type: String, default: '' },
    amountKobo: { type: Number, default: null },
    accountNumber: { type: String, default: null },
    // Money that arrived but could not be matched to a parish needs a human to look at it.
    resolved: { type: Boolean, default: false },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const PaystackEvent =
  mongoose.models.PaystackEvent ?? mongoose.model('PaystackEvent', paystackEventSchema);
