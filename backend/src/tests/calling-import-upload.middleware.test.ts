import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { singleCallingImportFile } from '../middleware/calling-import-upload.middleware';
import { parseCallingUpload } from '../services/calling-import-parser';

async function sendMultipart(fileName: string, fileBytes: Buffer) {
  const form = new FormData();
  const filePart = Uint8Array.from(fileBytes).buffer as ArrayBuffer;
  form.append('file', new Blob([filePart]), fileName);
  form.append('campaignId', 'f91b46ee-6c43-4eae-8772-223054cab95c');
  form.append('idempotencyKey', 'calling-upload-regression-1');
  const browserRequest = new Request('http://localhost/api/v1/calling/imports', { method: 'POST', body: form });
  const incoming = Readable.from([Buffer.from(await browserRequest.arrayBuffer())]) as Readable & Partial<Request>;
  incoming.headers = Object.fromEntries(browserRequest.headers.entries());
  incoming.headers['transfer-encoding'] = 'chunked';
  incoming.method = 'POST';
  incoming.body = {};
  await new Promise<void>((resolvePromise, reject) => {
    singleCallingImportFile(incoming as Request, {} as Response, error => error ? reject(error) : resolvePromise());
  });
  return incoming as Request;
}

describe('Calling import multipart middleware', () => {
  it('preserves the XLSX file bytes and parses the downloaded demo template', async () => {
    const expected = readFileSync(resolve(process.cwd(), '../frontend/public/templates/calling-import-template.xlsx'));
    const request = await sendMultipart('kuvik-calling-import-template.xlsx', expected);
    expect(request.file?.fieldname).toBe('file');
    expect(request.file?.originalname).toBe('kuvik-calling-import-template.xlsx');
    expect(request.file?.buffer.equals(expected)).toBe(true);
    expect(request.body).toMatchObject({ campaignId: 'f91b46ee-6c43-4eae-8772-223054cab95c', idempotencyKey: 'calling-upload-regression-1' });
    const parsed = await parseCallingUpload(request.file!.originalname, request.file!.buffer);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0][0]).toBe('DEMO Preview Row 1');
  }, 15000);

  it('preserves CSV content through the same multipart field', async () => {
    const csv = Buffer.from('Customer Name,Mobile\nDEMO CSV Row,1234567890\n', 'utf8');
    const request = await sendMultipart('calling-demo.csv', csv);
    expect(request.file?.fieldname).toBe('file');
    expect(request.file?.buffer.equals(csv)).toBe(true);
    await expect(parseCallingUpload(request.file!.originalname, request.file!.buffer)).resolves.toMatchObject({ headers: ['Customer Name', 'Mobile'], rows: [['DEMO CSV Row', '1234567890']] });
  });

  it('rejects empty, corrupt, or unsupported files without stripping file content', async () => {
    await expect(parseCallingUpload('empty.csv', Buffer.alloc(0))).rejects.toThrow(/required/i);
    await expect(parseCallingUpload('empty.xlsx', Buffer.alloc(0))).rejects.toThrow(/required/i);
    await expect(parseCallingUpload('corrupt.xlsx', Buffer.from('not an xlsx'))).rejects.toThrow(/valid XLSX/i);
    await expect(sendMultipart('unsupported.xls', Buffer.from('legacy'))).rejects.toThrow(/Only .xlsx and .csv/i);
  });
});
