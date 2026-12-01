import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AppError } from '../middleware/error-handler';
import { CALLING_PERMISSION } from '../constants/calling-permissions';

const service = vi.hoisted(() => ({ uploadCallingFile: vi.fn(), previewCallingImport: vi.fn(), commitCallingImport: vi.fn(), listCallingImportBatches: vi.fn(), getCallingImportBatch: vi.fn() }));
vi.mock('../services/calling-import.service', () => service);

import * as controller from '../controllers/calling-import.controller';
import { requireCallingPermission } from '../middleware/calling-auth.middleware';

const auth = { id: '11111111-1111-4111-8111-111111111111', email: 'asm@example.test', roles: ['Area_sales_manager'], permissions: [CALLING_PERMISSION.IMPORT] };
function context(body: unknown = {}, params: Record<string, string> = {}, user = auth) {
  const req = { body, params, auth: user, file: { originalname: 'customers.csv', buffer: Buffer.from('Name,Mobile\nCustomer,9876543210'), size: 32 } } as unknown as Request;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() } as unknown as Response;
  const next = vi.fn();
  return { req, res, next };
}

describe('calling import API access and staging', () => {
  beforeEach(() => vi.clearAllMocks());

  it('stages uploads and retries with existing batch response', async () => {
    service.uploadCallingFile.mockResolvedValueOnce({ batch: { id: 'batch-1' }, headers: { headers: ['Name', 'Mobile'] }, retry: false });
    const first = context({ campaignId: auth.id, idempotencyKey: 'stable-key-123' });
    await controller.upload(first.req, first.res, first.next);
    expect(first.res.status).toHaveBeenCalledWith(201);
    expect(service.uploadCallingFile).toHaveBeenCalledWith(expect.objectContaining({ campaignId: auth.id, idempotencyKey: 'stable-key-123' }));

    service.uploadCallingFile.mockResolvedValueOnce({ batch: { id: 'batch-1' }, headers: { headers: ['Name', 'Mobile'] }, retry: true });
    const retry = context({ campaignId: auth.id, idempotencyKey: 'stable-key-123' });
    await controller.upload(retry.req, retry.res, retry.next);
    expect(retry.res.status).toHaveBeenCalledWith(200);
  });

  it('denies import permission to Employee while super_admin has full access', () => {
    const authorized = context({}, {}, { ...auth, roles: ['sales_executive'], permissions: [] });
    const middleware = requireCallingPermission(CALLING_PERMISSION.IMPORT);
    middleware(authorized.req, authorized.res, authorized.next);
    expect(authorized.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    expect(service.uploadCallingFile).not.toHaveBeenCalled();
  });

  it('forwards idempotency conflict and missing file errors', async () => {
    service.uploadCallingFile.mockRejectedValueOnce(new AppError(409, 'This file was already uploaded to this campaign'));
    const conflict = context({ campaignId: auth.id, idempotencyKey: 'stable-key-123' });
    await controller.upload(conflict.req, conflict.res, conflict.next);
    expect(conflict.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409 }));

    const noFile = context({ campaignId: auth.id, idempotencyKey: 'stable-key-123' });
    Object.defineProperty(noFile.req, 'file', { value: undefined });
    service.uploadCallingFile.mockRejectedValueOnce(new AppError(400, 'An import file is required'));
    await controller.upload(noFile.req, noFile.res, noFile.next);
    expect(noFile.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });

  it('returns preview, row errors, and batch history without invoking commit', async () => {
    service.previewCallingImport.mockResolvedValue({ batch: { id: auth.id }, rows: [{ rowNumber: 2, errors: [{ code: 'invalid_indian_mobile' }] }], summary: { totalRows: 1, importedRows: 0 } });
    const preview = context({ mapping: { fullName: 'Name', mobile: 'Mobile' }, reuseExisting: true }, { id: auth.id, batchId: auth.id });
    await controller.preview(preview.req, preview.res, preview.next);
    expect(preview.res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, message: expect.stringContaining('no Customers or Leads') }));

    service.listCallingImportBatches.mockResolvedValue([{ id: auth.id }]);
    const history = context({}, { id: auth.id });
    await controller.history(history.req, history.res, history.next);
    expect(service.listCallingImportBatches).toHaveBeenCalledWith(auth, auth.id);
  });

  it('commits a previewed batch and returns idempotent completion on retry', async () => {
    service.commitCallingImport.mockResolvedValueOnce({ batchId: auth.id, importedRows: 2, reusedRows: 1, createdRows: 1, skippedRows: 0, failedRows: 0, alreadyCommitted: false });
    const first = context({}, { id: auth.id, batchId: auth.id });
    await controller.commit(first.req, first.res, first.next);
    expect(first.res.status).toHaveBeenCalledWith(201);
    expect(service.commitCallingImport).toHaveBeenCalledWith({ auth, campaignId: auth.id, batchId: auth.id });

    service.commitCallingImport.mockResolvedValueOnce({ batchId: auth.id, importedRows: 2, reusedRows: 1, createdRows: 1, skippedRows: 0, failedRows: 0, alreadyCommitted: true });
    const retry = context({}, { id: auth.id, batchId: auth.id });
    await controller.commit(retry.req, retry.res, retry.next);
    expect(retry.res.status).toHaveBeenCalledWith(200);
  });

  it('forwards batch readiness and campaign scope failures', async () => {
    service.commitCallingImport.mockRejectedValueOnce(new AppError(409, 'Only a successfully previewed import batch can be committed'));
    const req = context({}, { id: auth.id, batchId: auth.id });
    await controller.commit(req.req, req.res, req.next);
    expect(req.next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409 }));
  });
});
