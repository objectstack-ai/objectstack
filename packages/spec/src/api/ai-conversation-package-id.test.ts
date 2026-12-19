// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `packageId` on the AI conversation schemas: the app a conversation was
 * started in, held to what its producer serves.
 *
 * The producer is cloud's `service-ai`, read at cloud commit `066ab238c6`:
 * `conversation/conversation-app.ts` (`CONVERSATION_APP_FIELD = 'packageId'`,
 * `requestedConversationApp`: absent, null or empty is no app) and
 * `routes/ai-routes.ts` (the create records the value or drops it, the list
 * filters on `?packageId=`). A row with no recorded app carries no key at all
 * (`objectql-conversation-service.ts` spreads it in only when set), so the
 * response declares the key optional and NOT nullable.
 *
 * These objects strip undeclared keys, so an undeclared `packageId` parses
 * green and comes back gone: each accepted case asserts the parsed VALUE.
 *
 * Imported through the `./api` entry barrel, so a missing export reds here.
 */

import { describe, expect, it } from 'vitest';
import {
  AiConversationSchema,
  CreateAiConversationRequestSchema,
  ListAiConversationsRequestSchema,
  ListAiConversationsResponseSchema,
} from './index';

const PACKAGE_ID = 'com.acme.crm';

const row = { id: 'c1', messages: [], createdAt: '2026-12-17T00:00:00Z', updatedAt: '2026-12-17T00:00:00Z' };

describe('AiConversationSchema.packageId — the app a row was started in', () => {
  it('keeps the recorded package id on a row', () => {
    expect(AiConversationSchema.parse({ ...row, packageId: PACKAGE_ID }).packageId).toBe(PACKAGE_ID);
  });

  it('is optional: a row with no app recorded carries no key', () => {
    const parsed = AiConversationSchema.parse(row);
    expect(parsed).not.toHaveProperty('packageId');
  });

  it('refuses null: the producer never serves it', () => {
    const r = AiConversationSchema.safeParse({ ...row, packageId: null });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['packageId']);
  });

  it('rides on every row of the list response', () => {
    const parsed = ListAiConversationsResponseSchema.parse({
      conversations: [{ ...row, packageId: PACKAGE_ID }, { ...row, id: 'c0' }],
      hasMore: false,
    });
    expect(parsed.conversations.map((c) => c.packageId)).toEqual([PACKAGE_ID, undefined]);
  });
});

describe('CreateAiConversationRequestSchema.packageId — the app the create names', () => {
  it('keeps the package id the caller sends', () => {
    expect(CreateAiConversationRequestSchema.parse({ title: 'Q3', packageId: PACKAGE_ID }).packageId).toBe(PACKAGE_ID);
  });

  it('is optional', () => {
    expect(CreateAiConversationRequestSchema.parse({ title: 'Q3' })).not.toHaveProperty('packageId');
  });

  it('accepts null and the empty string, which the producer reads as no app', () => {
    expect(CreateAiConversationRequestSchema.parse({ packageId: null }).packageId).toBeNull();
    expect(CreateAiConversationRequestSchema.parse({ packageId: '' }).packageId).toBe('');
  });

  it('refuses a value that is not a string', () => {
    const r = CreateAiConversationRequestSchema.safeParse({ packageId: 42 });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['packageId']);
  });
});

describe('ListAiConversationsRequestSchema.packageId — the per-app list filter', () => {
  it('keeps the package id the list filters on', () => {
    expect(ListAiConversationsRequestSchema.parse({ limit: 20, packageId: PACKAGE_ID }).packageId).toBe(PACKAGE_ID);
  });

  it('is optional: omitted lists every conversation', () => {
    expect(ListAiConversationsRequestSchema.parse({ limit: 20 })).not.toHaveProperty('packageId');
  });

  it('refuses null: a query string cannot carry one', () => {
    const r = ListAiConversationsRequestSchema.safeParse({ packageId: null });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['packageId']);
  });
});
