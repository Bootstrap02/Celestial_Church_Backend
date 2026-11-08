import mongoose from 'mongoose';
import { POSITIONS } from '../services/hierarchy.js';

// Who heads which unit, and when. History is kept: ending an appointment sets endDate, it never
// deletes the row, so old earnings can always be traced to who held the post at the time.
const appointmentSchema = new mongoose.Schema(
  {
    unit: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganisationUnit',
      required: true,
      index: true,
    },
    person: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true, index: true },
    position: { type: String, enum: POSITIONS, required: true },
    startDate: { type: Date, required: true, default: Date.now },
    endDate: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', required: true },
    endedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const Appointment =
  mongoose.models.Appointment ?? mongoose.model('Appointment', appointmentSchema);
