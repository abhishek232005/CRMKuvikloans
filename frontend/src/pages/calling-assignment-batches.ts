import { CALLING_ASSIGNMENT_CHUNK_SIZE } from './calling-row-range';

/** Split a potentially large selection into bounded, independently transactional API requests. */
export function chunkCallingAssignmentIds(ids: string[], chunkSize = CALLING_ASSIGNMENT_CHUNK_SIZE): string[][] {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new Error('Assignment chunk size must be a positive safe integer.');
  const chunks: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += chunkSize) chunks.push(ids.slice(offset, offset + chunkSize));
  return chunks;
}

/** Read the list through bounded API pages while preserving the full filtered campaign order for row ranges. */
export async function loadAllCallingCustomerPages<T>(fetchPage: (offset: number, limit: number) => Promise<T[]>, pageSize = 1000): Promise<T[]> {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new Error('Customer page size must be a positive safe integer.');
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchPage(offset, pageSize);
    if (page.length > pageSize) throw new Error('Customer list API returned more rows than the requested page size.');
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
