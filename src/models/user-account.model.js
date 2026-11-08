import mongoose from 'mongoose';
import { USER_ACCOUNT_ROLES } from '../services/role-permissions.js';

const refreshSessionSchema = new mongoose.Schema(
  {
    // SHA-256 of the refresh token. The token itself is never stored.
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, default: Date.now },
    userAgent: { type: String, default: '', maxlength: 300 },
  },
  { _id: false },
);

const userAccountSchema = new mongoose.Schema(
  {
    person: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Person',
      required: true,
      unique: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
      unique: true,
    },
    passwordHash: {
      type: String,
      required: true,
    },
    // Permissions are derived from the role at request time (see role-permissions.js).
    // The stored copy is informational and may lag behind the role matrix.
    role: {
      type: String,
      // Legacy 'central-admin' is accepted on read; new writes use the current role names.
      enum: [...USER_ACCOUNT_ROLES, 'central-admin'],
      default: 'parish-priest',
    },
    // Every role the person holds (primary role first). `role` mirrors roles[0] for older code.
    roles: {
      type: [{ type: String, enum: [...USER_ACCOUNT_ROLES, 'central-admin'] }],
      default: undefined,
    },
    permissions: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'suspended'],
      default: 'active',
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    // One entry per signed-in device. Rotated on every refresh; reuse of an old token
    // revokes every session.
    refreshSessions: {
      type: [refreshSessionSchema],
      default: [],
    },
    passwordResetTokenHash: {
      type: String,
      default: null,
      index: true,
    },
    passwordResetExpiresAt: {
      type: Date,
      default: null,
    },
    // Reset by emailed code: wrong tries are counted, and after the code is accepted the hash above
    // is replaced by a one-time token for the "choose a new password" step.
    passwordResetAttempts: { type: Number, default: 0 },
    passwordResetSentAt: { type: Date, default: null },
    passwordResetVerified: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: {
      versionKey: false,
      transform(_document, returned) {
        delete returned.passwordHash;
        delete returned.refreshSessions;
        delete returned.passwordResetTokenHash;
        delete returned.passwordResetExpiresAt;
        delete returned.passwordResetAttempts;
        delete returned.passwordResetSentAt;
        delete returned.passwordResetVerified;
        return returned;
      },
    },
    toObject: { versionKey: false },
  },
);

export const UserAccount =
  mongoose.models.UserAccount || mongoose.model('UserAccount', userAccountSchema);
