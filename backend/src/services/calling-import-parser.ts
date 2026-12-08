import { extname } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import type ExcelJS from 'exceljs-hardened';
import { AppError } from '../middleware/error-handler';

export const CALLING_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const CALLING_IMPORT_MAX_ROWS = 20000;
export const CALLING_IMPORT_MAX_COLUMNS = 32;
export const CALLING_IMPORT_MAX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
export const CALLING_IMPORT_MAX_ZIP_ENTRIES = 100;
export const CALLING_IMPORT_XLSX_PARSE_TIMEOUT_MS = 60000;
export const CALLING_IMPORT_XLSX_WORKER_MEMORY_MB = { oldGeneration: 512, youngGeneration: 64 } as const;
export const CALLING_IMPORT_XLSX_MAX_CONCURRENT_WORKERS = 1;
const CALLING_IMPORT_MAX_RANGE_CELLS = CALLING_IMPORT_MAX_ROWS * CALLING_IMPORT_MAX_COLUMNS;
let activeXlsxWorkers = 0;

export type ParsedCallingFile = { headers: string[]; rows: Array<Array<string | number | boolean | null>> };

export function parseCsvBuffer(buffer: Buffer): ParsedCallingFile {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = false;
      else cell += char;
      continue;
    }
    if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(cell); cell = '';
      if (row.some(value => value.trim() !== '')) rows.push(row);
      row = [];
      if (rows.length > CALLING_IMPORT_MAX_ROWS + 1) throw new AppError(413, `Import exceeds ${CALLING_IMPORT_MAX_ROWS} data rows`);
    } else cell += char;
  }
  if (quoted) throw new AppError(400, 'CSV contains an unclosed quoted field');
  if (cell.length || row.length) { row.push(cell); if (row.some(value => value.trim() !== '')) rows.push(row); }
  return validateTabularRows(rows);
}

function validateTabularRows(rows: Array<Array<string | number | boolean | null>>): ParsedCallingFile {
  if (!rows.length) throw new AppError(400, 'The uploaded file is empty');
  if (rows.length - 1 > CALLING_IMPORT_MAX_ROWS) throw new AppError(413, `Import exceeds ${CALLING_IMPORT_MAX_ROWS} data rows`);
  const headers = rows[0].map((value, index) => String(value ?? '').trim() || `Column ${index + 1}`);
  if (headers.length > CALLING_IMPORT_MAX_COLUMNS) throw new AppError(400, `Import supports at most ${CALLING_IMPORT_MAX_COLUMNS} columns`);
  const normalized = headers.map(value => value.toLowerCase());
  if (new Set(normalized).size !== normalized.length) throw new AppError(400, 'Column headers must be unique');
  const body = rows.slice(1).map(row => Array.from({ length: headers.length }, (_, index) => row[index] ?? null));
  return { headers, rows: body };
}

function inspectSafeXlsxZip(buffer: Buffer): Map<string, string> {
  const min = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= min; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new AppError(400, 'Invalid XLSX archive');
  const diskNumber = buffer.readUInt16LE(eocd + 4);
  const centralDisk = buffer.readUInt16LE(eocd + 6);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const diskEntryCount = buffer.readUInt16LE(eocd + 8);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  let cursor = buffer.readUInt32LE(eocd + 16);
  if (diskNumber !== 0 || centralDisk !== 0 || entryCount !== diskEntryCount || entryCount === 0xffff || centralSize === 0xffffffff || cursor === 0xffffffff || !entryCount || entryCount > CALLING_IMPORT_MAX_ZIP_ENTRIES || cursor + centralSize > eocd) throw new AppError(400, 'XLSX archive has invalid, split, ZIP64, or excessive ZIP entries');
  let uncompressed = 0;
  const xmlFiles = new Map<string, string>();
  for (let item = 0; item < entryCount; item++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) throw new AppError(400, 'XLSX archive contains an invalid ZIP directory');
    const flags = buffer.readUInt16LE(cursor + 8);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLength + extraLength + commentLength > buffer.length || localOffset + 30 > buffer.length || localOffset === 0xffffffff) throw new AppError(400, 'XLSX archive contains an invalid ZIP entry boundary');
    if (flags & 1) throw new AppError(400, 'Encrypted XLSX archives are not supported');
    if (name.startsWith('/') || name.split('/').includes('..')) throw new AppError(400, 'XLSX archive contains an unsafe path');
    if (/vbaProject\.bin$/i.test(name)) throw new AppError(400, 'Macro-enabled workbooks are not supported');
    uncompressed += uncompressedSize;
    if (uncompressed > CALLING_IMPORT_MAX_UNCOMPRESSED_BYTES) throw new AppError(413, 'XLSX uncompressed content exceeds the 25 MB safety limit');
    if (compressedSize === 0 && uncompressedSize > 0 || compressedSize > 0 && uncompressedSize / compressedSize > 100) throw new AppError(413, 'XLSX compression ratio exceeds the safety limit');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > buffer.length) throw new AppError(400, 'XLSX archive contains a truncated ZIP entry');
    const localName = buffer.toString('utf8', localOffset + 30, localOffset + 30 + localNameLength);
    const localMethod = buffer.readUInt16LE(localOffset + 8);
    if (localName !== name || localMethod !== buffer.readUInt16LE(cursor + 10)) throw new AppError(400, 'XLSX archive ZIP headers do not match');
    if (name.toLowerCase().endsWith('.xml') || name.toLowerCase().endsWith('.rels')) {
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      let content: Buffer;
      try {
        if (localMethod === 0) content = Buffer.from(compressed);
        else if (localMethod === 8) content = inflateRawSync(compressed, { maxOutputLength: Math.min(CALLING_IMPORT_MAX_UNCOMPRESSED_BYTES, uncompressedSize + 1) });
        else throw new Error('Unsupported compression method');
      } catch { throw new AppError(400, 'XLSX archive contains a malformed or unsupported compressed XML entry'); }
      if (content.length !== uncompressedSize) throw new AppError(400, 'XLSX archive ZIP size metadata does not match its content');
      xmlFiles.set(name, content.toString('utf8'));
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== buffer.readUInt32LE(eocd + 16) + centralSize) throw new AppError(400, 'XLSX archive central directory size is inconsistent');
  return xmlFiles;
}

function columnNumber(reference: string): number {
  const letters = reference.match(/^[A-Z]+/i)?.[0]?.toUpperCase();
  if (!letters) return 0;
  return [...letters].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0);
}

function assertRangeWithinImportLimits(rawRange: string, context: string) {
  let range = rawRange.trim();
  const bang = range.lastIndexOf('!');
  if (bang >= 0) {
    const sheetName = range.slice(0, bang).trim();
    if (!/^(?:'[^']*(?:''[^']*)*'|[A-Za-z_][\w .]*)$/.test(sheetName)) throw new AppError(400, 'XLSX contains unsupported ranges or extended workbook structures');
    range = range.slice(bang + 1);
  }
  range = range.replace(/\$/g, '').toUpperCase();
  const endpoints = range.split(':');
  if (endpoints.length < 1 || endpoints.length > 2) throw new AppError(400, 'XLSX contains unsupported ranges or extended workbook structures');
  const cell = (value: string) => {
    const match = value.match(/^([A-Z]{1,3})([1-9]\d*)$/);
    if (!match) return null;
    return { column: columnNumber(match[1]), row: Number(match[2]) };
  };
  const start = cell(endpoints[0]);
  const end = cell(endpoints[endpoints.length - 1]);
  if (start && end) {
    if (end.column < start.column || end.row < start.row || end.column > CALLING_IMPORT_MAX_COLUMNS || end.row > CALLING_IMPORT_MAX_ROWS + 1) {
      throw new AppError(413, `XLSX ${context} range exceeds the supported import dimensions`);
    }
    const area = (end.column - start.column + 1) * (end.row - start.row + 1);
    if (area > CALLING_IMPORT_MAX_RANGE_CELLS) throw new AppError(413, `XLSX ${context} ranges exceed the supported import area`);
    return area;
  }
  // Excel's standard print-title names can use whole-row or whole-column refs.
  const rows = range.match(/^(\d+):(\d+)$/);
  if (rows) {
    const first = Number(rows[1]); const last = Number(rows[2]);
    if (last < first || last > CALLING_IMPORT_MAX_ROWS + 1 || (last - first + 1) * 16384 > CALLING_IMPORT_MAX_RANGE_CELLS) throw new AppError(413, `XLSX ${context} range exceeds the supported import dimensions`);
    return (last - first + 1) * 16384;
  }
  const columns = range.match(/^([A-Z]{1,3}):([A-Z]{1,3})$/);
  if (columns) {
    const first = columnNumber(columns[1]); const last = columnNumber(columns[2]);
    if (last < first || last > CALLING_IMPORT_MAX_COLUMNS) throw new AppError(413, `XLSX ${context} range exceeds the supported import dimensions`);
    return (last - first + 1) * (CALLING_IMPORT_MAX_ROWS + 1);
  }
  throw new AppError(400, 'XLSX contains unsupported ranges or extended workbook structures');
}

function attribute(xmlAttributes: string, name: string) {
  return xmlAttributes.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'))?.[1] ?? '';
}

export function validateExtendedXlsxRanges(xmlFiles: Map<string, string>, workbookXml: string) {
  let definedNameCells = 0;
  const definedNames = [...workbookXml.matchAll(/<(?:\w+:)?definedName\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?definedName>/gi)];
  if (definedNames.length > 256) throw new AppError(400, 'XLSX contains too many defined names');
  for (const match of definedNames) {
    const name = attribute(match[1], 'name');
    if (!name || name.length > 255) throw new AppError(400, 'XLSX contains an invalid defined name');
    const formula = match[2].replace(/&apos;|&#39;/gi, "'").replace(/&quot;/gi, '"').trim();
    if (!formula || formula.length > 4096 || /\[[^\]]+\][^,]*!/.test(formula)) throw new AppError(400, 'XLSX contains an invalid or external defined range');
    const ranges = formula.split(',');
    if (ranges.length > 64) throw new AppError(400, 'XLSX contains too many defined ranges');
    // Names such as print areas are common, but Excel formulas in names are not
    // evaluated by this importer. Validate simple references while accepting
    // harmless custom names and formulas that do not expand worksheet parsing.
    for (const range of ranges) {
      const candidate = range.trim();
      const isSimpleReference = !/[()]/.test(candidate) && (candidate.includes('!') || candidate.includes(':') || /^\$?[A-Z]{1,3}\$?[1-9]\d*$/i.test(candidate));
      if (isSimpleReference) definedNameCells += assertRangeWithinImportLimits(candidate, 'defined-name');
    }
    if (definedNameCells > CALLING_IMPORT_MAX_RANGE_CELLS) throw new AppError(413, 'XLSX defined names exceed the supported import area');
  }

  for (const [name, xml] of xmlFiles) {
    if (!name.startsWith('xl/worksheets/') || !name.endsWith('.xml')) continue;
    let mergedCells = 0;
    for (const match of xml.matchAll(/<(?:\w+:)?mergeCell\b[^>]*\bref=["']([^"']+)["'][^>]*\/?\s*>/gi)) {
      mergedCells += assertRangeWithinImportLimits(match[1], 'merged-cell');
      if (mergedCells > CALLING_IMPORT_MAX_RANGE_CELLS) throw new AppError(413, 'XLSX merged ranges exceed the supported import area');
    }
    for (const match of xml.matchAll(/<(?:\w+:)?(?:dataValidation|conditionalFormatting)\b([^>]*)/gi)) {
      const sqref = attribute(match[1], 'sqref');
      if (!sqref) continue;
      const ranges = sqref.trim().split(/\s+/);
      if (ranges.length > 256) throw new AppError(400, 'XLSX contains too many validation or formatting ranges');
      let cells = 0;
      for (const range of ranges) cells += assertRangeWithinImportLimits(range, 'validation/formatting');
      if (cells > CALLING_IMPORT_MAX_RANGE_CELLS) throw new AppError(413, 'XLSX validation or formatting ranges exceed the supported import area');
    }
  }
}

function assertBoundedXlsxXml(xmlFiles: Map<string, string>) {
  const workbookXml = xmlFiles.get('xl/workbook.xml') ?? '';
  if (!workbookXml || /<!DOCTYPE|<!ENTITY/i.test(workbookXml)) throw new AppError(400, 'XLSX workbook metadata is missing or unsafe');
  validateExtendedXlsxRanges(xmlFiles, workbookXml);
  for (const [name, xml] of xmlFiles) {
    if (!name.startsWith('xl/worksheets/') || !name.endsWith('.xml')) continue;
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new AppError(400, 'XLSX worksheet contains unsafe XML declarations');
    for (const match of xml.matchAll(/<(?:\w+:)?row\b[^>]*\br=["'](\d+)["']/gi)) {
      if (Number(match[1]) > CALLING_IMPORT_MAX_ROWS + 1) throw new AppError(413, `XLSX worksheet exceeds ${CALLING_IMPORT_MAX_ROWS} data rows`);
    }
    for (const match of xml.matchAll(/<(?:\w+:)?c\b[^>]*\br=["']([A-Z]+)(\d+)["']/gi)) {
      if (columnNumber(match[1]) > CALLING_IMPORT_MAX_COLUMNS || Number(match[2]) > CALLING_IMPORT_MAX_ROWS + 1) throw new AppError(413, 'XLSX cell reference exceeds the supported row or column limits');
    }
    for (const match of xml.matchAll(/<(?:\w+:)?col\b[^>]*\bmax=["'](\d+)["']/gi)) {
      if (Number(match[1]) > CALLING_IMPORT_MAX_COLUMNS) throw new AppError(413, 'XLSX worksheet column range exceeds the supported limit');
    }
    for (const match of xml.matchAll(/<(?:\w+:)?dimension\b[^>]*\bref=["']([^"']+)["']/gi)) {
      const refs = match[1].split(':');
      const end = refs[refs.length - 1].match(/^([A-Z]+)(\d+)$/i);
      if (end && (columnNumber(end[1]) > CALLING_IMPORT_MAX_COLUMNS || Number(end[2]) > CALLING_IMPORT_MAX_ROWS + 1)) throw new AppError(413, 'XLSX worksheet dimensions exceed the supported limit');
    }
  }
}

export function runLimitedImportWorker<T>(source: string, data: Uint8Array, timeoutMs = CALLING_IMPORT_XLSX_PARSE_TIMEOUT_MS) {
  if (activeXlsxWorkers >= CALLING_IMPORT_XLSX_MAX_CONCURRENT_WORKERS) {
    return Promise.reject(new AppError(429, 'An XLSX import is already being processed. Retry this upload shortly.'));
  }
  activeXlsxWorkers++;
  let worker: Worker;
  try {
    worker = new Worker(source, {
      eval: true,
      workerData: data,
      // Node's --watch mode sends an internal { 'watch:require': ... } message
      // to inherited workers. This parser listens for its first message, so
      // inheriting the parent's watch loader can terminate parsing before the
      // workbook result arrives.
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: CALLING_IMPORT_XLSX_WORKER_MEMORY_MB.oldGeneration, maxYoungGenerationSizeMb: CALLING_IMPORT_XLSX_WORKER_MEMORY_MB.youngGeneration, stackSizeMb: 4 },
    });
  } catch (error) {
    activeXlsxWorkers--;
    return Promise.reject(error);
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let released = false;
    const release = () => { if (!released) { released = true; activeXlsxWorkers--; } };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().finally(() => { release(); reject(error); });
    };
    const timer = setTimeout(() => fail(new AppError(413, `XLSX parsing exceeded the ${Math.ceil(timeoutMs / 1000)} second safety limit`)), timeoutMs);
    worker.on('message', (message: T) => {
      // Node's --watch runner sends internal watch:require/watch:import messages
      // as the worker loads modules. They are not the parser result.
      if (message && typeof message === 'object' && Object.keys(message).length > 0 && Object.keys(message).every(key => key.startsWith('watch:'))) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().finally(() => { release(); resolve(message); });
    });
    worker.once('error', () => fail(new AppError(413, 'XLSX parser worker exceeded its safe resource limits')));
    worker.once('exit', code => {
      release();
      if (!settled) fail(new AppError(413, code !== 0 ? 'XLSX parser worker stopped unexpectedly' : 'XLSX parser exited before returning a result'));
    });
  });
}
async function parseXlsxInBoundedWorker(buffer: Buffer): Promise<ParsedCallingFile> {
  const workerSource = `
    const { parentPort, workerData } = require('node:worker_threads');
    const ExcelJS = require('exceljs-hardened');
    const bytes = Buffer.from(workerData);
    const valueOf = value => {
      if (value == null) return null;
      if (value instanceof Date) return value.toISOString();
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
      if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') return value.text;
      if (typeof value === 'object' && 'result' in value) return valueOf(value.result);
      return null;
    };
    (async () => {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(bytes, {
        ignoreNodes: ['drawing', 'legacyDrawing', 'picture', 'tableParts', 'mergeCells', 'dataValidations', 'conditionalFormatting', 'extLst'],
        maxEntryUncompressedSize: 25 * 1024 * 1024,
        maxTotalUncompressedSize: 25 * 1024 * 1024,
        maxMergeCells: ${CALLING_IMPORT_MAX_RANGE_CELLS},
        maxDataValidationCells: ${CALLING_IMPORT_MAX_RANGE_CELLS},
        maxDefinedNameCells: ${CALLING_IMPORT_MAX_RANGE_CELLS},
      });
      if (!workbook.worksheets.length) throw new Error('no worksheet');
      let populatedSheet;
      for (const worksheet of workbook.worksheets) {
        const rows = [];
        worksheet.eachRow({ includeEmpty: false }, row => {
          const values = Array.from({ length: worksheet.columnCount }, (_, index) => valueOf(row.getCell(index + 1).value));
          if (values.some(value => value !== null && (typeof value !== 'string' || value.trim() !== ''))) rows.push(values);
        });
        if (rows.length) {
          populatedSheet = { rows, rowCount: rows.length, columnCount: worksheet.columnCount };
          break;
        }
      }
      if (!populatedSheet) throw new Error('no populated worksheet');
      parentPort.postMessage(populatedSheet);
    })().catch(error => parentPort.postMessage({ error: String(error && error.message || 'parse error').slice(0, 160) }));
  `;
  const message = await runLimitedImportWorker<{ rows?: Array<Array<string | number | boolean | null>>; rowCount?: number; columnCount?: number; error?: string }>(workerSource, Uint8Array.from(buffer));
  if (message.error === 'no populated worksheet') throw new AppError(400, 'The uploaded file is empty');
  if (message.error) throw new AppError(400, 'Unable to parse XLSX workbook');
  if (!Array.isArray(message.rows)) throw new AppError(500, 'XLSX parser returned an invalid result');
  if ((message.rowCount ?? 0) > CALLING_IMPORT_MAX_ROWS + 1) throw new AppError(413, `Import exceeds ${CALLING_IMPORT_MAX_ROWS} data rows`);
  if ((message.columnCount ?? 0) > CALLING_IMPORT_MAX_COLUMNS) throw new AppError(400, `Import supports at most ${CALLING_IMPORT_MAX_COLUMNS} columns`);
  return validateTabularRows(message.rows ?? []);
}

export async function parseCallingUpload(fileName: string, buffer: Buffer): Promise<ParsedCallingFile> {
  if (!buffer.length) throw new AppError(400, 'An import file is required');
  if (buffer.length > CALLING_IMPORT_MAX_BYTES) throw new AppError(413, 'Import file exceeds the 5 MB size limit');
  const extension = extname(fileName).toLowerCase();
  if (extension === '.xls') throw new AppError(415, 'Legacy .xls files are not supported; save the workbook as .xlsx or .csv');
  if (extension === '.csv') return parseCsvBuffer(buffer);
  if (extension !== '.xlsx') throw new AppError(415, 'Only .xlsx and .csv import files are supported');
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new AppError(400, 'The uploaded file is not a valid XLSX workbook');
  const xmlFiles = inspectSafeXlsxZip(buffer);
  assertBoundedXlsxXml(xmlFiles);
  return parseXlsxInBoundedWorker(buffer);
}

