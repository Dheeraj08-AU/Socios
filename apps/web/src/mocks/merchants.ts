import type { MerchantView, Page } from '#shared';
import { bigbasket, freshmart, freshmartLookalike, quickloans, skyways } from '../fixtures/merchants.ts';

const merchants = [freshmart, bigbasket, skyways, freshmartLookalike, quickloans];

/** Name or ref search. Trusted merchants come first. */
export function mockMerchantSearch(query: string): Page<MerchantView> {
  const needle = query.trim().toLowerCase();
  const matched = needle
    ? merchants.filter(
        (merchant) => merchant.name.toLowerCase().includes(needle) || merchant.ref.toLowerCase().includes(needle),
      )
    : [];
  matched.sort((a, b) => Number(b.verified) - Number(a.verified));
  return { items: matched, nextCursor: null };
}

export function mockMerchant(ref: string): MerchantView | undefined {
  return merchants.find((merchant) => merchant.ref === ref);
}
