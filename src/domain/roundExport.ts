import type { RoundChange, RoundPlace } from '../contracts/round.ts';
import { adTextCells, adTextHeaders, buildTsv } from './editorExport.ts';
import type { AnsweredChange } from './roundAnswers.ts';

export interface RoundFile {
  file_name: string;
  holds: 'keywords' | 'blocks' | 'ads' | 'bids';
  rows: number;
  content: Buffer;
  preview: string;
}

/** What a file cannot do, so the user does it in Google Ads or in Editor. */
export interface ManualStep {
  /** 'by_hand' is a change whose campaign or ad group has no known name, which a file would create anew. */
  kind: 'pause_ad' | 'swap_text' | 'by_hand';
  number: number;
  change: RoundChange;
}

const MATCH: Record<string, string> = { BROAD: 'Broad', PHRASE: 'Phrase', EXACT: 'Exact' };
const named = (p: RoundPlace, inAdGroup: boolean): boolean => p.campaign !== p.campaign_id && (!inAdGroup || p.ad_group !== p.ad_group_id);

/** The accepted changes as files for Google Ads Editor, and what is left to do by hand. */
export function roundFiles(answered: AnsweredChange[]): { files: RoundFile[]; by_hand: ManualStep[] } {
  const keywords: string[][] = [];
  const blocks: string[][] = [];
  const ads: string[][] = [];
  const bids: string[][] = [];
  const by_hand: ManualStep[] = [];
  for (const { number, change: c, state } of answered) {
    if (state !== 'accepted') continue;
    const at = c.places[0]!;
    if (c.kind === 'swap_text') by_hand.push({ kind: 'swap_text', number, change: c });
    else if (!c.places.every((p) => named(p, !c.kind.startsWith('block')))) by_hand.push({ kind: 'by_hand', number, change: c });
    else if (c.kind === 'add_exact' || c.kind === 'add_phrase') keywords.push([at.campaign, at.ad_group, c.text, c.kind === 'add_exact' ? 'Exact' : 'Phrase', 'Enabled']);
    else if (c.kind === 'block_exact' || c.kind === 'block_phrase') blocks.push(...c.places.map((p) => [p.campaign, c.text, c.kind === 'block_exact' ? 'Negative Exact' : 'Negative Phrase']));
    else if (c.kind === 'pause_keyword') {
      // Editor finds a keyword by its text and match type, so a new match type is a new row and the old one is paused.
      if (c.keyword!.becomes) keywords.push([at.campaign, at.ad_group, c.text, MATCH[c.keyword!.becomes]!, 'Enabled']);
      keywords.push([at.campaign, at.ad_group, c.text, MATCH[c.keyword!.match_type]!, 'Paused']);
    } else if (c.bid) bids.push([at.campaign, at.ad_group, c.text, MATCH[c.bid.match_type]!, c.bid.to.toFixed(2)]);
    else {
      ads.push([at.campaign, at.ad_group, 'Responsive search ad', ...adTextCells(c.ad!.headlines, c.ad!.descriptions), c.ad!.path_1 ?? '', c.ad!.path_2 ?? '', c.ad!.final_url, 'Enabled']);
      if (c.ad!.replaces) by_hand.push({ kind: 'pause_ad', number, change: c });
    }
  }
  const file = (file_name: string, holds: RoundFile['holds'], headers: string[], rows: string[][]): RoundFile[] => {
    const once = [...new Map(rows.map((r) => [r.join('\t'), r])).values()];
    if (once.length === 0) return [];
    const { buffer, preview } = buildTsv(headers, once);
    return [{ file_name, holds, rows: once.length, content: buffer, preview }];
  };
  return {
    files: [
      // No bid and no page: an empty cell in those columns could change what an existing keyword has.
      ...file('1-keywords.tsv', 'keywords', ['Campaign', 'Ad Group', 'Keyword', 'Criterion Type', 'Status'], keywords),
      ...file('2-negative-keywords.tsv', 'blocks', ['Campaign', 'Keyword', 'Criterion Type'], blocks),
      ...file('3-ads.tsv', 'ads', ['Campaign', 'Ad Group', 'Ad type', ...adTextHeaders(), 'Path 1', 'Path 2', 'Final URL', 'Status'], ads),
      // A file of its own with the bid as its only setting, so it changes nothing else on the keywords it finds.
      ...file('4-bids.tsv', 'bids', ['Campaign', 'Ad Group', 'Keyword', 'Criterion Type', 'Max CPC'], bids),
    ],
    by_hand,
  };
}
