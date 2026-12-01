import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs-hardened';
import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CALLING_IMPORT_MAX_BYTES, CALLING_IMPORT_MAX_ROWS, CALLING_IMPORT_MAX_UNCOMPRESSED_BYTES, CALLING_IMPORT_XLSX_PARSE_TIMEOUT_MS, CALLING_IMPORT_XLSX_WORKER_MEMORY_MB, parseCallingUpload, parseCsvBuffer, runLimitedImportWorker, validateExtendedXlsxRanges } from '../services/calling-import-parser';

function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipXml(entries: Array<{ name: string; xml: string; declaredSize?: number }>) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const raw = Buffer.from(entry.xml);
    const compressed = deflateRawSync(raw);
    const declaredSize = entry.declaredSize ?? raw.length;
    const checksum = crc32(raw);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(8, 8);
    header.writeUInt32LE(checksum, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(declaredSize, 22); header.writeUInt16LE(name.length, 26);
    local.push(header, name, compressed);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(8, 10);
    directory.writeUInt32LE(checksum, 16); directory.writeUInt32LE(compressed.length, 20); directory.writeUInt32LE(declaredSize, 24); directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(offset, 42);
    central.push(directory, name);
    offset += header.length + name.length + compressed.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBytes, end]);
}

const minimalWorkbook = (sheetXml: string) => zipXml([
  { name: 'xl/workbook.xml', xml: '<workbook><sheets/></workbook>' },
  { name: 'xl/worksheets/sheet1.xml', xml: sheetXml },
]);

describe('calling import parser', () => {
  it('parses quoted CSV cells, UTF-8 BOM, and embedded commas', () => {
    const parsed = parseCsvBuffer(Buffer.from('\uFEFFCustomer Name,Mobile,Remarks\r\n"A, Customer",9876543210,"Asked, call later"\r\n', 'utf8'));
    expect(parsed.headers).toEqual(['Customer Name', 'Mobile', 'Remarks']);
    expect(parsed.rows).toEqual([['A, Customer', '9876543210', 'Asked, call later']]);
  });

  it('parses XLSX through the workbook reader', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customers');
    sheet.addRow(['Customer Name', 'Mobile']);
    sheet.addRow(['Sample Customer', '9876543210']);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await parseCallingUpload('customers.xlsx', bytes);
    expect(parsed.rows).toEqual([['Sample Customer', '9876543210']]);
  });

  it('parses the downloadable Calling import template and its synthetic preview rows', async () => {
    const bytes = readFileSync(resolve(process.cwd(), '../frontend/public/templates/calling-import-template.xlsx'));
    const parsed = await parseCallingUpload('calling-import-template.xlsx', bytes);
    expect(parsed.headers).toEqual(['Customer Name', 'Mobile', 'Email', 'City', 'State', 'Loan Type', 'Required Loan Amount', 'Employment Type', 'Monthly Income', 'Remarks']);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0][0]).toBe('DEMO Preview Row 1');
  });

  it('skips an empty first worksheet and imports the first populated worksheet', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Instructions');
    const data = workbook.addWorksheet('Customer Data');
    data.addRow(['Customer Name', 'Mobile']);
    data.addRow(['Synthetic Customer', '9876543210']);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await parseCallingUpload('multi-sheet-customers.xlsx', bytes);
    expect(parsed.headers).toEqual(['Customer Name', 'Mobile']);
    expect(parsed.rows).toEqual([['Synthetic Customer', '9876543210']]);
  });

  it('rejects a workbook when all worksheets are empty', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Empty one');
    workbook.addWorksheet('Empty two');
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    await expect(parseCallingUpload('empty-workbook.xlsx', bytes)).rejects.toThrow(/uploaded file is empty/i);
  });

  it('parses ordinary Excel workbooks with bounded print areas, merged cells, validation, and formatting', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customers');
    sheet.addRow(['Customer Name', 'Mobile']);
    sheet.addRow(['Sample Customer', '9876543210']);
    sheet.mergeCells('C1:D1');
    sheet.getCell('B2').dataValidation = { type: 'list', formulae: ['"Connected,Not connected"'] };
    sheet.addConditionalFormatting({ ref: 'B2:B2', rules: [{ type: 'expression', priority: 1, formulae: ['B2<>""'], style: { font: { bold: true } } }] });
    sheet.pageSetup.printArea = 'A1:D2';
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await parseCallingUpload('formatted-customers.xlsx', bytes);
    expect(parsed.headers.slice(0, 2)).toEqual(['Customer Name', 'Mobile']);
    expect(parsed.rows[0].slice(0, 2)).toEqual(['Sample Customer', '9876543210']);
  });

  it('rejects legacy XLS and malformed workbook files', async () => {
    await expect(parseCallingUpload('legacy.xls', Buffer.from('data'))).rejects.toThrow(/Legacy .xls/);
    await expect(parseCallingUpload('bad.xlsx', Buffer.from('not a zip'))).rejects.toThrow(/valid XLSX/);
  });

  it('rejects a huge declared worksheet dimension before calling ExcelJS', async () => {
    const bytes = minimalWorkbook('<worksheet><dimension ref="A1:XFD1048576"/><sheetData/></worksheet>');
    await expect(parseCallingUpload('huge-dimensions.xlsx', bytes)).rejects.toThrow(/dimensions exceed|reference exceeds/);
  });

  it('rejects attacker-controlled row, column, merge, and oversized defined-name ranges', async () => {
    await expect(parseCallingUpload('huge-row.xlsx', minimalWorkbook('<worksheet><sheetData><row r="2147483647"/></sheetData></worksheet>'))).rejects.toThrow(/exceeds/);
    await expect(parseCallingUpload('huge-column.xlsx', minimalWorkbook('<worksheet><cols><col min="1" max="16384"/></cols><sheetData/></worksheet>'))).rejects.toThrow(/column range/);
    await expect(parseCallingUpload('merged-range.xlsx', minimalWorkbook('<worksheet><mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells></worksheet>'))).rejects.toThrow(/unsupported ranges|range exceeds/);
    const oversizedName = '<workbook><definedNames><definedName name="HugeCustomerRange">Customers!$A$1:$XFD$1048576</definedName></definedNames></workbook>';
    expect(() => validateExtendedXlsxRanges(new Map(), oversizedName)).toThrow(/range exceeds|supported import area/);
  });

  it('accepts ordinary custom defined names with bounded worksheet references', () => {
    const workbookXml = '<workbook><definedNames><definedName name="CustomerImportRows">Customers!$A$1:$B$2</definedName></definedNames></workbook>';
    expect(() => validateExtendedXlsxRanges(new Map(), workbookXml)).not.toThrow();
  });

  it('rejects external workbook references in defined names', () => {
    const workbookXml = '<workbook><definedNames><definedName name="ExternalRows">[OtherWorkbook.xlsx]Customers!$A$1:$B$2</definedName></definedNames></workbook>';
    expect(() => validateExtendedXlsxRanges(new Map(), workbookXml)).toThrow(/external defined range/);
  });

  it('rejects malicious ZIP expansion metadata and malformed compressed XML', async () => {
    const zipBomb = zipXml([{ name: 'xl/workbook.xml', xml: '<workbook/>', declaredSize: CALLING_IMPORT_MAX_UNCOMPRESSED_BYTES + 1 }]);
    await expect(parseCallingUpload('zip-bomb.xlsx', zipBomb)).rejects.toThrow(/uncompressed content|compression ratio/);
    const malformed = zipXml([{ name: 'xl/workbook.xml', xml: '<workbook/>' }]);
    malformed[31] ^= 0xff;
    await expect(parseCallingUpload('malformed.xlsx', malformed)).rejects.toThrow(/ZIP headers|malformed|size metadata/);
  });

  it('enforces parser worker timeout and configured heap limits', async () => {
    expect(CALLING_IMPORT_XLSX_PARSE_TIMEOUT_MS).toBe(5000);
    expect(CALLING_IMPORT_XLSX_WORKER_MEMORY_MB).toEqual({ oldGeneration: 128, youngGeneration: 32 });
    await expect(runLimitedImportWorker('while (true) {}', new Uint8Array(), 100)).rejects.toThrow(/safety limit/);
    await expect(runLimitedImportWorker('const a=[]; while (true) a.push(new Array(10000).fill("x"));', new Uint8Array(), 5000)).rejects.toThrow(/resource limits|stopped unexpectedly/);
  }, 10000);

  it('rejects files over the byte limit and CSVs over the row limit', async () => {
    await expect(parseCallingUpload('large.csv', Buffer.alloc(CALLING_IMPORT_MAX_BYTES + 1, 65))).rejects.toThrow(/5 MB/);
    const largeCsv = Buffer.from(`Name,Mobile\n${Array.from({ length: CALLING_IMPORT_MAX_ROWS + 1 }, (_, index) => `Customer ${index},9876543210`).join('\n')}`);
    expect(() => parseCsvBuffer(largeCsv)).toThrow(/5000 data rows/);
  });
});
