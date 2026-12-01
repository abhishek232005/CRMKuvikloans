import type { RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/error-handler';
import { commitCallingImport, getCallingImportBatch, listCallingImportBatches, previewCallingImport, uploadCallingFile } from '../services/calling-import.service';

const uuid = z.string().uuid();
const uploadInput = z.object({ campaignId: uuid, idempotencyKey: z.string().trim().min(8).max(100) });

export const upload: RequestHandler = async (req, res, next) => {
  try {
    const { campaignId, idempotencyKey } = uploadInput.parse(req.body);
    const result = await uploadCallingFile({ auth: req.auth!, campaignId, idempotencyKey, file: req.file });
    res.status(result.retry ? 200 : 201).json({ success: true, message: result.retry ? 'Existing import batch returned for retry' : 'File uploaded and staged securely', data: result });
  } catch (error) { next(error); }
};

export const preview: RequestHandler = async (req, res, next) => {
  try {
    const campaignId = uuid.parse(req.params.id);
    const batchId = uuid.parse(req.params.batchId);
    const input = z.object({ mapping: z.record(z.string(), z.string()), reuseExisting: z.boolean().default(false), excludedRowNumbers: z.array(z.number().int().positive()).max(100000).optional() }).parse(req.body);
    const data = await previewCallingImport({ auth: req.auth!, campaignId, batchId, mapping: input.mapping, reuseExisting: input.reuseExisting, excludedRowNumbers: input.excludedRowNumbers });
    res.json({ success: true, message: 'Import validation preview ready; no Customers or Leads were created', data });
  } catch (error) { next(error); }
};

export const commit: RequestHandler = async (req, res, next) => {
  try {
    const campaignId = uuid.parse(req.params.id);
    const batchId = uuid.parse(req.params.batchId);
    const data = await commitCallingImport({ auth: req.auth!, campaignId, batchId });
    res.status(data.alreadyCommitted ? 200 : 201).json({ success: true, message: data.alreadyCommitted ? 'Import batch was already committed' : 'Validated import committed successfully', data });
  } catch (error) { next(error); }
};

export const history: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await listCallingImportBatches(req.auth!, uuid.parse(req.params.id)) }); }
  catch (error) { next(error); }
};

export const batchDetails: RequestHandler = async (req, res, next) => {
  try { res.json({ success: true, data: await getCallingImportBatch(req.auth!, uuid.parse(req.params.id), uuid.parse(req.params.batchId)) }); }
  catch (error) { next(error); }
};

export function mapCallingUploadError(error: unknown): Error {
  const multerError = error as { code?: string };
  if (multerError.code === 'LIMIT_FILE_SIZE') return new AppError(413, 'Import file exceeds the 5 MB size limit');
  if (multerError.code === 'LIMIT_UNEXPECTED_FILE') return new AppError(400, 'Upload exactly one file using the file field');
  return error instanceof Error ? error : new AppError(400, 'File upload failed');
}

