import mongoose from 'mongoose';

const shepherdSchema = new mongoose.Schema(
  {
    person: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Person',
      required: true,
      unique: true,
      index: true,
    },
    shepherdNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
      index: true,
    },
    appointment: {
      type: String,
      enum: ['member', 'assistant', 'priest', 'superintendent', 'regional-head'],
      default: 'member',
    },
    currentParish: {
      type: String,
      trim: true,
      default: '',
    },
    status: {
      type: String,
      enum: ['active', 'transfer', 'retired', 'suspended'],
      default: 'active',
    },
    serviceHistory: [
      {
        title: { type: String, required: true, trim: true },
        startDate: { type: Date, default: null },
        endDate: { type: Date, default: null },
        notes: { type: String, trim: true, default: '' },
      },
    ],
    appointmentHistory: [
      {
        appointment: {
          type: String,
          enum: ['member', 'assistant', 'priest', 'superintendent', 'regional-head'],
          required: true,
        },
        currentParish: { type: String, trim: true, default: '' },
        status: {
          type: String,
          enum: ['active', 'transfer', 'retired', 'suspended'],
          required: true,
        },
        effectiveAt: { type: Date, required: true },
        endedAt: { type: Date, default: null },
      },
    ],
  },
  {
    timestamps: true,
    toJSON: { versionKey: false },
    toObject: { versionKey: false },
  },
);

export const Shepherd = mongoose.models.Shepherd || mongoose.model('Shepherd', shepherdSchema);
