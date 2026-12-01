/** Campaign team mappings must fit wholly inside a scoped manager's teams. */
export function campaignTeamsWithinScope(mappedTeamIds: string[], authorizedTeamIds: string[]): boolean {
  const authorized = new Set(authorizedTeamIds);
  return mappedTeamIds.length > 0 && mappedTeamIds.every(teamId => authorized.has(teamId));
}
