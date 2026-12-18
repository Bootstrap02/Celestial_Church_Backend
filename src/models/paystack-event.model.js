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
    // When the payer paid, and Paystack's fee on it, kept so a payment placed by hand is recorded properly.
    paidAt: { type: Date, default: null },
    feeKobo: { type: Number, default: null },
    // How a person dealt with it: 'assigned' to a parish, or 'dismissed' with a reason.
    resolution: { type: String, enum: ['', 'assigned', 'dismissed'], default: '' },
    resolutionNote: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    assignedParish: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganisationUnit', default: null },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const PaystackEvent =
  mongoose.models.PaystackEvent ?? mongoose.model('PaystackEvent', paystackEventSchema);
