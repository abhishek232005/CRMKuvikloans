import { hasCallingEmployeeRole, isCallingOrganizationAdmin } from './calling-rbac';
import type { AuthenticatedUser } from './auth.service';

export function callingCampaignMetricEmployeeId(auth: AuthenticatedUser): string | undefined {
  return !isCallingOrganizationAdmin(auth) && hasCallingEmployeeRole(auth) ? auth.id : undefined;
}
