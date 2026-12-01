export const CALLING_PERMISSION = {
  CAMPAIGNS_VIEW: 'calling.campaigns.view',
  CAMPAIGNS_MANAGE: 'calling.campaigns.manage',
  IMPORT: 'calling.import',
  ASSIGN: 'calling.assign',
  REASSIGN: 'calling.reassign',
  QUEUE_VIEW: 'calling.queue.view',
  ATTEMPTS_CREATE: 'calling.attempts.create',
  HISTORY_VIEW: 'calling.history.view',
  CALLBACKS_MANAGE: 'calling.callbacks.manage',
  REPORTS_VIEW: 'calling.reports.view',
  REPORTS_EXPORT: 'calling.reports.export',
  PROGRESS_MANAGE: 'calling.progress.manage',
} as const;

export type CallingPermission = (typeof CALLING_PERMISSION)[keyof typeof CALLING_PERMISSION];

const organizationPermissions = Object.values(CALLING_PERMISSION);

export const CALLING_ROLE_PERMISSIONS: Readonly<Record<string, readonly CallingPermission[]>> = {
  // The two CRM organization-admin roles have identical Calling permissions.
  super_admin: organizationPermissions,
  master_admin: organizationPermissions,
  area_sales_manager: [
    CALLING_PERMISSION.CAMPAIGNS_VIEW,
    CALLING_PERMISSION.ASSIGN,
    CALLING_PERMISSION.REASSIGN,
    CALLING_PERMISSION.HISTORY_VIEW,
    CALLING_PERMISSION.CALLBACKS_MANAGE,
    CALLING_PERMISSION.REPORTS_VIEW,
    CALLING_PERMISSION.REPORTS_EXPORT,
  ],
  sales_executive: [
    CALLING_PERMISSION.CAMPAIGNS_VIEW,
    CALLING_PERMISSION.QUEUE_VIEW,
    CALLING_PERMISSION.ATTEMPTS_CREATE,
    CALLING_PERMISSION.HISTORY_VIEW,
    CALLING_PERMISSION.CALLBACKS_MANAGE,
    CALLING_PERMISSION.PROGRESS_MANAGE,
  ],
};

export const normalizeRoleCode = (role: string) => role.trim().toLowerCase();
