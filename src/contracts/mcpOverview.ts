import { z } from 'zod';
import { IdSchema } from './common.ts';

const CampaignIdSchema = z.string().regex(/^\d+$/);

export const AdsOverviewInputSchema = z.object({
  workspace_id: IdSchema,
  request_id: IdSchema,
  snapshot_id: IdSchema.describe('A snapshot holding the overview_* recipes, and recent_changes for the change history.'),
  language: z.enum(['da', 'en']).describe('The language of the page: the one the user writes in.'),
  focus: z.object({
    channels: z.array(z.string().min(1)).optional().describe('Only these campaign types, as Google Ads names them: SEARCH, PERFORMANCE_MAX, DEMAND_GEN, DISPLAY, SHOPPING, VIDEO.'),
    name_contains: z.string().min(1).optional().describe('Only campaigns whose name contains this text.'),
    campaign_ids: z.array(CampaignIdSchema).optional().describe('Only these campaigns.'),
  }).strict().optional().describe('Leave out for the whole account.'),
  brand_campaign_ids: z.array(CampaignIdSchema).optional().describe('The campaigns that buy searches for the company\'s own name. Give it when the campaign names do not say so; it replaces the guess from the names.'),
  account_name: z.string().min(1).max(120).optional().describe('The name shown at the top of the page. Defaults to the account\'s own name.'),
  currency: z.string().regex(/^[A-Z]{3}$/).optional().describe('The account\'s currency, such as DKK or EUR. Only needed when the snapshot does not hold it.'),
  headline: z.string().min(1).max(140).optional().describe('Replaces the computed headline. Use only figures this tool returned.'),
  output_path: z.string().min(1).optional().describe('Also save the page here, for example to send it to someone.'),
}).strict();

export type AdsOverviewInput = z.infer<typeof AdsOverviewInputSchema>;
