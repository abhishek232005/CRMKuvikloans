import { describe, expect, it } from 'vitest';
import { campaignTeamsWithinScope } from '../services/calling-team-scope';

describe('ASM campaign team scope', () => {
  it('allows a campaign whose every team is managed by the ASM', () => {
    expect(campaignTeamsWithinScope(['team-a', 'team-b'], ['team-a', 'team-b', 'team-c'])).toBe(true);
  });

  it('denies a campaign with any team outside the ASM scope', () => {
    expect(campaignTeamsWithinScope(['team-a', 'team-secret'], ['team-a'])).toBe(false);
  });

  it('denies a campaign without an explicit team mapping', () => {
    expect(campaignTeamsWithinScope([], ['team-a'])).toBe(false);
  });
});
