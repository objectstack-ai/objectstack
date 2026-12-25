// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7; #37766 N45, ruling 7253749311 option D] The
 * opening conditions at the real metadata door, from the shared author-time
 * rule `validateApprovalClosedStates` (`@objectstack/lint`): an active save of
 * a flow or an object where an approval could not show itself in progress on
 * a closing field is refused; a draft is not, its promotion is; and a package
 * publish is judged as the batch leaves it live (S3 of the review of #38527,
 * confirmed here: the door's pending declarations already carry the batch).
 * The approvals plugin adds no gate of its own.
 *
 * Real kernel, real ObjectQL engine and metadata protocol, real automation
 * engine, the real approvals plugin, driver-sql on better-sqlite3 `:memory:`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin } from '@objectstack/service-automation';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
// A package publish loads this on first use (`runBuildProbes`); loaded here, no
// case's time limit pays for it.
import '@objectstack/lint';

const text = (name: string) => ({ name, type: 'text' as const });
const statusField = {
  name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
  options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
};
const fields = { name: text('name'), approval_status: statusField };

const step = (id: string, approver: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], approvalStatusField: 'approval_status' },
});

/** Two steps on `object`'s approval field, with a timer between them where `hold`: D5 condition 5. */
function approvalFlow(name: string, object: string, hold: boolean) {
  const nodes: any[] = [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-update' } },
    step('first', 'approver'),
    ...(hold ? [{ id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } }] : []),
    step('second', 'approver2'),
    { id: 'end', type: 'end', label: 'End' },
  ];
  const afterFirst = hold ? 'hold' : 'second';
  return {
    name, label: name, type: 'autolaunched',
    nodes,
    edges: [
      { id: 'e0', source: 'start', target: 'first' },
      { id: 'e1a', source: 'first', target: afterFirst, label: 'approve' },
      { id: 'e1r', source: 'first', target: 'end', label: 'reject' },
      ...(hold ? [{ id: 'e2', source: 'hold', target: 'second' }] : []),
      { id: 'e3a', source: 'second', target: 'end', label: 'approve' },
      { id: 'e3r', source: 'second', target: 'end', label: 'reject' },
    ],
  };
}

describe('[ADR-0162 item 7, N45 as ruled] the opening conditions at the metadata door', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let protocol: any;

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  async function boot() {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new ApprovalsServicePlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    protocol = kernel.getService('protocol');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    (ql.registry as any).installPackage({ id: PKG, name: PKG, version: '1.0.0', type: 'app', namespace: 'crm' }, 'authored');
    await ql.syncSchemas();
  }

  /** An authored package the saves go into, as `POST /packages` installs one. */
  const PKG = 'app.crm';
  const authored = { name: 'crm_note', label: 'Note', sharingModel: 'private', fields };
  const closing = { ...authored, closedStates: { approval_status: ['approved', 'rejected'] } };
  const flowRows = async (name: string) =>
    (await ql.find('sys_metadata', { where: { type: 'flow', name }, context: { isSystem: true } })) as any[];
  const refusalText = (err: any) => JSON.stringify({ message: err?.message, issues: err?.issues ?? err?.details });

  it('refuses an active flow save whose approval holds a pause between two steps on a closing field', async () => {
    await boot();
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: closing, packageId: PKG })).success).toBe(true);
    const err = await protocol.saveMetaItem({
      type: 'flow', name: 'note_wait', item: approvalFlow('note_wait', 'crm_note', true), packageId: PKG,
    }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    // The door's existing authoring refusal: no new error code (S4 of the review of #38527 falls away).
    expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
    expect(refusalText(err)).toContain('approval-closed-state-gap');
    expect(refusalText(err)).toContain('Node hold (wait) of flow note_wait can pause the run between two approval steps of crm_note');
    expect((await flowRows('note_wait')).filter((r) => r.state === 'active')).toEqual([]);
  });

  it('lets an active flow save through that meets every condition', async () => {
    await boot();
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: closing, packageId: PKG })).success).toBe(true);
    const out = await protocol.saveMetaItem({ type: 'flow', name: 'note_ok', item: approvalFlow('note_ok', 'crm_note', false), packageId: PKG });
    expect(out.success).toBe(true);
  });

  it('does not refuse a draft, and refuses its promotion', async () => {
    await boot();
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: closing, packageId: PKG })).success).toBe(true);
    const saved = await protocol.saveMetaItem({
      type: 'flow', name: 'note_wait', item: approvalFlow('note_wait', 'crm_note', true), packageId: PKG, mode: 'draft',
    });
    expect(saved.success).toBe(true);
    const err = await protocol.publishMetaItem({ type: 'flow', name: 'note_wait', packageId: PKG }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(refusalText(err)).toContain('approval-closed-state-gap');
    expect((await flowRows('note_wait')).filter((r) => r.state === 'active')).toEqual([]);
  });

  it('refuses an object save that starts to close on the field of a live approval that pauses between two steps', async () => {
    await boot();
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: authored, packageId: PKG })).success).toBe(true);
    expect((await protocol.saveMetaItem({ type: 'flow', name: 'note_wait', item: approvalFlow('note_wait', 'crm_note', true), packageId: PKG })).success).toBe(true);
    const err = await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: closing, packageId: PKG }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(refusalText(err)).toContain('Node hold (wait) of flow note_wait can pause the run between two approval steps of crm_note');
  });

  it('judges a package publish as it will be live: the closing object and the flow it repairs, in one batch', async () => {
    await boot();
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: authored, packageId: PKG })).success).toBe(true);
    expect((await protocol.saveMetaItem({ type: 'flow', name: 'note_wait', item: approvalFlow('note_wait', 'crm_note', true), packageId: PKG })).success).toBe(true);
    await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: closing, packageId: PKG, mode: 'draft' });
    await protocol.saveMetaItem({ type: 'flow', name: 'note_wait', item: approvalFlow('note_wait', 'crm_note', false), packageId: PKG, mode: 'draft' });
    const out = await protocol.publishPackageDrafts({ packageId: PKG });
    expect(out.failed ?? []).toEqual([]);
    expect(out.success).toBe(true);
  });

  it('refuses a package publish whose object starts to close while the batch leaves the live flow pausing', async () => {
    await boot();
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: authored, packageId: PKG })).success).toBe(true);
    expect((await protocol.saveMetaItem({ type: 'flow', name: 'note_wait', item: approvalFlow('note_wait', 'crm_note', true), packageId: PKG })).success).toBe(true);
    await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: closing, packageId: PKG, mode: 'draft' });
    const out = await protocol.publishPackageDrafts({ packageId: PKG });
    expect(out.success).toBe(false);
    expect(JSON.stringify(out.failed)).toContain('Node hold (wait) of flow note_wait can pause the run between two approval steps of crm_note');
  });
});
