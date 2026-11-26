import { CAMPAIGN_TEMPLATES } from '@ox-portal/shared';

/**
 * Campaigns are stored under a short permanent ID ("win-back-2026-12"). People see a name made from
 * it: the template's title when it was made from one, otherwise the ID in words.
 */
const DATED = /^(.+)-\d{4}-\d{2}(?:-\d+)?$/;
const fromTemplate = (id: string) => CAMPAIGN_TEMPLATES.find((x) => id === x.id || DATED.exec(id)?.[1] === x.id) ?? null;

export function campaignName(id: string): string {
  const t = fromTemplate(id);
  if (t) return t.title;
  const words = id.replace(/[-_.:]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The template a campaign was made from, if any (for the suggested offer). */
export const templateOf = (id: string | null | undefined) => (id ? fromTemplate(id) : null);

/** A new campaign ID from a template and its start month, unique among `taken`. */
export function newCampaignId(templateId: string, startMillis: number, taken: readonly string[]): string {
  const d = new Date(startMillis);
  const base = `${templateId}-${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) if (!taken.includes(`${base}-${i}`)) return `${base}-${i}`;
}
