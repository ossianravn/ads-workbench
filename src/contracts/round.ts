import { z } from 'zod';
import { RsaAssetLineSchema } from './campaign.ts';
import { IdSchema, RefSchema, RevisionSchema } from './common.ts';

/** Whether a search fits what the client sells. The host judges it; everything else in a round is counted. */
export const RoundJudgmentSchema = z.object({
  search: z.string().min(1).optional().describe('One search, exactly as listed.'),
  words: z.string().min(1).optional().describe('Words that settle every search containing them in this order, for example "til leje". A judgment of a single search, or of more words, wins over it.'),
  fits: z.boolean().describe('Would someone who searches this buy what the business profile says the client sells? A conversion does not make a search fit.'),
  reason: z.string().min(1).describe('One short sentence in the user\'s language. It is shown on the page.'),
  ad_group_id: z.string().regex(/^\d+$/).optional().describe('For a search that fits: the ad group with the same intention, when it is not the one that showed the ad.'),
}).strict().refine((j) => (j.search === undefined) !== (j.words === undefined), { message: 'Give either search or words.' });
export type RoundJudgment = z.infer<typeof RoundJudgmentSchema>;

/** An ad the host writes for an ad group the round asks about. */
export const NewAdSchema = z.object({
  ad_group_id: z.string().regex(/^\d+$/),
  angle: z.string().min(1).describe('What sets it apart from the other ads in the ad group: the offer, the proof, or the customer\'s question. A few words in the user\'s language.'),
  reason: z.string().min(1).describe('One short sentence in the user\'s language: what it builds on, such as a headline that does well or a search that brings customers.'),
  headlines: z.array(RsaAssetLineSchema).describe('3 to 15, at most 30 characters each. A claim needs the claim_ids of its proof in the profile.'),
  descriptions: z.array(RsaAssetLineSchema).describe('2 to 4, at most 90 characters each.'),
  final_url: z.string().url().optional().describe('Leave out to use the page the ad group\'s ads lead to today.'),
  path_1: z.string().optional(),
  path_2: z.string().optional(),
}).strict();
export type NewAd = z.infer<typeof NewAdSchema>;

export interface Figures {
  clicks: number;
  cost: number;
  conversions: number;
}

export interface RoundPlace {
  campaign_id: string;
  campaign: string;
  ad_group_id: string;
  ad_group: string;
}

/** One thing the round suggests. The id names what it is about, so the same suggestion has the same id in every round. */
export interface RoundChange {
  id: string;
  kind: 'add_exact' | 'add_phrase' | 'block_exact' | 'block_phrase' | 'pause_keyword' | 'new_ad' | 'swap_text';
  /** The search, keyword or ad text it is about. For a new ad, its angle. */
  text: string;
  /** The host's words. Empty where the figures are the reason. */
  reason: string;
  figures: Figures;
  /** Where it goes: one ad group for a keyword, every campaign that showed ads on it for a block. */
  places: RoundPlace[];
  /** The searches behind a phrase. */
  searches: string[];
  /** Pausing a keyword, or blocking something that has brought a conversion, is never part of "yes to all". */
  ask_first: boolean;
  /** For pause_keyword: the match type it has, and the narrower one that takes over, if any. */
  keyword?: { match_type: string; becomes: 'PHRASE' | 'EXACT' | null };
  /** A block that is only needed if a keyword is kept: the id of the suggestion to pause that keyword. */
  only_if_kept?: string;
  /** Set for a keyword from keyword research that no ad has been shown on. */
  monthly_searches?: number | null;
  /** For new_ad. The ad it replaces is paused by hand: Google Ads Editor cannot find an existing ad from a file. */
  ad?: Pick<NewAd, 'headlines' | 'descriptions' | 'path_1' | 'path_2'> & {
    final_url: string;
    replaces: { ad_id: string; why: 'clearly_worse' | 'weakest_after_four_weeks'; figures: Figures } | null;
    remarks: string[];
  };
  /** For swap_text: a text that does worse than the one it takes turns with, in several ads at once. */
  shared_text?: { field: 'HEADLINE' | 'DESCRIPTION'; position: string; ads: number; better: string };
}

const base = {
  workspace_id: IdSchema,
  request_id: IdSchema,
  keyword_datasets: z.array(IdSchema).optional().describe('Dataset ids of the keyword research that belongs to this account, to find good searches it does not show ads on. Remembered for later rounds.'),
};

export const AdsRoundInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    ...base,
    snapshot_id: IdSchema.describe('A snapshot of the round recipes for 28 whole days.'),
    profile_ref: RefSchema.describe('The business profile that says what the client sells.'),
  }).strict(),
  z.object({
    action: z.literal('judge'),
    ...base,
    round_ref: z.object({ id: IdSchema, revision: RevisionSchema }).strict(),
    judgments: z.array(RoundJudgmentSchema).default([]),
    new_ads: z.array(NewAdSchema).default([]),
    leave_out: z.array(z.string().min(1)).default([]).describe('Ids of suggestions that make no sense, for example a phrase of words that only happen to stand together.'),
  }).strict(),
]);
export type AdsRoundInput = z.infer<typeof AdsRoundInputSchema>;

/** The same input as one flat object, which is what the hosts can show; the union above is what is enforced. */
export const AdsRoundWireSchema = z.object({
  action: z.enum(['start', 'judge']),
  ...base,
  snapshot_id: IdSchema.optional().describe('start: a snapshot of the round recipes for 28 whole days (required).'),
  profile_ref: RefSchema.optional().describe('start: the business profile that says what the client sells (required).'),
  round_ref: z.object({ id: IdSchema, revision: RevisionSchema }).strict().optional().describe('judge: the round and the revision you read (required).'),
  judgments: z.array(RoundJudgmentSchema).optional().describe('judge: which searches fit what the client sells. Judge by what the person wants, never by the figures. Earlier rounds\' judgments are kept.'),
  new_ads: z.array(NewAdSchema).optional().describe('judge: ads for the ad groups in ads.to_write. They replace the ones you sent earlier for the same ad group.'),
  leave_out: z.array(z.string().min(1)).optional().describe('judge: ids of suggestions that make no sense. They are not suggested again.'),
}).strict();

export interface RoundBody {
  snapshot_id: string;
  profile_ref: { id: string; revision: number };
  previous_round_id: string | null;
  /** Every judgment so far, also from earlier rounds: what a client sells does not change from week to week. */
  judgments: RoundJudgment[];
  left_out: string[];
  keyword_datasets: string[];
  /** Ads the host wrote in this round. */
  new_ads: NewAd[];
  changes: RoundChange[];
}
