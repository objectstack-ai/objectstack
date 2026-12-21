/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#41633 step 3 — the usage sources the server names on the month's
 * credit split (cloud `AI_CREDIT_SPLIT_SOURCES`, cloud#6014), in the order the
 * billing tab lists them. A module of its own so the panel can read the list
 * without importing the usage hook (tests replace the hook's module).
 */
export const AI_CREDIT_SOURCES = [
  'chat',
  'agent_run',
  'agent_background',
  'agent_batch',
  'agent_test',
  'web_search',
  'other',
] as const;
export type AiCreditSource = (typeof AI_CREDIT_SOURCES)[number];
