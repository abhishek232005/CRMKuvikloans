import type { RequestHandler } from 'express';
import multer from 'multer';
import { extname } from 'node:path';
import { CALLING_IMPORT_MAX_BYTES } from '../services/calling-import-parser';
import { AppError } from './error-handler';

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CALLING_IMPORT_MAX_BYTES, files: 1, fields: 4, parts: 5 },
  fileFilter: (_req, file, callback) => {
    const extension = extname(file.originalname).toLowerCase();
    if (!['.xlsx', '.csv'].includes(extension)) return callback(new AppError(415, 'Only .xlsx and .csv files are supported'));
    callback(null, true);
  },
});

export function mapCallingUploadError(error: unknown): Error {
  const multerError = error as { code?: string };
  if (multerError.code === 'LIMIT_FILE_SIZE') return new AppError(413, 'Import file exceeds the 5 MB size limit');
  if (multerError.code === 'LIMIT_UNEXPECTED_FILE') return new AppError(400, 'Upload exactly one file using the file field');
  return error instanceof Error ? error : new AppError(400, 'File upload failed');
}

export const singleCallingImportFile: RequestHandler = (req, res, next) => {
  importUpload.single('file')(req, res, error => error ? next(mapCallingUploadError(error)) : next());
};
