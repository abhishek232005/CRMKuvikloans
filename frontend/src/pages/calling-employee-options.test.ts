import { describe, expect, it } from 'vitest';
import { callingAssignmentEmployees, canUseCallingEmployeeQueue, missingRequiredCallingEmployees } from './calling-employee-options';

describe('Calling assignment employee options', () => {
  it('recognizes existing Calling employee roles and excludes managers/admins without employee roles', () => {
    expect(canUseCallingEmployeeQueue(['sales_executive'])).toBe(true);
    expect(canUseCallingEmployeeQueue(['Operation_manager'])).toBe(true);
    expect(canUseCallingEmployeeQueue(['Channel_operation_oanager'])).toBe(true);
    expect(canUseCallingEmployeeQueue(['channel_operation_manager'])).toBe(false);
    expect(canUseCallingEmployeeQueue(['area_sales_manager'])).toBe(false);
    expect(canUseCallingEmployeeQueue(['super_admin'])).toBe(false);
  });

  it('shows clean full names once per employee while preserving employee IDs', () => {
    const employees = [
      { id: 'anil-id', firstName: 'Anil', lastName: 'Kumar', teamName: 'Other Team' },
      { id: 'jyoti-id', firstName: 'Jyoti', lastName: 'Mishra', teamName: 'Radha Koli Team' },
      { id: 'deepanshi-id', firstName: 'Deepanshi', lastName: 'Reniwal', teamName: 'Pankaj Kumawat Team' },
      { id: 'divya-id', firstName: 'Divya', lastName: 'Nawal', teamName: null },
      { id: 'fardeen-id', firstName: 'Fardeen', lastName: 'Khan', teamName: null },
      { id: 'sahil-id', firstName: 'Sahil', lastName: 'Sain', teamName: null },
      { id: 'tamanna-id', firstName: 'Tamanna', lastName: 'Ojwani', teamName: null },
      { id: 'disha-id', firstName: 'Disha', lastName: 'Sanwariya', teamName: null },
      { id: 'jyoti-id', firstName: 'Jyoti', lastName: 'Mishra', teamName: 'duplicate API row' },
    ];

    const options = callingAssignmentEmployees(employees);
    expect(options.map(({ id, fullName }) => [id, fullName])).toEqual([
      ['jyoti-id', 'Jyoti Mishra'],
      ['deepanshi-id', 'Deepanshi Reniwal'],
      ['divya-id', 'Divya Nawal'],
      ['fardeen-id', 'Fardeen Khan'],
      ['sahil-id', 'Sahil Sain'],
      ['tamanna-id', 'Tamanna Ojwani'],
      ['disha-id', 'Disha Sanwariya'],
    ]);
    expect(options[0].id).toBe('jyoti-id');
    expect(options.some(option => option.fullName.includes('\uFFFD'))).toBe(false);
    expect(options.some(option => option.fullName === 'Anil Kumar')).toBe(false);
  });

  it('reports requested employees missing from the authorized active employee response', () => {
    expect(missingRequiredCallingEmployees([{ fullName: 'Jyoti Mishra' }])).toEqual(['Disha Sanwariya']);
    expect(missingRequiredCallingEmployees([{ fullName: 'Jyoti Mishra' }, { fullName: 'Disha Sanwariya' }])).toEqual([]);
  });
});
