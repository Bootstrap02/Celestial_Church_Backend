import { v2 as cloudinary } from 'cloudinary';
import { env } from '../../config/env.js';

const isConfigured = Boolean(
  env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET,
);

if (isConfigured) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

function requireConfiguration() {
  if (!isConfigured) throw new Error('Cloudinary is disabled: configure its backend credentials.');
}

export function getCloudinaryStatus() {
  return isConfigured ? 'enabled' : 'disabled';
}

export async function uploadDocument(filePath, options = {}) {
  requireConfiguration();
  return cloudinary.uploader.upload(filePath, {
    resource_type: 'raw',
    folder: 'documents',
    ...options,
  });
}

export async function uploadReceipt(filePath, options = {}) {
  requireConfiguration();
  return cloudinary.uploader.upload(filePath, {
    resource_type: 'image',
    folder: 'receipts',
    ...options,
  });
}

export async function uploadImage(filePath, options = {}) {
  requireConfiguration();
  return cloudinary.uploader.upload(filePath, {
    resource_type: 'image',
    folder: 'images',
    ...options,
  });
}

export async function deleteFile(publicId, resourceType = 'image') {
  requireConfiguration();
  return cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
}
