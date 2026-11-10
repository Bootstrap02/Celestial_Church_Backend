import mongoose from 'mongoose';

const personSchema = new mongoose.Schema(
  {
    firstName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    lastName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    middleName: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    phone: {
      type: String,
      trim: true,
      default: '',
    },
    gender: {
      type: String,
      enum: ['male', 'female', 'other', 'prefer-not-to-say'],
      default: 'prefer-not-to-say',
    },
    dateOfBirth: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'archived'],
      default: 'active',
    },
    // Where earnings are paid. The full number is never loaded unless asked for (payouts only);
    // everything else shows the last four digits.
    bankAccount: {
      type: new mongoose.Schema(
        {
          bankCode: { type: String, trim: true },
          bankName: { type: String, trim: true, default: '' },
          accountName: { type: String, trim: true },
          accountNumber: { type: String, select: false },
          last4: { type: String },
          // Set once the Accountant General has checked the details before the first payout.
          confirmedAt: { type: Date, default: null },
          // Paystack's code for this account; created once and reused. Cleared when the details change.
          recipientCode: { type: String, default: null },
          confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true, versionKey: false },
    toObject: { virtuals: true, versionKey: false },
  },
);

personSchema.virtual('fullName').get(function fullName() {
  return [this.firstName, this.middleName, this.lastName].filter(Boolean).join(' ');
});

export const Person = mongoose.models.Person || mongoose.model('Person', personSchema);
