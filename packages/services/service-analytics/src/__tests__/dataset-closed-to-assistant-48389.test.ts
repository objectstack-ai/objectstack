// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `query_dataset` on a dataset the caller may not query, where the host's probe
 * (`DatasetToolsDeps.diagnoseDelegation`) says that the assistant's ceiling
 * alone closes the objects behind it: the answer keeps its code and status and
 * gives that sentence. One object without such an answer, and it is the
 * "not found" of a name that does not exist.
 */

import { describe, it, expect, vi } from 'vitest';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsService } from '../analytics-service.js';
import type { DatasetToolDelegationProbe } from '../dataset-tools.js';

const ME = { userId: 'u_me' } as ExecutionContext;
const WHY = 'The app marks these records as private.';
const measures = [{ name: 'total', label: 'Total', aggregate: 'count' }];
const SAVED = [
  { name: 'leave_figures', label: 'Leave', object: 'leave', dimensions: [], measures },
  { name: 'room_figures', label: 'Rooms', object: 'room', include: ['leave', 'pay'], dimensions: [], measures },
  { name: 'closed_figures', label: 'Closed', object: 'closed', dimensions: [], measures },
];
const CLOSED_TO_ASSISTANT: DatasetToolDelegationProbe = async (object) => (object === 'leave' ? { narrowed: true, statement: WHY } : undefined);

function toolsFor(options: { readable: readonly string[]; diagnoseDelegation?: DatasetToolDelegationProbe; partial?: true }) {
  const fields = async () => ['id'];
  const service = new AnalyticsService({
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    isRegisteredObject: () => true,
    getObjectDeclaration: (object: string) => ({ name: object, ...(object === 'closed' ? { enable: { apiEnabled: false } } : {}) }),
    admitObjectRead: async (object: string) => options.readable.includes(object),
    getReadableFields: fields,
    getQueryableFields: fields,
    relationshipResolver: (_base: string, relation: string) => ({ object: relation, table: relation }),
  } as never);
  expect(service.hasPluginWiredAdmission(), 'precondition').toBe(true);
  return service.datasetTools({
    loadDatasets: async () => (options.partial ? { items: [], partial: true as const } : SAVED) as never,
    ...(options.diagnoseDelegation ? { diagnoseDelegation: options.diagnoseDelegation } : {}),
  });
}

const refusalOf = async (tools: ReturnType<typeof toolsFor>, datasetName: string) => tools
  .queryDataset({ datasetName, selection: { measures: ['total'] } }, ME)
  .then(() => undefined, (e: { code?: string; status?: number; message?: string }) => ({ code: e.code, status: e.status, message: e.message }));
const notFound = (name: string) => ({ code: 'NOT_FOUND', status: 404, message: `Dataset "${name}" not found.` });

describe('query_dataset on a dataset closed to an assistant', () => {
  it('names the reason, and keeps the code and the status', async () => {
    expect(await refusalOf(toolsFor({ readable: [], diagnoseDelegation: CLOSED_TO_ASSISTANT }), 'leave_figures'))
      .toEqual({ code: 'NOT_FOUND', status: 404, message: WHY });
  });

  it('a joined object closes it alike, when it is the only one in the way', async () => {
    const tools = toolsFor({ readable: ['room', 'pay'], diagnoseDelegation: CLOSED_TO_ASSISTANT });
    expect(await refusalOf(tools, 'room_figures')).toEqual({ code: 'NOT_FOUND', status: 404, message: WHY });
  });

  it('one object the person may not read either, and the dataset is not found', async () => {
    const tools = toolsFor({ readable: ['room'], diagnoseDelegation: CLOSED_TO_ASSISTANT });
    expect(await refusalOf(tools, 'room_figures')).toEqual(notFound('room_figures'));
  });

  it.each<[string, DatasetToolDelegationProbe | undefined]>([
    ['no probe', undefined],
    ['a probe with no answer', async () => undefined],
    ['a probe that says nothing is narrowed', async () => ({ narrowed: false, statement: WHY })],
    ['a probe that throws', async () => { throw new Error('probe down'); }],
  ])('%s: not found, as a name that does not exist', async (_title, diagnoseDelegation) => {
    const tools = toolsFor({ readable: [], ...(diagnoseDelegation ? { diagnoseDelegation } : {}) });
    expect(await refusalOf(tools, 'leave_figures')).toEqual(notFound('leave_figures'));
    expect(await refusalOf(tools, 'nowhere')).toEqual(notFound('nowhere'));
  });

  it('asks about the objects that refuse the caller, and about none of a made-up name or a dataset refused for everybody', async () => {
    const probe = vi.fn(CLOSED_TO_ASSISTANT);
    const tools = toolsFor({ readable: ['room'], diagnoseDelegation: probe });
    await refusalOf(tools, 'nowhere');
    expect(await refusalOf(tools, 'closed_figures')).toEqual(notFound('closed_figures'));
    expect(probe).not.toHaveBeenCalled();
    await refusalOf(tools, 'room_figures');
    expect(probe.mock.calls.map(([object]) => object)).toEqual(['leave', 'pay']);
  });

  it('a degraded read is still a fault of the server, never the reason', async () => {
    expect(await refusalOf(toolsFor({ readable: [], diagnoseDelegation: CLOSED_TO_ASSISTANT, partial: true }), 'leave_figures'))
      .toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
  });
});
