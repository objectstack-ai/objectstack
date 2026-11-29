// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 Execution item 7; #37766 slice N45] The opening check's
 * conditions, reported at the real metadata door: the approvals plugin adds
 * its gates beside each type's owner gate (`addAuthoringGate`) on
 * kernel:ready, and a flow or an object that goes `active` where an approval
 * could not open is refused with a 400 `VALIDATION_FAILED` that names what is
 * missing. A draft is not refused; its promotion is. The read itself, arm by
 * arm, is pinned over fixtures in `approval-publish-check.test.ts`.
 *
 * Real kernel, real ObjectQL engine and metadata protocol, real automation
 * engine, the real approvals plugin, driver-sql on better-sqlite3 `:memory:`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalsServicePlugin } from './approvals-plugin.js';

const text = (name: string) => ({ name, type: 'text' as const });
const statusField = {
  name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
  options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
};
const fields = { name: text('name'), approval_status: statusField };
/** Closes on its approval's outcome, and meets every condition of D5. */
const invoice = { name: 'crm_invoice', label: 'Invoice', fields, closedStates: { approval_status: ['approved', 'rejected'] } };
/** Declares no closed state. */
const memo = { name: 'crm_memo', label: 'Memo', fields };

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

describe('[ADR-0162 item 7, N45] the opening check reported at publish', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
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
    automation = kernel.getService<AutomationEngine>('automation');
    protocol = kernel.getService('protocol');

    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    // The plugin registers its own `sys_approval_*` objects.
    for (const def of [invoice, memo]) ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await ql.syncSchemas();
  }

  /** An authored package the batch tests save their drafts into, as `POST /packages` installs one. */
  const PKG = 'app.crm';
  function installPackage() {
    (ql.registry as any).installPackage({ id: PKG, name: PKG, version: '1.0.0', type: 'app', namespace: 'crm' }, 'authored');
  }

  const flowRows = async (name: string) =>
    (await ql.find('sys_metadata', { where: { type: 'flow', name }, context: { isSystem: true } })) as any[];

  it('the plugin adds its gates beside the owner gates on kernel:ready', async () => {
    await boot();
    expect(typeof protocol.addAuthoringGate).toBe('function');
    const added = (protocol as { additionalAuthoringGates: Map<string, unknown[]> }).additionalAuthoringGates;
    expect(added.get('flow')).toHaveLength(1);
    expect(added.get('object')).toHaveLength(1);
  });

  it('refuses an active save of a flow whose approval holds a pause between two steps on a closing field', async () => {
    await boot();
    const err = await protocol.saveMetaItem({
      type: 'flow', name: 'invoice_wait', item: approvalFlow('invoice_wait', 'crm_invoice', true),
    }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(400);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.message).toContain('flow invoice_wait was not published');
    expect(err.message).toContain('Node hold (wait) of flow invoice_wait can pause the run between two approval steps of crm_invoice');
    expect((await flowRows('invoice_wait')).filter((r) => r.state === 'active')).toEqual([]);
  });

  it('words the refusal in the locale the door states', async () => {
    await boot();
    const err = await protocol.saveMetaItem({
      type: 'flow', name: 'invoice_wait', item: approvalFlow('invoice_wait', 'crm_invoice', true), userTextLocales: ['zh-CN'],
    }).catch((e: any) => e);
    expect(err.status).toBe(400);
    expect(err.userMessage).toMatch(/^flow invoice_wait 没有发布：/);
  });

  it('lets a flow through that meets every condition', async () => {
    await boot();
    const out = await protocol.saveMetaItem({ type: 'flow', name: 'invoice_ok', item: approvalFlow('invoice_ok', 'crm_invoice', false) });
    expect(out.success).toBe(true);
  });

  it('does not refuse a flow on an object that declares no closed state', async () => {
    await boot();
    const out = await protocol.saveMetaItem({ type: 'flow', name: 'memo_wait', item: approvalFlow('memo_wait', 'crm_memo', true) });
    expect(out.success).toBe(true);
  });

  it('does not refuse a draft, and refuses its promotion', async () => {
    await boot();
    const saved = await protocol.saveMetaItem({
      type: 'flow', name: 'invoice_wait', item: approvalFlow('invoice_wait', 'crm_invoice', true), mode: 'draft',
    });
    expect(saved.success).toBe(true);
    const err = await protocol.publishMetaItem({ type: 'flow', name: 'invoice_wait' }).catch((e: any) => e);
    expect(err.status).toBe(400);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect((await flowRows('invoice_wait')).filter((r) => r.state === 'active')).toEqual([]);
  });

  it('refuses an object that starts to close on its approval field where a held approval holds a pause between two steps', async () => {
    await boot();
    // An object authored here (the code-registered ones are sealed), first
    // with no closed state, and an approval flow on it the engine holds.
    const authored = { name: 'crm_note', label: 'Note', sharingModel: 'private', fields };
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: authored })).success).toBe(true);
    automation.registerFlow('note_wait', approvalFlow('note_wait', 'crm_note', true) as any);
    const err = await protocol.saveMetaItem({
      type: 'object', name: 'crm_note', item: { ...authored, closedStates: { approval_status: ['approved', 'rejected'] } },
    }).catch((e: any) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(400);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.message).toContain('object crm_note was not published');
    expect(err.message).toContain('Node hold (wait) of flow note_wait can pause the run between two approval steps of crm_note');
  });

  it('judges a package publish as it will be live: the object that starts to close and the flow it repairs, in one batch', async () => {
    await boot();
    installPackage();
    const authored = { name: 'crm_note', label: 'Note', sharingModel: 'private', fields };
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: authored, packageId: PKG })).success).toBe(true);
    automation.registerFlow('note_wait', approvalFlow('note_wait', 'crm_note', true) as any);
    // Both orders: the object promoted before the flow it repairs, and after.
    await protocol.saveMetaItem({
      type: 'object', name: 'crm_note', packageId: PKG, mode: 'draft',
      item: { ...authored, closedStates: { approval_status: ['approved', 'rejected'] } },
    });
    await protocol.saveMetaItem({ type: 'flow', name: 'note_wait', packageId: PKG, mode: 'draft', item: approvalFlow('note_wait', 'crm_note', false) });
    const out = await protocol.publishPackageDrafts({ packageId: PKG });
    expect(out.failed ?? []).toEqual([]);
    expect(out.success).toBe(true);
  });

  it('refuses a package publish whose object starts to close while the batch leaves the held flow pausing', async () => {
    await boot();
    installPackage();
    const authored = { name: 'crm_note', label: 'Note', sharingModel: 'private', fields };
    expect((await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: authored, packageId: PKG })).success).toBe(true);
    automation.registerFlow('note_wait', approvalFlow('note_wait', 'crm_note', true) as any);
    await protocol.saveMetaItem({
      type: 'object', name: 'crm_note', packageId: PKG, mode: 'draft',
      item: { ...authored, closedStates: { approval_status: ['approved', 'rejected'] } },
    });
    const out = await protocol.publishPackageDrafts({ packageId: PKG });
    expect(out.success).toBe(false);
    expect(JSON.stringify(out.failed)).toContain('Node hold (wait) of flow note_wait can pause the run between two approval steps of crm_note');
  });
});
