// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stdio data bridge does not evaluate a stored metadata table's body or
 * content-hash columns for a caller (`storedMetadataBodyRefusal`,
 * `storedMetadataHashRefusal`). The rule holds for a condition that reaches
 * the table through a reference field: the engine runs it on the related
 * object, so the bridge's walk of those sites (`relationConditionSites`, the
 * one that asks each target its exposure) asks a family target the table's own
 * refusals, at every hop, before the engine is reached. Fixture definitions
 * under the family's names; refusals are asserted by envelope.
 */

import { describe, it, expect, vi } from 'vitest';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { createStdioDataBridge } from './stdio-data-bridge.js';

const text = { type: 'text' };
const lookup = (reference: string) => ({ type: 'lookup', reference });
const DEFS: Record<string, unknown> = {
  sys_metadata: { name: 'sys_metadata', fields: { name: text, type: text, metadata: { type: 'textarea' }, checksum: text } },
  sys_metadata_history: {
    name: 'sys_metadata_history',
    fields: { name: text, type: text, metadata: { type: 'textarea' }, checksum: text, previous_checksum: text, change_note: { type: 'textarea' } },
  },
  smr_note: { name: 'smr_note', fields: { title: text, metadata: text, item: lookup('sys_metadata'), version: lookup('sys_metadata_history') } },
  smr_folder: { name: 'smr_folder', fields: { checksum: text, note: lookup('smr_note') } },
};

function makeBridge(isSystem = false) {
  const engine = {
    find: vi.fn(async (_object: string, _query?: { where?: unknown }) => [{ id: 's1' }]),
    aggregate: vi.fn(async (_object: string, _query?: { where?: unknown }) => [{ n: 1 }]),
  };
  const metadataService = { getObject: vi.fn(async (name: string) => DEFS[name]) };
  const bridge = createStdioDataBridge({
    engine: engine as unknown as IDataEngine,
    metadataService: metadataService as unknown as IMetadataService,
    resolvePrincipal: async () => ({ userId: 'u1', isSystem }) as unknown as ExecutionContext,
  });
  return { bridge, engine };
}

type Bridge = ReturnType<typeof makeBridge>['bridge'];
const VERBS = {
  query: (b: Bridge, object: string, where: Record<string, unknown>) => b.query(object, { where }),
  aggregate: (b: Bridge, object: string, where: Record<string, unknown>) =>
    b.aggregate!(object, { where, aggregations: [{ function: 'count', alias: 'n' }] }),
};

// [label, object read, where, the stored table, the column]
const REACHING: Array<[string, string, Record<string, unknown>, string, string]> = [
  ['the body column beneath a lookup', 'smr_note', { item: { metadata: { $contains: 'z' } } }, 'sys_metadata', 'metadata'],
  ['a dotted path into the body', 'smr_note', { item: { 'metadata.config': 'z' } }, 'sys_metadata', 'metadata'],
  ['the body column under $or and $not', 'smr_note', { $or: [{ title: 'a' }, { $not: { item: { metadata: 'z' } } }] }, 'sys_metadata', 'metadata'],
  ['the body column of the history table', 'smr_note', { version: { metadata: 'z' } }, 'sys_metadata_history', 'metadata'],
  ['the body column two relationships away', 'smr_folder', { note: { item: { metadata: 'z' } } }, 'sys_metadata', 'metadata'],
  ['the content hash beneath a lookup', 'smr_note', { item: { checksum: 'sha256:0' } }, 'sys_metadata', 'checksum'],
  ['the parent hash of the history table', 'smr_note', { version: { previous_checksum: 'sha256:0' } }, 'sys_metadata_history', 'previous_checksum'],
  ['the change note, which can quote a hash', 'smr_note', { version: { change_note: { $contains: 'sha256' } } }, 'sys_metadata_history', 'change_note'],
];

describe('the stdio bridge asks a stored metadata table reached through a reference field the table\'s own refusals', () => {
  for (const [verb, run] of Object.entries(VERBS)) {
    for (const [label, object, where, table, column] of REACHING) {
      it(`${verb}: ${label} answers INVALID_FIELD / 400 and never reaches the engine`, async () => {
        for (const isSystem of [false, true]) {
          const { bridge, engine } = makeBridge(isSystem);
          const err = (await run(bridge, object, where).then(() => null, (e: unknown) => e)) as
            | (Error & { code?: string; status?: number; object?: string; field?: string })
            | null;
          expect(err, 'the call resolved: no refusal was raised').toBeTruthy();
          expect(err).toMatchObject({ code: 'INVALID_FIELD', status: 400, object: table, field: column });
          expect(engine.find).not.toHaveBeenCalled();
          expect(engine.aggregate).not.toHaveBeenCalled();
        }
      });
    }

    it(`${verb}: CONTROL a scalar column of the stored table beneath the lookup, and same-named columns of ordinary objects, reach the engine unchanged`, async () => {
      for (const [object, where] of [
        ['smr_note', { item: { type: 'view' } }],
        ['smr_note', { metadata: { $contains: 'z' } }],
        ['smr_folder', { note: { metadata: 'z' } }],
        ['smr_folder', { checksum: 'x', note: { version: { name: 'v' } } }],
      ] as const) {
        const { bridge, engine } = makeBridge();
        await run(bridge, object, where);
        const call = (verb === 'query' ? engine.find : engine.aggregate).mock.calls[0]?.[1];
        expect(call?.where, JSON.stringify(where)).toBe(where);
      }
    });
  }
});
