/** The five partner obligations (FR-2, routes.ts OBLIGATIONS), in the order and words the merchant accepts them. */
export const OBLIGATIONS = ['USE_FOR_PURPOSE_ONLY', 'NO_REIDENTIFICATION', 'NO_RESALE', 'HONOUR_DELETION', 'NO_TRACKING'] as const;
export type Obligation = (typeof OBLIGATIONS)[number];

export const OBLIGATION_TEXT: Record<Obligation, string> = {
  USE_FOR_PURPOSE_ONLY: 'Use leads only for offers from my business, for the purpose I chose at setup.',
  NO_REIDENTIFICATION: 'Not try to find out who customers are, or combine leads with other data.',
  NO_RESALE: 'Not sell or share leads with anyone.',
  HONOUR_DELETION: 'When a customer asks, delete everything I hold for them within one month, and confirm it in the portal.',
  NO_TRACKING: 'Not use leads for tracking across apps or websites.',
};
