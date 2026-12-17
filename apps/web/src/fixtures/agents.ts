import type { AgentView, Page } from '#shared';

export const groceryBot = {
  id: '0193f5a0-0000-7000-8000-00000000a001',
  name: 'Grocery bot',
  status: 'active',
  createdAt: '2026-12-01T09:00:00.000Z',
  hasActiveToken: true,
} satisfies AgentView;

export const travelAssistant = {
  id: '0193f5a0-0000-7000-8000-00000000a002',
  name: 'Travel assistant',
  status: 'active',
  createdAt: '2026-12-05T14:30:00.000Z',
  hasActiveToken: true,
} satisfies AgentView;

/** Registered but never given a token. */
export const newAgent = {
  id: '0193f5a0-0000-7000-8000-00000000a003',
  name: 'New agent',
  status: 'active',
  createdAt: '2026-12-17T08:00:00.000Z',
  hasActiveToken: false,
} satisfies AgentView;

export const oldShoppingAgent = {
  id: '0193f5a0-0000-7000-8000-00000000a004',
  name: 'Old shopping agent',
  status: 'disabled',
  createdAt: '2026-10-10T10:00:00.000Z',
  hasActiveToken: false,
} satisfies AgentView;

export const agentsPage = {
  items: [groceryBot, travelAssistant, newAgent, oldShoppingAgent],
  nextCursor: null,
} satisfies Page<AgentView>;

export const agentsEmptyPage = { items: [], nextCursor: null } satisfies Page<AgentView>;
