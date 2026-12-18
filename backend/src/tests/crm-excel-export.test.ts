import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs-hardened';
import { writeCrmExcelExport } from '../services/crm-excel-export';

async function* rows() {
  yield { mobile: '001234567890', createdAt: new Date('2026-05-06T00:00:00Z'), name: 'First' };
  yield { mobile: '+919876543210', createdAt: new Date('2026-07-08T00:00:00Z'), name: 'Second' };
}

describe('streamed CRM Excel export', () => {
  it('preserves mobile values as text and date values as Excel dates', async () => {
    const response = new PassThrough() as PassThrough & { setHeader: ReturnType<typeof vi.fn> };
    response.setHeader = vi.fn();
    const chunks: Buffer[] = [];
    response.on('data', chunk => chunks.push(Buffer.from(chunk)));
    const finished = new Promise<void>((resolve, reject) => { response.on('end', resolve); response.on('error', reject); });
    await writeCrmExcelExport(response as never, 'Customers_Export.xlsx', 'Customers', [
      { header: 'Mobile', key: 'mobile', width: 20, text: true },
      { header: 'Created', key: 'createdAt', width: 18, date: true },
      { header: 'Name', key: 'name', width: 20 },
    ], rows());
    await finished;
    expect(response.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename="Customers_Export.xlsx"');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as never);
    const sheet = workbook.getWorksheet('Customers')!;
    expect(sheet.getCell('A2').value).toBe('001234567890');
    expect(sheet.getCell('A3').value).toBe('+919876543210');
    expect(sheet.getCell('B2').value).toBeInstanceOf(Date);
    expect(sheet.getCell('C3').value).toBe('Second');
  }, 15000);
});
