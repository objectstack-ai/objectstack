// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44861] A caller that stores the undo log while the import runs: it hands in
 * the log to fill, and hears the ids of a batch of creates before the batch is
 * written.
 */

import { describe, it, expect } from 'vitest';
import type { ExportFieldMeta } from './import-field-meta.js';
import { runImport, type ImportProtocolLike, type ImportUndoLog } from './import-runner';

type CreateManyArgs = Parameters<NonNullable<ImportProtocolLike['createManyData']>>[0];

const metaMap = new Map<string, ExportFieldMeta>([['name', { name: 'name', type: 'text' }]]);

async function run(captureUndo: boolean, rows: Array<Record<string, unknown>> = ['a', 'b', 'c'].map((name) => ({ name })), stopAfter = Infinity) {
  const events: string[] = [];
  const announced: string[] = [];
  const nameOf = new Map<string, string>();
  const undoLog: ImportUndoLog = { created: [], updated: [] };
  const protocol: ImportProtocolLike = {
    findData: async () => [],
    createData: async () => { throw new Error('the batch path is the one under test'); },
    updateData: async () => ({}),
    createManyData: async (args: CreateManyArgs) => {
      for (const r of args.records) nameOf.set(String(r.id), String(r.name));
      events.push(`write ${args.records.map((r) => r.name).join()}`);
      return { records: args.records };
    },
  };
  const summary = await runImport({
    p: protocol,
    objectName: 'task',
    metaMap,
    writeMode: 'insert',
    matchFields: [],
    dryRun: false,
    runAutomations: false,
    trimWhitespace: true,
    createMissingOptions: false,
    skipBlankMatchKey: false,
    rows,
    progressEvery: 2,
    captureUndo,
    undoLog,
    shouldStop: () => announced.length >= stopAfter,
    onBeforeCreate: async (ids, unnamed) => {
      await Promise.resolve();
      announced.push(...ids);
      events.push(`announce ${ids.length}${unnamed ? ' and others' : ''} after ${undoLog.created.length}`);
    },
  });
  return { events, undoLog, summary, announced: announced.map((id) => nameOf.get(id)) };
}

describe('runImport undo log handed in by the caller', () => {
  it('names each batch before writing it, and fills the log as the batches are answered', async () => {
    const { events, undoLog, summary, announced } = await run(true);
    expect(events).toEqual(['announce 2 after 0', 'write a,b', 'announce 1 after 2', 'write c']);
    expect(announced).toEqual(['a', 'b', 'c']);
    expect(undoLog.created).toHaveLength(3);
    expect(summary.undoLog).toBe(undoLog);
  });

  it('does not name an id the row supplied, which may be a record from before the import, and says that the batch holds one', async () => {
    const { events, undoLog, announced } = await run(true, [{ id: 'theirs', name: 'a' }, { name: 'b' }, { id: 'also', name: 'c' }]);
    expect(events).toEqual(['announce 1 and others after 0', 'write a,b', 'announce 0 and others after 2', 'write c']);
    expect(announced).toEqual(['b']);
    expect(undoLog.created).toHaveLength(3);
  });

  it('stops where the caller says so, before the batch it named is written', async () => {
    const { events, undoLog, summary } = await run(true, undefined, 3);
    expect(events).toEqual(['announce 2 after 0', 'write a,b', 'announce 1 after 2']);
    expect(undoLog.created).toHaveLength(2);
    expect(summary).toMatchObject({ cancelled: true, processed: 2, created: 2, errors: 0 });
  });

  it('announces nothing when no undo log is kept', async () => {
    const { events, undoLog } = await run(false);
    expect(events).toEqual(['write a,b', 'write c']);
    expect(undoLog.created).toEqual([]);
  });
});
