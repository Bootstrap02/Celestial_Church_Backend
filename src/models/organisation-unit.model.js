import mongoose from 'mongoose';
import { UNIT_TYPES } from '../services/hierarchy.js';

const organisationUnitSchema = new mongoose.Schema(
  {
    type: { type: String, enum: UNIT_TYPES, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 150 },
    code: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
      maxlength: 30,
    },
    // One level up. A parish has exactly one archdiocese; the top level has none.
    parent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganisationUnit',
      default: null,
      index: true,
    },
    // Parishes only: the first month a payment is expected. Months from here with no payment are owed.
    billingStartPeriod: { type: String, match: /^\d{4}-(0[1-9]|1[0-2])$/, default: null },
    // Who the parish's head is, copied from the person who filled the form. Empty fields are never
    // overwritten, so manual edits survive another import.
    headName: { type: String, trim: true, maxlength: 150, default: '' },
    headPhone: { type: String, trim: true, maxlength: 40, default: '' },
    headEmail: { type: String, trim: true, lowercase: true, maxlength: 150, default: '' },
    headTitle: { type: String, trim: true, maxlength: 120, default: '' },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

export const OrganisationUnit =
  mongoose.models.OrganisationUnit ?? mongoose.model('OrganisationUnit', organisationUnitSchema);
