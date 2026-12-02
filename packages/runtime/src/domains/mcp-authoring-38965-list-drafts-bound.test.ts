// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38965] `list_drafts` bounds its verdict work. With 500 pending drafts the
 * door judged every one, one after another (a strict draft read and a publish
 * judgement each), and on a remote database the call never answered. Every
 * draft is still listed; at most `LIST_DRAFTS_VERDICT_CAP` are judged, most
 * recently saved first, and none is started once
 * `LIST_DRAFTS_VERDICT_BUDGET_MS` has passed. A draft past the bound answers
 * `verdict: null` with a `verdictWithheld` reason, the shape the console's
 * draft review row reads (`DraftReviewVerdictRefusalSchema`).
 *
 * The protocol is a stand-in that counts the two per-draft calls; the clock is
 * `Date.now`, advanced by the stand-in, so no case sleeps.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { DraftReviewVerdictRefusalSchema } from '@objectstack/spec/ai';
import {
  LIST_DRAFTS_VERDICT_BUDGET_MS,
  LIST_DRAFTS_VERDICT_CAP,
  createOpenAuthoringRegistry,
  type OpenAuthoringProtocol,
  type OpenAuthoringReadGateSources,
} from './mcp-authoring.js';

const CONTEXT = { door: 'mcp' as const, principal: { userId: 'u1' }, environmentId: 'env_1' };

const AUTHOR_READ_GATE: OpenAuthoringReadGateSources = (protocol) => ({
  resolveCaller: async () => ({ userId: 'u1', systemPermissions: ['manage_metadata'], mayWriteItem: true }),
  resolveSecurityService: async () => undefined,
  listMetaItems: (type) => protocol.getMetaItems?.({ type }),
  serviceProbe: () => null,
  navPruneLogged: new Set<string>(),
});

/** Draft `i` was saved at minute `i`: the last listed is the most recent. */
const savedAt = (i: number) => new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString();

/**
 * `count` flow drafts, listed oldest first. `onRead` runs on every strict
 * draft read, before it answers (the fake clock's tick).
 */
function standIn(count: number, onRead: () => void = () => {}) {
  const reads: string[] = [];
  const judgements: string[] = [];
  const protocol: OpenAuthoringProtocol = {
    async getMetaTypes() {
      return { types: ['flow'] } as any;
    },
    async listDrafts() {
      return {
        drafts: Array.from({ length: count }, (_, i) => ({
          type: 'flow', name: `flow_${i}`, label: `Flow ${i}`, packageId: 'com.acme.crm', updatedAt: savedAt(i), updatedBy: 'u1',
        })),
      } as any;
    },
    async getMetaItem(request: any) {
      reads.push(request.name);
      onRead();
      return { type: 'flow', name: request.name, item: { name: request.name, label: request.name, _draft: true } } as any;
    },
    async draftPublishJudgement(draft: any) {
      judgements.push(draft.name);
      return { refusals: [], advisories: [] };
    },
  };
  return { protocol, reads, judgements };
}

async function listDrafts(protocol: OpenAuthoringProtocol, input: unknown = {}) {
  const registry = createOpenAuthoringRegistry({
    admitted: true,
    userId: 'u1',
    getProtocol: async () => protocol,
    readGate: AUTHOR_READ_GATE,
    logger: { warn: () => {} },
  });
  const result = await registry.execute({ toolCallId: 't', toolName: 'list_drafts', input }, CONTEXT);
  return { isError: result.isError === true, body: JSON.parse(result.output.value) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('[#38965] list_drafts bounds its verdict work and lists every draft', () => {
  it('at 500 drafts it judges at most the cap, most recently saved first, and every other row says it was not judged', async () => {
    const { protocol, reads, judgements } = standIn(500);
    const listed = await listDrafts(protocol);

    expect(listed.isError).toBe(false);
    // Every draft is listed, in the list's own order.
    expect(listed.body.count).toBe(500);
    expect(listed.body.drafts.map((d: any) => d.name)).toEqual(Array.from({ length: 500 }, (_, i) => `flow_${i}`));
    // The verdict work is bounded: one strict read and one judgement per judged draft.
    expect(reads.length).toBe(LIST_DRAFTS_VERDICT_CAP);
    expect(judgements.length).toBe(LIST_DRAFTS_VERDICT_CAP);
    expect(listed.body.judged).toBe(LIST_DRAFTS_VERDICT_CAP);
    expect(typeof listed.body.notJudged).toBe('string');

    // The most recent drafts carry verdicts; the older ones do not.
    const recent = new Set(Array.from({ length: LIST_DRAFTS_VERDICT_CAP }, (_, i) => `flow_${499 - i}`));
    expect(new Set(reads)).toEqual(recent);
    for (const row of listed.body.drafts) {
      if (recent.has(row.name)) {
        expect(row.verdict, row.name).toEqual({ publishable: true, refusals: [], advisories: [] });
        expect('verdictWithheld' in row, row.name).toBe(false);
      } else {
        expect(row.verdict, row.name).toBeNull();
        expect(row.verdictWithheld, row.name).toMatchObject({ code: 'MAX_RECORDS_EXCEEDED', status: 400 });
      }
    }
    // A withheld row is one the console's draft review row accepts.
    const withheld = listed.body.drafts.find((d: any) => d.verdict === null).verdictWithheld;
    expect(DraftReviewVerdictRefusalSchema.safeParse(withheld).success).toBe(true);
  });

  it('starts no verdict once the time budget is spent, though the cap is not reached', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const tick = 3_000;
    const { protocol, reads, judgements } = standIn(500, () => { now += tick; });
    const listed = await listDrafts(protocol);

    // Verdicts start at 0, 3, …, 18 s; at 21 s the budget is spent.
    const started = Math.ceil(LIST_DRAFTS_VERDICT_BUDGET_MS / tick);
    expect(started).toBeLessThan(LIST_DRAFTS_VERDICT_CAP);
    expect(reads.length).toBe(started);
    expect(judgements.length).toBe(started);
    expect(listed.body.judged).toBe(started);
    expect(listed.body.count).toBe(500);
    expect(listed.body.drafts.filter((d: any) => d.verdict === null)).toHaveLength(500 - started);
    for (const row of listed.body.drafts.filter((d: any) => d.verdict === null)) {
      expect(row.verdictWithheld).toMatchObject({ code: 'MAX_RECORDS_EXCEEDED', status: 400 });
    }
    expect(typeof listed.body.notJudged).toBe('string');
  });

  it('under the bound every draft is judged and the answer carries no notJudged sentence', async () => {
    const { protocol, reads } = standIn(3);
    const listed = await listDrafts(protocol);
    expect(listed.body).toMatchObject({ count: 3, judged: 3 });
    expect('notJudged' in listed.body).toBe(false);
    expect(reads).toHaveLength(3);
    expect(listed.body.drafts.every((d: any) => d.verdict !== null && !('verdictWithheld' in d))).toBe(true);
  });
});
