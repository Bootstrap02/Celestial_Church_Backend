import mongoose from 'mongoose';
import { ROUNDING_MODES } from '../utils/money.js';

// Append-only: a rule is never edited. A change is a new rule with a later effectiveFrom.
const financialRuleSchema = new mongoose.Schema(
  {
    effectiveFrom: { type: Date, required: true, index: true },
    submissionRateBp: { type: Number, required: true, min: 1, max: 10000 },
    rounding: { type: String, enum: ROUNDING_MODES, default: 'half-up' },
    levels: {
      type: [
        {
          _id: false,
          key: { type: String, required: true },
          rateBp: { type: Number, required: true, min: 0, max: 10000 },
        },
      ],
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
      index: true,
    },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    proposedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const FinancialRule =
  mongoose.models.FinancialRule ?? mongoose.model('FinancialRule', financialRuleSchema);
