import { PassThrough } from 'node:stream';
import type { Response } from 'express';

export type CrmExcelColumn = { header: string; key: string; width: number; text?: boolean; date?: boolean };

/** Write XLSX rows incrementally to the HTTP response, keeping workbook memory bounded. */
export async function writeCrmExcelExport(
  response: Response,
  filename: string,
  worksheetName: string,
  columns: CrmExcelColumn[],
  rows: AsyncIterable<Record<string, unknown>>,
) {
  const ExcelJS = require('exceljs-hardened');
  const output = new PassThrough();
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: output, useStyles: true, useSharedStrings: false });
  const headers = columns.map(column => ({ header: column.header, key: column.key, width: column.width, style: column.text ? { numFmt: '@' } : column.date ? { numFmt: 'dd-mmm-yyyy' } : undefined }));
  let worksheet = workbook.addWorksheet(worksheetName);
  worksheet.columns = headers;
  worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF166534' } };
  worksheet.getRow(1).commit();
  response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  response.setHeader('Cache-Control', 'no-store');
  output.pipe(response);
  try {
    let sheetIndex = 1;
    let sheetRows = 0;
    for await (const record of rows) {
      if (sheetRows >= 1_048_575) {
        worksheet.commit();
        worksheet = workbook.addWorksheet(`${worksheetName} ${++sheetIndex}`);
        worksheet.columns = headers;
        worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF166534' } };
        worksheet.getRow(1).commit();
        sheetRows = 0;
      }
      const values: Record<string, unknown> = {};
      for (const column of columns) {
        const value = record[column.key];
        values[column.key] = value == null ? '' : column.text ? String(value) : column.date && value ? new Date(value as string | number | Date) : value;
      }
      worksheet.addRow(values).commit();
      sheetRows += 1;
    }
    worksheet.commit();
    await workbook.commit();
  } catch (error) {
    output.destroy(error as Error);
    throw error;
  }
}
