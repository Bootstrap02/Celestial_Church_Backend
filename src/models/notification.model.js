import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
  {
    account: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserAccount',
      required: true,
      index: true,
    },
    message: { type: String, required: true, maxlength: 500 },
    link: { type: String, default: '' },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, index: { expireAfterSeconds: 180 * 24 * 3600 } },
  },
  { toJSON: { versionKey: false } },
);

export const Notification =
  mongoose.models.Notification ?? mongoose.model('Notification', notificationSchema);
