import type { MerchantView, Page } from '#shared';

export const freshmart = { ref: 'freshmart', name: 'FreshMart', category: 'groceries', verified: true } satisfies MerchantView;
export const bigbasket = { ref: 'bigbasket', name: 'BigBasket', category: 'groceries', verified: true } satisfies MerchantView;
export const skyways = { ref: 'skyways', name: 'Skyways Airlines', category: 'travel', verified: true } satisfies MerchantView;

/** Agent-claimed: same display name as a trusted merchant, different ref. */
export const freshmartLookalike = { ref: 'freshmart-deals', name: 'FreshMart', verified: false } satisfies MerchantView;
export const quickloans = { ref: 'quickloans', name: 'QuickLoans', verified: false } satisfies MerchantView;

/** `GET /merchants?q=fresh`: trusted results first, then refs seen in requests. */
export const merchantSearchFresh = {
  items: [freshmart, freshmartLookalike],
  nextCursor: null,
} satisfies Page<MerchantView>;

export const merchantSearchEmpty = { items: [], nextCursor: null } satisfies Page<MerchantView>;
