// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { SYS_ACTIVITY_BUILTIN_TYPES } from '../data/feed.zod';
import {
  RECORD_PAGE_MAX_ACTIVITY_ROWS,
  RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES,
  RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES,
  RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE,
  RECORD_PAGE_MAX_ATTACHMENT_ROWS,
  RecordPageApprovalsSchema,
  RecordPageDiscussionSchema,
  RecordPageExplainOperationSchema,
  RecordPageExplainVerdictSchema,
  RecordPageRelatedAnswerSchema,
  RecordPageRequestSchema,
  RecordPageResponseSchema,
} from './record-page.zod';

const refusal = { code: 'PERMISSION_DENIED', status: 403, message: 'No.' };

describe('[#27627] a related list answers its rows or its refusal, never both and never neither', () => {
  it('takes a count with rows, and a refusal alone', () => {
    expect(RecordPageRelatedAnswerSchema.safeParse({ object: 'note', field: 'account', total: 2, records: [{ id: 'n1' }] }).success).toBe(true);
    expect(RecordPageRelatedAnswerSchema.safeParse({ object: 'note', field: 'account', error: refusal }).success).toBe(true);
  });

  it('refuses a refusal carrying a count or rows, and an answer carrying neither', () => {
    for (const answer of [
      { object: 'note', field: 'account', total: 0, error: refusal },
      { object: 'note', field: 'account', records: [], error: refusal },
      { object: 'note', field: 'account', total: 2, records: [], error: refusal },
      { object: 'note', field: 'account' },
      { object: 'note', field: 'account', total: 2 },
    ]) {
      expect(RecordPageRelatedAnswerSchema.safeParse(answer).success, JSON.stringify(answer)).toBe(false);
    }
  });
});

describe('[#27627] the explain part carries exactly the operations the request admits', () => {
  it('has one optional key per request operation, and no other', () => {
    const explain = (RecordPageResponseSchema as any).shape.explain.unwrap();
    expect(Object.keys(explain.shape).sort()).toEqual([...RecordPageExplainOperationSchema.options].sort());
    const base = { object: 'account', id: 'a1', record: { id: 'a1' }, related: [] };
    expect(RecordPageResponseSchema.safeParse({ ...base, explain: {} }).success).toBe(true);
    for (const operation of RecordPageExplainOperationSchema.options) {
      const answer = { ...base, explain: { [operation]: { error: refusal } } };
      expect(RecordPageResponseSchema.safeParse(answer).success, operation).toBe(true);
    }
  });
});

describe('[#41787] the explain part answers a verdict when the request asks for one', () => {
  const verdict = { allowed: false, object: 'account', operation: 'update', record: { recordId: 'a1', visible: false, decidedBy: 'sharing' } };

  it('the request names the form, and only the two forms', () => {
    for (const explainForm of ['decision', 'verdict']) {
      expect(RecordPageRequestSchema.safeParse({ explain: ['update'], explainForm }).success, explainForm).toBe(true);
    }
    expect(RecordPageRequestSchema.safeParse({ explain: ['update'], explainForm: 'summary' }).success).toBe(false);
  });

  it('a verdict is the bottom line and the record verdict, and nothing of the trace', () => {
    expect(RecordPageExplainVerdictSchema.safeParse(verdict).success).toBe(true);
    expect(RecordPageExplainVerdictSchema.safeParse({ ...verdict, operation: 'transfer', queueClaim: true }).success).toBe(true);
    for (const extra of [{ layers: [] }, { principal: { userId: 'u1' } }, { readFilter: null }]) {
      expect(RecordPageExplainVerdictSchema.safeParse({ ...verdict, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it('the response carries a verdict under each operation', () => {
    const base = { object: 'account', id: 'a1', record: { id: 'a1' }, related: [] };
    const parsed = RecordPageResponseSchema.parse({ ...base, explain: { update: verdict } });
    expect(parsed.explain?.update).toEqual(verdict);
  });
});

describe('[#28470] the record\'s streams and the related rows\' names are named by the request, strictly', () => {
  const ok = (body: unknown) => RecordPageRequestSchema.safeParse(body).success;

  it('takes a related list\'s expand, the discussion flag and each stream\'s window', () => {
    expect(ok({
      related: [{ object: 'note', field: 'account', top: 3, expand: ['owner', 'contact'] }],
      discussion: true,
      activity: { top: RECORD_PAGE_MAX_ACTIVITY_ROWS },
      attachments: { top: RECORD_PAGE_MAX_ATTACHMENT_ROWS },
    })).toBe(true);
    expect(ok({ attachments: { top: 0 } })).toBe(true);
  });

  it('refuses a window past its cap, an empty activity window, a key a part does not declare and a non-boolean flag', () => {
    for (const body of [
      { activity: { top: RECORD_PAGE_MAX_ACTIVITY_ROWS + 1 } },
      { activity: { top: 0 } },
      { activity: {} },
      { activity: { top: 5, order: 'asc' } },
      { attachments: { top: RECORD_PAGE_MAX_ATTACHMENT_ROWS + 1 } },
      { attachments: { top: 5, filter: ['name', '=', 'x'] } },
      { discussion: 'yes' },
      { discussion: { top: 5 } },
      { related: [{ object: 'note', field: 'account', top: 3, expand: [''] }] },
      { related: [{ object: 'note', field: 'account', top: 3, expand: 'owner' }] },
      { mentions: true },
    ]) {
      expect(ok(body), JSON.stringify(body)).toBe(false);
    }
  });
});

describe('[#28470] a stream part answers its rows or its refusal, never both and never neither', () => {
  const base = { object: 'account', id: 'a1', record: { id: 'a1' }, related: [] };
  const parses = (part: Record<string, unknown>) => RecordPageResponseSchema.safeParse({ ...base, ...part }).success;

  it('takes rows with a count, and a refusal alone, for activity and attachments', () => {
    for (const key of ['activity', 'attachments']) {
      expect(parses({ [key]: { total: 1, records: [{ id: 'r1' }] } }), key).toBe(true);
      expect(parses({ [key]: { error: refusal } }), key).toBe(true);
      for (const answer of [
        { total: 0, records: [], error: refusal },
        { records: [], error: refusal },
        { total: 2 },
        { records: [] },
        {},
      ]) {
        expect(parses({ [key]: answer }), `${key} ${JSON.stringify(answer)}`).toBe(false);
      }
    }
  });

  it('takes the thread with its reactions or their refusal, and the comment read\'s refusal alone', () => {
    expect(parses({ discussion: { comments: [{ id: 'c1' }], reactions: { records: [{ id: 'x1' }] } } })).toBe(true);
    expect(parses({ discussion: { comments: [{ id: 'c1' }], reactions: { error: { ...refusal, status: 404, code: 'OBJECT_NOT_FOUND' } } } })).toBe(true);
    expect(parses({ discussion: { error: refusal } })).toBe(true);
    for (const answer of [
      { comments: [], reactions: { records: [] }, error: refusal },
      { comments: [] },
      { reactions: { records: [] } },
      { comments: [], reactions: { records: [], error: refusal } },
      { comments: [], reactions: {} },
    ]) {
      expect(RecordPageDiscussionSchema.safeParse(answer).success && parses({ discussion: answer }), JSON.stringify(answer)).toBe(false);
    }
  });
});

describe('[#28737] the timeline part names its sources strictly and answers the stream\'s size or a refusal', () => {
  const base = { object: 'account', id: 'a1', record: { id: 'a1' }, related: [] };
  const all = { discussion: true, activity: true, fieldChanges: true };

  it('takes the three sources, each a boolean, and nothing else', () => {
    expect(RecordPageRequestSchema.safeParse({ timeline: all }).success).toBe(true);
    expect(RecordPageRequestSchema.safeParse({ timeline: { ...all, fieldChanges: false } }).success).toBe(true);
    for (const timeline of [true, {}, { discussion: true, activity: true }, { ...all, discussion: 'yes' }, { ...all, top: 5 }]) {
      expect(RecordPageRequestSchema.safeParse({ timeline }).success, JSON.stringify(timeline)).toBe(false);
    }
  });

  it('answers a non-negative whole count, or a refusal alone', () => {
    const parses = (timeline: unknown) => RecordPageResponseSchema.safeParse({ ...base, timeline }).success;
    expect(parses({ total: 0 })).toBe(true);
    expect(parses({ total: 263 })).toBe(true);
    expect(parses({ error: refusal })).toBe(true);
    for (const timeline of [{ total: -1 }, { total: 1.5 }, {}, { total: 1, error: refusal }, { total: 1, records: [] }]) {
      expect(parses(timeline), JSON.stringify(timeline)).toBe(false);
    }
  });

  it('leaves out only built-in activity types, and an update is not one of them', () => {
    for (const type of RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES) {
      expect(SYS_ACTIVITY_BUILTIN_TYPES as readonly string[], type).toContain(type);
    }
    expect(SYS_ACTIVITY_BUILTIN_TYPES as readonly string[]).toContain(RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE);
    expect(RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES as readonly string[]).not.toContain(RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE);
  });

  it('[#30343] pairs each ledger write action with a drawn built-in activity type, the update one among them', () => {
    expect(Object.keys(RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES).sort()).toEqual(['create', 'delete', 'update']);
    expect(RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES.update).toBe(RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE);
    for (const type of Object.values(RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES)) {
      expect(SYS_ACTIVITY_BUILTIN_TYPES as readonly string[], type).toContain(type);
      expect(RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES as readonly string[], type).not.toContain(type);
    }
  });
});

describe('the approval part\'s lock carries which approval holds the record, as the lock door answers it', () => {
  it('keeps `lockSource` beside `locked`, and still takes an answer without it and a null lock', () => {
    for (const lock of [
      { locked: true, lockSource: 'record' },
      { locked: true, lockSource: 'master' },
      { locked: true },
      { locked: false },
      null,
    ]) {
      expect(RecordPageApprovalsSchema.parse({ requests: [], lock }).lock, JSON.stringify(lock)).toEqual(lock);
    }
  });

  it('refuses a kind the lock door never answers', () => {
    const answer = RecordPageApprovalsSchema.safeParse({ requests: [], lock: { locked: true, lockSource: 'package' } });
    expect(answer.success).toBe(false);
    expect(answer.error?.issues[0]?.path).toEqual(['lock', 'lockSource']);
  });
});

describe('[#38995] the data lock part: asked by a flag, answered as the data lock read answers or refused', () => {
  const base = { object: 'account', id: 'a1', record: { id: 'a1' }, related: [] };

  it('takes the flag as a boolean only', () => {
    expect(RecordPageRequestSchema.safeParse({ dataLock: true }).success).toBe(true);
    expect(RecordPageRequestSchema.safeParse({ dataLock: false }).success).toBe(true);
    expect(RecordPageRequestSchema.safeParse({ dataLock: 'yes' }).success).toBe(false);
    expect(RecordPageRequestSchema.safeParse({ dataLock: { top: 1 } }).success).toBe(false);
  });

  it('answers each arm of the lock read, and a refusal alone', () => {
    for (const dataLock of [
      { locked: false },
      { locked: true, lockSource: 'record', lockReason: 'closed_state' },
      { locked: true, lockSource: 'master', lockReason: 'closed_state' },
      { locked: true, lockSource: 'record', lockReason: 'approval' },
      { locked: true, lockSource: 'master', lockReason: 'approval' },
      { error: refusal },
    ]) {
      expect(RecordPageResponseSchema.safeParse({ ...base, dataLock }).success, JSON.stringify(dataLock)).toBe(true);
    }
  });

  it('refuses a locked answer without its source or reason, an unlocked one carrying them, a kind the read never answers, and anything beside the lock', () => {
    for (const dataLock of [
      { locked: true },
      { locked: true, lockSource: 'record' },
      { locked: true, lockReason: 'closed_state' },
      { locked: false, lockSource: 'record', lockReason: 'closed_state' },
      { locked: true, lockSource: 'parent', lockReason: 'closed_state' },
      { locked: true, lockSource: 'record', lockReason: 'archived' },
      { locked: true, lockSource: 'record', lockReason: 'closed_state', field: 'stage' },
      { locked: null },
    ]) {
      expect(RecordPageResponseSchema.safeParse({ ...base, dataLock }).success, JSON.stringify(dataLock)).toBe(false);
    }
  });

  it('refuses a part that carries a lock answer and a refusal at once, or anything beside the refusal: a refused read is never "unlocked"', () => {
    for (const dataLock of [
      { locked: false, error: refusal },
      { locked: true, lockSource: 'record', lockReason: 'closed_state', error: refusal },
      { error: refusal, extra: 1 },
    ]) {
      expect(RecordPageResponseSchema.safeParse({ ...base, dataLock }).success, JSON.stringify(dataLock)).toBe(false);
    }
  });
});

describe('[#46763] the read basis part: asked by a flag, answered in one word or refused', () => {
  const base = { object: 'account', id: 'a1', record: { id: 'a1' }, related: [] };

  it('takes the flag as a boolean only', () => {
    expect(RecordPageRequestSchema.safeParse({ readBasis: true }).success).toBe(true);
    expect(RecordPageRequestSchema.safeParse({ readBasis: 'own' }).success).toBe(false);
  });

  it('answers what lets the caller read the record, or a refusal alone', () => {
    for (const readBasis of ['own', 'approval_step', { error: refusal }]) {
      expect(RecordPageResponseSchema.safeParse({ ...base, readBasis }).success, JSON.stringify(readBasis)).toBe(true);
    }
    for (const readBasis of ['share', true, null, { error: refusal, basis: 'own' }]) {
      expect(RecordPageResponseSchema.safeParse({ ...base, readBasis }).success, JSON.stringify(readBasis)).toBe(false);
    }
  });
});
