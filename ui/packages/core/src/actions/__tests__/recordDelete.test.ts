/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The shared record-delete core (objectui#10383), pinned at the unit
 * level: the question, the single delete, the bulk delete and the partial
 * failure — with the runner-facing result
 * shape each path returns, because the console registers `run` as its action
 * runner's `delete` handler and those shapes are what keep the runner from
 * toasting a second time.
 *
 * The translator echoes the key (plus `|defaultValue` when one is passed) so
 * each assertion names the copy it expects without depending on a pack.
 */

import { describe, it, expect, vi } from 'vitest';
import { recordDelete } from '../recordDelete';

const t = (key: string, options?: Record<string, unknown>) => {
  const vars = { ...(options ?? {}) };
  delete vars.defaultValue;
  const suffix = Object.keys(vars).length ? ` ${JSON.stringify(vars)}` : '';
  return `${key}${suffix}`;
};

function harness(opts: {
  objectName?: string;
  failIds?: string[];
} = {}) {
  const failIds = opts.failIds ?? [];
  const dataSource = {
    delete: vi.fn(async (_resource: string, id: string) => {
      if (failIds.includes(id)) throw new Error(`refused ${id}`);
      return true;
    }),
  };
  const toast = { success: vi.fn(), error: vi.fn() };
  const onRefresh = vi.fn();
  const deps = {
    objectName: opts.objectName ?? 'crm_lead',
    label: 'Lead',
    t,
    dataSource,
    toast,
    onRefresh,
  };
  return { deps, dataSource, toast, onRefresh };
}

describe('recordDelete.confirmText', () => {
  it('with no object named, keeps the question that says the delete is permanent', () => {
    expect(recordDelete.confirmText({ t })).toBe('objectActions.deleteConfirm');
  });
});

/**
 * objectui#11695 — the delete confirmation names what it deletes. The title
 * names ONE record by the ADR-0079 resolver (reading the object's declared
 * `nameField` when the host hands the definition) plus the object label, or
 * counts a batch; the confirm button is the delete verb, never the generic
 * "Continue"; the body is `confirmText`'s question.
 */
describe('recordDelete.confirmCopy (objectui#11695)', () => {
  const PRODUCT = {
    name: 'crm_product',
    label: 'Product',
    nameField: 'product_name',
    fields: { product_name: { type: 'text' }, name: { type: 'text' } },
  };

  it('names ONE record by its declared name field and the object label, and confirms with the delete verb', () => {
    const copy = recordDelete.confirmCopy(
      { objectName: 'crm_product', t, label: 'Product', objectDef: PRODUCT },
      { record: { id: 'p1', product_name: 'QA Widget 0', name: 'SKU-1' } },
    );
    expect(copy).toEqual({
      title: 'objectActions.deleteConfirmTitle {"label":"Product","name":"QA Widget 0"}',
      // A business object's delete goes to the recycle bin (ADR-0148): the
      // question alone, pinned with its platform control below.
      message: 'objectActions.deleteConfirmQuestion',
      confirmText: 'objectActions.deleteConfirmButton',
    });
  });

  it('without the definition, the resolver reads the record itself (control: the name field above was READ)', () => {
    const copy = recordDelete.confirmCopy(
      { objectName: 'crm_product', t, label: 'Product' },
      { record: { id: 'p1', product_name: 'QA Widget 0', name: 'SKU-1' } },
    );
    expect(copy.title).toBe('objectActions.deleteConfirmTitle {"label":"Product","name":"SKU-1"}');
  });

  it('a row with no name reads by the resolver floor, never a blank', () => {
    const copy = recordDelete.confirmCopy(
      { objectName: 'crm_product', t, label: 'Product', objectDef: PRODUCT },
      { record: { id: 'p9' } },
    );
    expect(copy.title).toBe('objectActions.deleteConfirmTitle {"label":"Product","name":"Record #p9"}');
  });

  it('counts a batch in the title and asks the batch question', () => {
    const copy = recordDelete.confirmCopy({ objectName: 'crm_lead', t, label: 'Lead' }, { count: 3 });
    expect(copy).toEqual({
      title: 'objectActions.bulkDeleteConfirmTitle {"count":3,"label":"Lead"}',
      message: 'console.objectView.bulkDeleteQuestion {"count":3}',
      confirmText: 'objectActions.deleteConfirmButton',
    });
  });
});

describe('recordDelete.run — one record', () => {
  it('deletes, refreshes, toasts success, and returns the silent success the runner expects', async () => {
    const { deps, dataSource, toast, onRefresh } = harness();
    const res = await recordDelete.run(deps, { params: { recordId: 'l1' } });

    expect(dataSource.delete).toHaveBeenCalledTimes(1);
    expect(dataSource.delete).toHaveBeenCalledWith('crm_lead', 'l1', { onRecycleBinEntry: expect.any(Function) });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('objectActions.deleteSuccess {"label":"Lead"}');
    expect(toast.error).not.toHaveBeenCalled();
    expect(res).toEqual({ success: true, reload: true, silent: true });
  });

  it('a refused delete toasts the failure with its message, does not refresh, and returns no `error`', async () => {
    const { deps, toast, onRefresh } = harness({ failIds: ['l1'] });
    const res = await recordDelete.run(deps, { params: { recordId: 'l1' } });

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('objectActions.deleteFailed {"label":"Lead"}', {
      description: 'refused l1',
    });
    expect(onRefresh).not.toHaveBeenCalled();
    expect(res).toEqual({ success: false });
  });

  it('reads the id off `params.record`, then a single `params.records` entry, then the legacy top-level `recordId`', async () => {
    const a = harness();
    await recordDelete.run(a.deps, { params: { record: { id: 'from-record' } } });
    expect(a.dataSource.delete).toHaveBeenCalledWith('crm_lead', 'from-record', { onRecycleBinEntry: expect.any(Function) });

    const b = harness();
    await recordDelete.run(b.deps, { params: { records: [{ id: 'only-one' }] } });
    expect(b.dataSource.delete).toHaveBeenCalledWith('crm_lead', 'only-one', { onRecycleBinEntry: expect.any(Function) });

    const c = harness();
    await recordDelete.run(c.deps, { recordId: 'legacy' });
    expect(c.dataSource.delete).toHaveBeenCalledWith('crm_lead', 'legacy', { onRecycleBinEntry: expect.any(Function) });
  });

  it('with no id at all, deletes nothing and returns the `error` for the runner to report', async () => {
    const { deps, dataSource, toast } = harness();
    const res = await recordDelete.run(deps, { params: {} });

    expect(dataSource.delete).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(res).toEqual({ success: false, error: 'objectActions.noRecordId' });
  });
});

describe('recordDelete.run — several records', () => {
  it('deletes each record, refreshes once, and toasts ONE summary', async () => {
    const { deps, dataSource, toast, onRefresh } = harness();
    const res = await recordDelete.run(deps, {
      params: { records: [{ id: 'a' }, { id: 'b' }, { name: 'no id — skipped' }] },
    });

    expect(dataSource.delete).toHaveBeenCalledTimes(2);
    expect(dataSource.delete).toHaveBeenCalledWith('crm_lead', 'a');
    expect(dataSource.delete).toHaveBeenCalledWith('crm_lead', 'b');
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      'objectActions.bulkDeleteSuccess {"count":2,"label":"Lead"}',
    );
    expect(res).toEqual({ success: true, reload: true, silent: true });
  });

  it('a partial failure toasts "N deleted, M failed" once, still refreshes, and returns no `error`', async () => {
    const { deps, dataSource, toast, onRefresh } = harness({ failIds: ['b'] });
    const res = await recordDelete.run(deps, { params: { records: [{ id: 'a' }, { id: 'b' }] } });

    expect(dataSource.delete).toHaveBeenCalledTimes(2);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      'objectActions.bulkDeletePartial {"succeeded":1,"failed":1}',
      { description: 'refused b' },
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(res).toEqual({ success: false });
  });
});

/**
 * objectstack-ai/objectstack#37758 — a batch with refusals said only
 * "0 deleted, 4 failed": each refusal's reason (the server's localized
 * sentence, which the one-record toast shows) was dropped. The summary title
 * keeps its counts; the description gives the reasons, one line per distinct
 * reason, led by the names of the records it refused.
 */
describe('recordDelete.run — a batch with refusals names the reasons (objectstack#37758)', () => {
  const EVENT = { name: 'crm_event', label: 'Event', nameField: 'name', fields: { name: { type: 'text' } } };
  const RESTRICT = 'This event is still referenced by attendee records. Delete or reassign them first.';

  /** A data source that refuses the ids in `refusals` with the error given there. */
  function refusing(refusals: Record<string, unknown>, objectDef: unknown = EVENT) {
    const h = harness();
    h.dataSource.delete.mockImplementation(async (_resource: string, id: string) => {
      if (id in refusals) throw refusals[id];
      return true;
    });
    return { ...h, deps: { ...h.deps, objectDef } };
  }

  const ev = (id: string, name?: string) => (name ? { id, name } : { id });

  it('an all-refused batch for one reason reads as that reason, with the records it refused', async () => {
    const c = refusing({ e1: new Error(RESTRICT), e2: new Error(RESTRICT), e3: new Error(RESTRICT), e4: new Error(RESTRICT) });
    await recordDelete.run(c.deps, {
      params: { records: [ev('e1', 'Kickoff'), ev('e2', 'Review'), ev('e3', 'Launch'), ev('e4', 'Retro')] },
    });

    expect(c.toast.error).toHaveBeenCalledTimes(1);
    expect(c.toast.error).toHaveBeenCalledWith('objectActions.bulkDeletePartial {"succeeded":0,"failed":4}', {
      description: `objectActions.bulkDeleteRefusedNamed {"names":"Kickoff, Review, Launch +1","reason":"${RESTRICT}"}`,
    });
  });

  it('a mixed batch: one line per distinct reason, in the order handed in; the deleted record is not named', async () => {
    const c = refusing({ e2: new Error(RESTRICT), e3: new Error('Record is locked'), e4: new Error(RESTRICT) });
    await recordDelete.run(c.deps, {
      params: { records: [ev('e1', 'Kickoff'), ev('e2', 'Review'), ev('e3', 'Launch'), ev('e4', 'Retro')] },
    });

    expect(c.toast.error).toHaveBeenCalledWith('objectActions.bulkDeletePartial {"succeeded":1,"failed":3}', {
      description: [
        `objectActions.bulkDeleteRefusedNamed {"names":"Review, Retro","reason":"${RESTRICT}"}`,
        'objectActions.bulkDeleteRefusedNamed {"names":"Launch","reason":"Record is locked"}',
      ].join('\n'),
    });
  });

  it('records with no name: the reason reads alone, since the title already counts them', async () => {
    const c = refusing({ x1: new Error(RESTRICT), x2: new Error(RESTRICT) }, undefined);
    await recordDelete.run(c.deps, { params: { records: [{ id: 'x1' }, { id: 'x2' }] } });

    expect(c.toast.error).toHaveBeenCalledWith('objectActions.bulkDeletePartial {"succeeded":0,"failed":2}', {
      description: RESTRICT,
    });
  });

  it('past three reasons the rest are counted, not listed', async () => {
    const c = refusing({ a: new Error('r1'), b: new Error('r2'), c: new Error('r3'), d: new Error('r4'), e: new Error('r5') }, undefined);
    await recordDelete.run(c.deps, { params: { records: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })) } });

    expect(c.toast.error).toHaveBeenCalledWith('objectActions.bulkDeletePartial {"succeeded":0,"failed":5}', {
      description: ['r1', 'r2', 'r3', 'objectActions.bulkDeleteMoreReasons {"more":2}'].join('\n'),
    });
  });

  it("an external datasource's refusal reads as the read-only sentence, as the one-record toast reads it", async () => {
    const external = Object.assign(new Error('EXTERNAL_WRITE_FORBIDDEN: datasource flags …'), { code: 'EXTERNAL_WRITE_FORBIDDEN' });
    const c = refusing({ a: external, b: external }, undefined);
    await recordDelete.run(c.deps, { params: { records: [{ id: 'a' }, { id: 'b' }] } });

    expect(c.toast.error).toHaveBeenCalledWith('objectActions.bulkDeletePartial {"succeeded":0,"failed":2}', {
      description: 'form.readOnlyExternalSource',
    });
  });

  it('a refusal with words marked for the user reads as those words, not as its message (objectstack#45450)', async () => {
    const locked = Object.assign(new Error('RECORD_LOCKED: Event "e1" is locked by an approval'), {
      userMessage: 'Event "e1" is locked by an approval',
    });
    const c = refusing({ a: locked, b: new Error(RESTRICT) }, undefined);
    await recordDelete.run(c.deps, { params: { records: [{ id: 'a' }, { id: 'b' }] } });
    expect(c.toast.error).toHaveBeenCalledWith(expect.any(String), {
      description: `Event "e1" is locked by an approval\n${RESTRICT}`,
    });
  });

  it('CONTROL — refusals that carry no message keep the bare count toast, with no description', async () => {
    const c = refusing({ a: new Error(''), b: { status: 500 } }, undefined);
    await recordDelete.run(c.deps, { params: { records: [{ id: 'a' }, { id: 'b' }] } });

    expect(c.toast.error).toHaveBeenCalledTimes(1);
    expect(c.toast.error).toHaveBeenCalledWith('objectActions.bulkDeletePartial {"succeeded":0,"failed":2}');
  });

  it('one refused record reads as the words marked for the user, on the error or in its details (objectstack#45485)', async () => {
    const words = 'This invoice is closed, so it cannot be deleted';
    const onError = Object.assign(new Error('RECORD_CLOSED: crm_event e1'), { userMessage: words });
    const inDetails = Object.assign(new Error('RECORD_CLOSED: crm_event e1'), { details: { userMessage: words } });
    for (const refusal of [onError, inDetails]) {
      const c = refusing({ e1: refusal });
      await recordDelete.run(c.deps, { params: { record: ev('e1', 'Kickoff') }, recordId: 'e1' });
      expect(c.toast.error).toHaveBeenCalledTimes(1);
      expect(c.toast.error).toHaveBeenCalledWith('objectActions.deleteFailed {"label":"Lead"}', { description: words });
    }
  });

  it("CONTROL — one refused record of an external datasource still reads as the read-only sentence", async () => {
    const c = refusing({
      e1: Object.assign(new Error('EXTERNAL_WRITE_FORBIDDEN: datasource flags …'), { code: 'EXTERNAL_WRITE_FORBIDDEN' }),
    });
    await recordDelete.run(c.deps, { params: { record: ev('e1', 'Kickoff') }, recordId: 'e1' });
    expect(c.toast.error).toHaveBeenCalledWith('objectActions.deleteFailed {"label":"Lead"}', {
      description: 'form.readOnlyExternalSource',
    });
  });

  it('a delete the server crashed on asks for the shared sentence, not the fixed phrase (objectstack#46557)', async () => {
    const c = refusing({ e1: Object.assign(new Error('Internal server error'), { httpStatus: 500, code: 'INTERNAL_ERROR' }) });
    await recordDelete.run(c.deps, { params: { record: ev('e1', 'Kickoff') }, recordId: 'e1' });
    const [, data] = c.toast.error.mock.calls[0];
    expect(data?.description).toContain('actions.serverFault');
    expect(data?.description).not.toContain('Internal server error');
  });

  it('CONTROL — the one-record refusal toast is unchanged', async () => {
    const c = refusing({ e1: new Error(RESTRICT) });
    await recordDelete.run(c.deps, { params: { record: ev('e1', 'Kickoff') }, recordId: 'e1' });

    expect(c.toast.error).toHaveBeenCalledWith('objectActions.deleteFailed {"label":"Lead"}', { description: RESTRICT });
  });
});


/**
 * objectstack-ai/objectstack#27823 — the delete is permanent and the success
 * toast names what went. The name comes from the same ADR-0079 resolver the
 * confirm title reads; the resolver's `Record #id` floor is not a name, so a
 * nameless record keeps the object-label toast. A batch keeps its count.
 */
describe('recordDelete.successText and the one-record toast (objectstack#27823)', () => {
  const TASK = {
    name: 'crm_task',
    label: 'Task',
    nameField: 'subject',
    fields: { subject: { type: 'text' }, name: { type: 'text' } },
  };

  it('names the record by its declared name field and the object label', () => {
    expect(
      recordDelete.successText(
        { t, label: 'Task', objectDef: TASK },
        { id: 't1', subject: 'Website Relaunch', name: 'T-1' },
      ),
    ).toBe('objectActions.deletedNamed {"label":"Task","name":"Website Relaunch"}');
  });

  it('a record with nothing nameable keeps the object-label toast, never "Record #id"', () => {
    expect(recordDelete.successText({ t, label: 'Task', objectDef: TASK }, { id: 't9' })).toBe(
      'objectActions.deleteSuccess {"label":"Task"}',
    );
    expect(recordDelete.successText({ t, label: 'Task' }, null)).toBe('objectActions.deleteSuccess {"label":"Task"}');
  });

  it('run names the row it was handed in `params.record`', async () => {
    const { deps, toast } = harness();
    await recordDelete.run(
      { ...deps, label: 'Task', objectDef: TASK },
      { params: { recordId: 't1', record: { id: 't1', subject: 'Website Relaunch' } } },
    );
    expect(toast.success).toHaveBeenCalledWith('objectActions.deletedNamed {"label":"Task","name":"Website Relaunch"}');
  });

  it('control: a batch toast keeps its count and names no record', async () => {
    const { deps, toast } = harness();
    await recordDelete.run(
      { ...deps, label: 'Task', objectDef: TASK },
      { params: { records: [{ id: 'a', subject: 'One' }, { id: 'b', subject: 'Two' }] } },
    );
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('objectActions.bulkDeleteSuccess {"count":2,"label":"Task"}');
  });
});

/**
 * objectstack#30239 (ADR-0148) — a by-id delete of a business record goes to
 * the recycle bin. Its confirm asks the question alone; a platform object
 * keeps the permanent copy. The one-record toast carries an Undo ONLY when
 * the delete wrote an entry (`onRecycleBinEntry`) and the host passed
 * `restore`; the Undo restores that entry — never a create — and a refused
 * restore toasts its reason, not a generic failure.
 */
describe('recordDelete and the recycle bin (objectstack#30239)', () => {
  function binHarness(opts: { entryId?: string; restoreError?: unknown; withRestore?: boolean; report?: Record<string, unknown> } = {}) {
    const dataSource = {
      delete: vi.fn(async (_resource: string, _id: string, o?: { onRecycleBinEntry?: (id: string) => void }) => {
        if (opts.entryId) o?.onRecycleBinEntry?.(opts.entryId);
        return true;
      }),
      create: vi.fn(),
    };
    const restore = vi.fn(async (_entryId: string) => {
      if (opts.restoreError) throw opts.restoreError;
      return { entryId: opts.entryId, ...opts.report };
    });
    const toast = { success: vi.fn(), error: vi.fn() };
    const onRefresh = vi.fn();
    const deps = {
      objectName: 'crm_lead',
      label: 'Lead',
      t,
      dataSource,
      toast,
      onRefresh,
      ...(opts.withRestore === false ? {} : { restore }),
      refusalLabels: { objectLabel: (name: string) => (name === 'crm_account' ? 'Account' : undefined) },
    };
    return { deps, dataSource, restore, toast, onRefresh };
  }
  const ROW = { params: { recordId: 'l1', record: { id: 'l1', name: 'Ada' } } };

  it('a business object asks the question alone; a platform object keeps the permanent copy (one and batch)', () => {
    const business = recordDelete.confirmCopy({ objectName: 'crm_lead', t, label: 'Lead' }, { record: { id: 'l1' } });
    const platform = recordDelete.confirmCopy({ objectName: 'sys_user', t, label: 'User' }, { record: { id: 'u1' } });
    expect(business.message).toBe('objectActions.deleteConfirmQuestion');
    expect(platform.message).toBe('objectActions.deleteConfirm');
    expect(recordDelete.confirmCopy({ objectName: 'crm_lead', t, label: 'Lead' }, { count: 2 }).message)
      .toBe('console.objectView.bulkDeleteQuestion {"count":2}');
    for (const name of ['sys_user', 'cloud_plan', 'ai_agent']) {
      expect(recordDelete.confirmCopy({ objectName: name, t, label: 'X' }, { count: 2 }).message)
        .toBe('console.objectView.bulkDeleteConfirm {"count":2}');
    }
  });

  it('round trip: the toast carries Undo, which restores the entry (never a create), refreshes and names the record', async () => {
    const { deps, dataSource, restore, toast, onRefresh } = binHarness({ entryId: 'rb1' });
    const res = await recordDelete.run(deps, ROW);
    expect(res).toEqual({ success: true, reload: true, silent: true });
    expect(dataSource.delete).toHaveBeenCalledWith('crm_lead', 'l1', { onRecycleBinEntry: expect.any(Function) });

    expect(toast.success).toHaveBeenCalledTimes(1);
    const [message, data] = toast.success.mock.calls[0];
    expect(message).toBe('objectActions.movedToRecycleBinNamed {"label":"Lead","name":"Ada"}');
    expect(data.action.label).toBe('actions.undo');
    expect(restore).not.toHaveBeenCalled();

    data.action.onClick();
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith('rb1');
    expect(dataSource.create).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(toast.success.mock.calls[1]).toEqual(['objectActions.restoredNamed {"label":"Lead","name":"Ada"}']);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('an undo that took deleted records out of fields names each once, by label, on the same toast (objectstack#47088)', async () => {
    const gone = (object: string, id: string, field: string) => ({ object, id, field });
    const { deps, toast } = binHarness({
      entryId: 'rb1',
      report: { emptied: [gone('crm_account', 'a1', 'owner'), gone('crm_note', 'n1', 'author'), gone('crm_note', 'n2', 'author')] },
    });
    await recordDelete.run(deps, ROW);
    toast.success.mock.calls[0][1].action.onClick();
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
    const entry = (object: string, field: string) => `objectActions.deleteClearsEntry ${JSON.stringify({ object, field })}`;
    expect(toast.success.mock.calls[1]).toEqual(['objectActions.restoredNamed {"label":"Lead","name":"Ada"}', {
      description: `objectActions.restoredEmptied ${JSON.stringify({ fields: `${entry('Account', 'owner')}, ${entry('crm_note', 'author')}` })}`,
    }]);
  });

  it('a refused undo toasts the refusal sentence for its code, not the server message', async () => {
    const refusal = Object.assign(new Error('raw server text'), {
      code: 'RESTORE_PARENT_IN_RECYCLE_BIN',
      details: { object: 'crm_lead', parentObject: 'crm_account', parentId: 'a1', parentEntryId: 'rb0' },
    });
    const { deps, toast, onRefresh } = binHarness({ entryId: 'rb1', restoreError: refusal });
    await recordDelete.run(deps, ROW);
    toast.success.mock.calls[0][1].action.onClick();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith('objectActions.restoreFailed {"label":"Lead"}', {
      description: 'recycleBin.refusal.parentInRecycleBin {"object":"crm_lead","parent":"Account","field":""}',
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('control: an undo refused with a code nobody names keeps the server message', async () => {
    const other = Object.assign(new Error('raw server text'), { code: 'SOMETHING_ELSE' });
    const { deps, toast } = binHarness({ entryId: 'rb1', restoreError: other });
    await recordDelete.run(deps, ROW);
    toast.success.mock.calls[0][1].action.onClick();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith('objectActions.restoreFailed {"label":"Lead"}', { description: 'raw server text' });
  });

  it('control: a delete whose answer carries no entry keeps today\'s toast, byte for byte', async () => {
    const { deps, toast } = binHarness({ entryId: undefined });
    await recordDelete.run(deps, ROW);
    expect(toast.success.mock.calls).toEqual([['objectActions.deletedNamed {"label":"Lead","name":"Ada"}']]);
  });

  it('control: a batch keeps its summary toast with no Undo', async () => {
    const { deps, toast } = binHarness({ entryId: 'rb1' });
    await recordDelete.run(deps, { params: { records: [{ id: 'a' }, { id: 'b' }] } });
    expect(toast.success.mock.calls).toEqual([['objectActions.bulkDeleteSuccess {"count":2,"label":"Lead"}']]);
  });
});

/**
 * objectstack#39439 item 11 — the toast is where a person learns the record was
 * kept (ADR-0148 D4). Every one-record delete asks for the entry id; when the
 * answer carries one the toast says the record went to the recycle bin, for
 * every caller, and only a host that passed `restore` adds Undo. An answer with
 * none keeps today's toast byte for byte: absent means nothing was kept.
 */
describe('the one-record delete toast says the record went to the recycle bin (objectstack#39439)', () => {
  function deps39439(opts: { entryId?: string; withRestore: boolean; objectName?: string }) {
    const dataSource = {
      delete: vi.fn(async (_resource: string, _id: string, o?: { onRecycleBinEntry?: (id: string) => void }) => {
        if (opts.entryId) o?.onRecycleBinEntry?.(opts.entryId);
        return true;
      }),
    };
    const toast = { success: vi.fn(), error: vi.fn() };
    const restore = vi.fn(async () => ({}));
    return {
      dataSource,
      toast,
      restore,
      deps: {
        objectName: opts.objectName ?? 'crm_lead',
        label: 'Lead',
        t,
        dataSource,
        toast,
        onRefresh: vi.fn(),
        ...(opts.withRestore ? { restore } : {}),
      },
    };
  }
  const ASK = { onRecycleBinEntry: expect.any(Function) };
  const NAMED = { params: { recordId: 'l1', record: { id: 'l1', name: 'Ada' } } };

  it('a caller who may not restore is still asked for the entry, and told the record went to the recycle bin, with no Undo', async () => {
    const { deps, dataSource, toast } = deps39439({ entryId: 'rb1', withRestore: false });
    await recordDelete.run(deps, NAMED);
    expect(dataSource.delete.mock.calls).toEqual([['crm_lead', 'l1', ASK]]);
    expect(toast.success.mock.calls).toEqual([['objectActions.movedToRecycleBinNamed {"label":"Lead","name":"Ada"}']]);
  });

  it('a caller who may restore reads the same sentence, with Undo', async () => {
    const { deps, toast } = deps39439({ entryId: 'rb1', withRestore: true });
    await recordDelete.run(deps, NAMED);
    expect(toast.success).toHaveBeenCalledTimes(1);
    const [message, data] = toast.success.mock.calls[0];
    expect(message).toBe('objectActions.movedToRecycleBinNamed {"label":"Lead","name":"Ada"}');
    expect(data.action.label).toBe('actions.undo');
  });

  it('a host that can open the recycle bin gets a button for it, beside Undo or alone (objectstack#47369)', async () => {
    for (const withRestore of [true, false]) {
      const { deps, toast, restore } = deps39439({ entryId: 'rb1', withRestore });
      const openRecycleBin = vi.fn();
      await recordDelete.run({ ...deps, openRecycleBin }, NAMED);
      const [, data] = toast.success.mock.calls[0];
      expect(data.cancel.label).toBe('objectActions.recycleBin');
      expect(data.action?.label).toBe(withRestore ? 'actions.undo' : undefined);
      data.cancel.onClick();
      expect(openRecycleBin).toHaveBeenCalledTimes(1);
      expect(restore).not.toHaveBeenCalled();
    }
  });

  it('CONTROL: an answer with no entry offers no such button', async () => {
    const { deps, toast } = deps39439({ entryId: undefined, withRestore: true });
    await recordDelete.run({ ...deps, openRecycleBin: vi.fn() }, NAMED);
    expect(toast.success.mock.calls).toEqual([['objectActions.deletedNamed {"label":"Lead","name":"Ada"}']]);
  });

  it('a record with nothing nameable reads by the object label', async () => {
    const { deps, toast } = deps39439({ entryId: 'rb1', withRestore: false });
    await recordDelete.run(deps, { params: { recordId: 'l1' } });
    expect(toast.success.mock.calls).toEqual([['objectActions.movedToRecycleBin {"label":"Lead"}']]);
  });

  it('CONTROL: an answer with no entry keeps today\'s toast byte for byte, for either caller', async () => {
    for (const withRestore of [false, true]) {
      const { deps, dataSource, toast } = deps39439({ entryId: undefined, withRestore });
      await recordDelete.run(deps, NAMED);
      expect(dataSource.delete.mock.calls).toEqual([['crm_lead', 'l1', ASK]]);
      expect(toast.success.mock.calls).toEqual([['objectActions.deletedNamed {"label":"Lead","name":"Ada"}']]);
    }
  });

  it('CONTROL: a batch keeps its summary toast and asks for no entry', async () => {
    const { deps, dataSource, toast } = deps39439({ entryId: 'rb1', withRestore: true });
    await recordDelete.run(deps, { params: { records: [{ id: 'a' }, { id: 'b' }] } });
    expect(dataSource.delete.mock.calls).toEqual([['crm_lead', 'a'], ['crm_lead', 'b']]);
    expect(toast.success.mock.calls).toEqual([['objectActions.bulkDeleteSuccess {"count":2,"label":"Lead"}']]);
  });

  it('a host with no translation still reads an English sentence (the inline default)', async () => {
    const bare = (key: string, o?: Record<string, unknown>) =>
      typeof o?.defaultValue === 'string'
        ? o.defaultValue.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(o[k]))
        : key;
    const named = deps39439({ entryId: 'rb1', withRestore: false });
    await recordDelete.run({ ...named.deps, t: bare }, NAMED);
    expect(named.toast.success.mock.calls).toEqual([['Lead "Ada" moved to the recycle bin']]);
    const nameless = deps39439({ entryId: 'rb1', withRestore: false });
    await recordDelete.run({ ...nameless.deps, t: bare }, { params: { recordId: 'l1' } });
    expect(nameless.toast.success.mock.calls).toEqual([['Lead moved to the recycle bin']]);
  });
});

/**
 * objectstack#40996 — `deleteOwn`, the owner's delete door the host binds for
 * a caller with no `delete` grant (a member on `sys_task` / `sys_note`): every
 * row of the request goes through it, never the data door; it asks for no
 * recycle-bin entry; a refused row is reported with the door's own sentence.
 */
describe('recordDelete.run through the owner door (objectstack#40996)', () => {
  it('one record: the door removes it, the data door is never called, and the plain toast shows', async () => {
    const { deps, dataSource, toast, onRefresh } = harness({ objectName: 'sys_task' });
    const deleteOwn = vi.fn(async () => ({ deleted: true }));
    const result = await recordDelete.run({ ...deps, label: 'Task', deleteOwn }, { params: { recordId: 't1' } });
    expect(deleteOwn).toHaveBeenCalledWith('t1');
    expect(dataSource.delete).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('objectActions.deleteSuccess {"label":"Task"}');
    expect(result).toEqual({ success: true, reload: true, silent: true });
  });

  it("several records: each through the door; another member's row is refused with the door's sentence", async () => {
    const { deps, dataSource, toast } = harness({ objectName: 'sys_note' });
    const deleteOwn = vi.fn(async (id: string) => {
      if (id === 'n2') throw new Error("You cannot delete this note: it is another member's note.");
      return { deleted: true };
    });
    const result = await recordDelete.run(
      { ...deps, label: 'Note', deleteOwn },
      { params: { records: [{ id: 'n1' }, { id: 'n2' }] } },
    );
    expect(deleteOwn.mock.calls.map((c) => c[0])).toEqual(['n1', 'n2']);
    expect(dataSource.delete).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      'objectActions.bulkDeletePartial {"succeeded":1,"failed":1}',
      { description: "You cannot delete this note: it is another member's note." },
    );
    expect(result).toEqual({ success: false });
  });

  it('CONTROL: with no door bound, the data door deletes as before', async () => {
    const { deps, dataSource } = harness({ objectName: 'sys_task' });
    await recordDelete.run(deps, { params: { recordId: 't1' } });
    expect(dataSource.delete).toHaveBeenCalledWith('sys_task', 't1', { onRecycleBinEntry: expect.any(Function) });
  });
});
