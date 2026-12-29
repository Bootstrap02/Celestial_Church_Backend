import mongoose from 'mongoose';

// A payment a church head reports after paying the central account by bank transfer.
// It stays "pending" until a finance admin (or the Pastor) confirms the money arrived; only
// then is a ledger Payment created (and shared out). A rejected one keeps its reason.
const remittanceSchema = new mongoose.Schema(
  {
    unit: { type: mongoose.Schema.Types.ObjectId, ref: 'OrganisationUnit', required: true, index: true },
    unitName: { type: String, trim: true, default: '' },
    payerPerson: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true, index: true },
    payerName: { type: String, trim: true, default: '' },
    payerAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    amountKobo: { type: Number, required: true, min: 100 },
    paidOn: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    coversPeriod: { type: String, match: /^\d{4}-\d{2}$/, default: null },
    // The bank's reference, tidied (upper case, no spaces). May be empty when a receipt picture was sent.
    reference: { type: String, trim: true, default: '' },
    receiptUrl: { type: String, trim: true, default: '' },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    status: {
      type: String,
      enum: ['pending', 'confirming', 'confirmed', 'rejected'],
      default: 'pending',
      index: true,
    },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    decidedByName: { type: String, trim: true, default: '' },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 500, default: '' },
    // Set when confirmed: the ledger record made from this submission.
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

// The same bank reference cannot be waiting or confirmed twice (a rejected one may be sent again).
remittanceSchema.index(
  { reference: 1 },
  {
    unique: true,
    partialFilterExpression: { reference: { $gt: '' }, status: { $in: ['pending', 'confirming', 'confirmed'] } },
  },
);

export const Remittance = mongoose.models.Remittance ?? mongoose.model('Remittance', remittanceSchema);
