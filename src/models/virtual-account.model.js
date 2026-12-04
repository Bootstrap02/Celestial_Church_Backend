import mongoose from 'mongoose';

// The account number a parish pays into. Paystack gives one per parish shepherd; payments that
// arrive there are matched to the parish. Settlement into the central account happens inside
// Paystack and is set up by the Accountant General, not by this code.
const virtualAccountSchema = new mongoose.Schema(
  {
    parish: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganisationUnit',
      required: true,
      unique: true,
    },
    shepherd: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true },
    accountNumber: { type: String, required: true, unique: true },
    bankName: { type: String, default: '' },
    accountName: { type: String, default: '' },
    customerCode: { type: String, default: '' },
    provider: { type: String, default: 'mock' }, // mock | paystack-test | paystack-live
    status: { type: String, enum: ['active', 'closed'], default: 'active' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const VirtualAccount =
  mongoose.models.VirtualAccount ?? mongoose.model('VirtualAccount', virtualAccountSchema);
