export function canUserCall(userRoles: string[], storedPermissions: string[], permission: string): boolean {
  const organizationAdmin = userRoles.some(role => ['master_admin', 'super_admin'].includes(role.trim().toLowerCase()));
  return storedPermissions.includes(permission) || (organizationAdmin && permission.startsWith('calling.'));
}
