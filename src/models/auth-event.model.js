import mongoose from 'mongoose';

// Failed sign-ins and password-reset activity, so repeated guessing can be noticed. Never holds a
// password or a code. Entries are removed after a year.
const authEventSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      required: true,
      enum: [
        'login-failed',
        'login-blocked',
        'reset-requested',
        'reset-code-wrong',
        'reset-code-locked',
        'reset-completed',
        'password-changed',
        'password-reset-by-admin',
      ],
      index: true,
    },
    email: { type: String, default: '' },
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now, index: { expireAfterSeconds: 365 * 24 * 3600 } },
  },
  { toJSON: { versionKey: false } },
);

export const AuthEvent = mongoose.models.AuthEvent ?? mongoose.model('AuthEvent', authEventSchema);
