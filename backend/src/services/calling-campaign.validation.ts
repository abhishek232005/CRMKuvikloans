import { z } from 'zod';
import { CallingCampaignScope, CallingCampaignStatus } from '../entities/calling.enums';

const campaignInputShape = z.object({
  code: z.string().trim().min(2).max(100).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).optional().nullable(),
  loanType: z.string().trim().min(1).max(80),
  startsOn: z.string().date().optional().nullable(),
  endsOn: z.string().date().optional().nullable(),
  status: z.nativeEnum(CallingCampaignStatus).optional(),
  scopeType: z.nativeEnum(CallingCampaignScope).optional(),
  teamIds: z.array(z.string().uuid()).max(100).optional(),
});

function validateCampaignDates(data: { startsOn?: string | null; endsOn?: string | null; teamIds?: string[] }, ctx: z.RefinementCtx) {
  if (data.startsOn && data.endsOn && data.endsOn < data.startsOn) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endsOn'], message: 'End date must be on or after the start date' });
  if (data.teamIds && new Set(data.teamIds).size !== data.teamIds.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['teamIds'], message: 'A team can only be selected once' });
}

export const campaignInput = campaignInputShape.omit({ status: true }).strict().superRefine(validateCampaignDates);
// Campaign status changes go through the dedicated transition-checked endpoint.
// Allowing status on PUT used to bypass transition and scoped-Admin restrictions.
export const campaignUpdateInput = campaignInputShape.omit({ status: true }).partial().strict().superRefine(validateCampaignDates);
export type CampaignInput = z.infer<typeof campaignInput>;
