export function canRevokeLeadShare(userId: string | undefined, leadOwnerId: string | undefined, canShareLeads: boolean): boolean {
  return canShareLeads && Boolean(userId && leadOwnerId && userId === leadOwnerId);
}
