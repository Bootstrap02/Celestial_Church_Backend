import mongoose from 'mongoose';

// Append-only. Entries are never edited or deleted by the application.
const auditLogSchema = new mongoose.Schema(
  {
    domain: { type: String, enum: ['user', 'finance'], required: true, index: true },
    resource: { type: String, required: true, index: true },
    action: { type: String, required: true },
    resourceId: { type: String, default: null, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAccount', default: null },
    actorEmail: { type: String, default: null },
    actorRoles: { type: [String], default: [] },
    changedFields: { type: [String], default: [] },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    requestId: { type: String, default: null },
    ip: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: { versionKey: false } },
);

const blocked = () => {
  throw new Error('Audit entries cannot be changed or deleted.');
};
for (const hook of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'findOneAndReplace',
  'replaceOne',
]) {
  auditLogSchema.pre(hook, blocked);
}
auditLogSchema.pre('save', function onSave() {
  if (!this.isNew) blocked();
});

export const AuditLog = mongoose.models.AuditLog ?? mongoose.model('AuditLog', auditLogSchema);
