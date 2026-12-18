const CRM_EXPORT_ROLES = new Set(['super_admin', 'master_admin']);

export function canExportCrmRecords(roles: string[] | undefined) {
  return Boolean(roles?.some(role => CRM_EXPORT_ROLES.has(role.trim().toLowerCase())));
}
