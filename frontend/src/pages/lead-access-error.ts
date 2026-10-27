export const revokedLeadAccessMessage = 'Access Denied: You no longer have access to this Lead because the Lead owner has revoked sharing permission. Please contact the Lead owner or your administrator if you need access.';

export function isRevokedLeadAccessError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const response = (error as { response?: { status?: unknown; data?: { errors?: { code?: unknown } } } }).response;
  return response?.status === 403 && response.data?.errors?.code === 'LEAD_SHARING_REVOKED';
}
