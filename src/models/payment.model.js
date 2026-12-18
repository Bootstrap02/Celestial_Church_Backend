import mongoose from 'mongoose';

const lineSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    beneficiary: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', default: null },
    rateBp: { type: Number, required: true },
    baseKobo: { type: Number, required: true },
    shareKobo: { type: Number, required: true },
    vacant: { type: Boolean, required: true },
  },
  { _id: false },
);

// Append-only ledger. Amounts are integer kobo. Corrections are new records (reversalOf).
const paymentSchema = new mongoose.Schema(
  {
    parish: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganisationUnit',
      required: true,
      index: true,
    },
    payer: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', default: null, index: true },
    amountKobo: { type: Number, required: true },
    feeKobo: { type: Number, default: 0 },
    estimatedIncomeKobo: { type: Number, required: true },
    paidAt: { type: Date, required: true, index: true },
    period: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    // The month this payment settles (a backlog payment covers an older month than it was paid in).
    coversPeriod: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
    source: { type: String, enum: ['manual-history', 'paystack', 'correction'], required: true },
    reference: { type: String, trim: true, default: null }, // Paystack reference or receipt number
    rule: { type: mongoose.Schema.Types.ObjectId, ref: 'FinancialRule', required: true },
    ruleSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    lines: { type: [lineSchema], required: true },
    claimedKobo: { type: Number, required: true },
    unclaimedKobo: { type: Number, required: true },
    centralKobo: { type: Number, required: true },
    reversalOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Payment',
      default: null,
      unique: true,
      sparse: true,
    },
    // Set on the replacement record made by an approved correction.
    correctionOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    // null for payments recorded automatically from a Paystack webhook (source 'paystack').
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: { versionKey: false } },
);

// A reference (receipt number / Paystack reference) may be used once, so nothing is entered twice.
paymentSchema.index(
  { reference: 1 },
  { unique: true, partialFilterExpression: { reference: { $type: 'string' } } },
);

export const Payment = mongoose.models.Payment ?? mongoose.model('Payment', paymentSchema);
