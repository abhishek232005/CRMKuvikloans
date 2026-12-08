import { describe, expect, it } from 'vitest';
import { chunkCallingAssignmentIds, loadAllCallingCustomerPages } from './calling-assignment-batches';
import { CALLING_ASSIGNMENT_CHUNK_SIZE } from './calling-row-range';

describe('Calling assignment transaction chunks', () => {
  it.each([1000, 5000, 10000, 20001])('preserves all %i customer IDs across bounded requests', total => {
    const ids = Array.from({ length: total }, (_, index) => `customer-${index + 1}`);
    const chunks = chunkCallingAssignmentIds(ids);
    expect(chunks.flat()).toEqual(ids);
    expect(chunks.every(chunk => chunk.length > 0 && chunk.length <= CALLING_ASSIGNMENT_CHUNK_SIZE)).toBe(true);
    expect(chunks.reduce((count, chunk) => count + chunk.length, 0)).toBe(total);
  });

  it('rejects invalid operational chunk sizes', () => {
    expect(() => chunkCallingAssignmentIds(['one'], 0)).toThrow(/positive safe integer/);
  });

  it.each([1000, 5000, 10000, 20001])('loads the complete %i-row campaign through bounded pages', async total => {
    const expected = Array.from({ length: total }, (_, index) => `customer-${index + 1}`);
    const offsets: number[] = [];
    const rows = await loadAllCallingCustomerPages(async (offset, limit) => {
      offsets.push(offset);
      return expected.slice(offset, offset + limit);
    }, 500);
    expect(rows).toEqual(expected);
    expect(offsets).toEqual(Array.from({ length: Math.floor(total / 500) + 1 }, (_, index) => index * 500));
  });
});
