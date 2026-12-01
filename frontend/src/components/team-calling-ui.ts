const managerRoles = new Set(['master_admin', 'super_admin', 'area_sales_manager']);

export function canViewTeamCallingPerformance(roles: string[], hasReportPermission: boolean) {
  const normalized = roles.map(role => role.trim().toLowerCase());
  return hasReportPermission && normalized.some(role => managerRoles.has(role));
}
