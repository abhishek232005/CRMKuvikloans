export type CallingEmployeeOption = {
  id: string;
  firstName: string;
  lastName: string | null;
};

export const REQUIRED_CALLING_EMPLOYEES = ['Jyoti Mishra', 'Disha Sanwariya'] as const;

export function callingAssignmentEmployees<T extends CallingEmployeeOption>(employees: T[]) {
  const seenIds = new Set<string>();
  return employees.flatMap(employee => {
    if (!employee.id || seenIds.has(employee.id)) return [];
    seenIds.add(employee.id);

    const fullName = `${employee.firstName} ${employee.lastName ?? ''}`
      .replace(/\uFFFD/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!fullName || fullName.toLocaleLowerCase() === 'anil kumar') return [];
    return [{ ...employee, fullName }];
  });
}

export function missingRequiredCallingEmployees(employees: Array<{ fullName: string }>) {
  const available = new Set(employees.map(employee => employee.fullName.toLocaleLowerCase()));
  return REQUIRED_CALLING_EMPLOYEES.filter(name => !available.has(name.toLocaleLowerCase()));
}
