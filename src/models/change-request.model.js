import mongoose from 'mongoose';
import {
  CHANGE_ACTIONS,
  CHANGE_RESOURCES,
  CHANGE_STATUSES,
} from '../services/change-request-rules.js';

const changeRequestSchema = new mongoose.Schema(
  {
    resource: { type: String, enum: Object.keys(CHANGE_RESOURCES), required: true, index: true },
    resourceId: { type: String, required: true },
    action: { type: String, enum: CHANGE_ACTIONS, required: true },
    // Exactly what the requester wants changed. Validated again when approved.
    payload: { type: mongoose.Schema.Types.Mixed, default: null },
    reason: { type: String, required: true, trim: true, maxlength: 1000 },
    status: { type: String, enum: CHANGE_STATUSES, default: 'pending', index: true },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserAccount',
      required: true,
      index: true,
    },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '', trim: true, maxlength: 1000 },
    // Set when approval succeeded in changing the record; failureReason when applying failed.
    appliedAt: { type: Date, default: null },
    failureReason: { type: String, default: '' },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const ChangeRequest =
  mongoose.models.ChangeRequest ?? mongoose.model('ChangeRequest', changeRequestSchema);
