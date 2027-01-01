import { mongoose } from '../config/database.js';

/**
 * "I forgot my password" asks, from everyone except the Pastor and the Director of Admin. One open ask
 * per account; it is closed when the Pastor or the Director resets that account's password.
 */
const passwordRequestSchema = new mongoose.Schema(
  {
    account: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true, index: true },
    email: { type: String, required: true },
    status: { type: String, enum: ['open', 'done'], default: 'open', index: true },
    askedAt: { type: Date, default: Date.now },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    handledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const PasswordRequest =
  mongoose.models.PasswordRequest ?? mongoose.model('PasswordRequest', passwordRequestSchema);
