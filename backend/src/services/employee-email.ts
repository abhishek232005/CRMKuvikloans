const legacyAliases: Record<string, string> = {
  'anil@gmail.com': 'anil@kuvikloans.com',
  'fardeen@gamil.com': 'fardeen@kuvikloans.com',
  'jyoti@gmail.com': 'jyoti@kuvikloans.com',
  'divya@gmail.com': 'divya@kuvikloans.com',
  'tamnnaojwani@gmail.com': 'tamnnaojwani@kuvikloans.com',
};

/** Try the entered address first, then its canonical account address. */
export function employeeLoginEmailCandidates(email: string): string[] {
  const normalized = email.trim().toLowerCase();
  const canonical = legacyAliases[normalized];
  const legacy = legacyEmployeeEmail(normalized);
  return canonical ? [normalized, canonical] : legacy ? [normalized, legacy] : [normalized];
}

/** Legacy seed address for an employee, used to avoid duplicate seed accounts. */
export function legacyEmployeeEmail(canonicalEmail: string): string | undefined {
  const canonical = canonicalEmail.trim().toLowerCase();
  return Object.entries(legacyAliases).find(([, target]) => target === canonical)?.[0];
}
