import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const services = vi.hoisted(() => ({ listCallingManageableTeams: vi.fn() }));
vi.mock('../services/calling-access.service', () => services);
vi.mock('../services/calling-campaign.service', () => ({ ...services }));

import * as controller from '../controllers/calling-campaign.controller';

const auth = { id: '11111111-1111-4111-8111-111111111111', email: 'master@example.test', roles: ['master_admin'], permissions: ['calling.campaigns.manage'] };
const campaignId = '22222222-2222-4222-8222-222222222222';
function context(params: Record<string, string> = {}) {
  const req = { auth, params } as unknown as Request;
  const res = { json: vi.fn().mockReturnThis() } as unknown as Response;
  return { req, res, next: vi.fn() };
}

describe('Calling campaign management directory APIs', () => {
  beforeEach(() => vi.clearAllMocks());
  it('returns the organization-admin team directory', async () => {
    services.listCallingManageableTeams.mockResolvedValue([{ id: campaignId, name: 'Authorized' }]);
    const teams = context(); await controller.teamsForManagement(teams.req, teams.res, teams.next);
    expect(services.listCallingManageableTeams).toHaveBeenCalledWith(auth);
    expect(teams.res.json).toHaveBeenCalledWith({ success: true, data: [{ id: campaignId, name: 'Authorized' }] });
  });
});
