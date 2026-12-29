/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39419 (ruling 7406165681, option A): the recipient cell of a
 * sharing grant marks a user the access-explain door positively denies read
 * on the shared object, from the door's answer alone.
 *
 * Every mark case carries its control:
 *   - a mark only on a positive object-layer denial; a refused, failed or
 *     malformed ask, an answer decided at another layer, and a grant all draw
 *     the cell as it was;
 *   - share rows ask about the row's record, in one batch per (user, object)
 *     split under the server's cap; a rule row asks about the object;
 *   - rows that are not a sharing grant to a named user ask nothing;
 *   - the mark names the object by its label and names the remedy.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MetadataCtx, SchemaRendererProvider, type MetadataContextValue } from '@object-ui/react';
import { EXPLAIN_BATCH_MAX_RECORD_IDS } from '@objectstack/spec/browser-safe';
import { I18nProvider } from '@object-ui/i18n';
// Imported at module scope: the registered cell loads this face lazily.
import { RecipientCellFace } from '../WidgetRefCellFaces';
import { recipientAccessAskOf } from '../recipientObjectAccess';

afterEach(() => cleanup());

const OBJECT = 'repair_order';
const OTHER_OBJECT = 'crm_contact';
const MANAGER = 'usr_manager';
const MARK = '[data-slot="recipient-no-object-access"]';

function metadataStore(): MetadataContextValue {
  return {
    apps: [], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: vi.fn(async (type: string) =>
      type === 'object' ? [{ name: OBJECT, label: 'Repair Order' }, { name: OTHER_OBJECT, label: 'Contact' }] : []),
    getItem: async () => null,
    getItemsByType: () => [],
  } as any;
}

/** Names `usr_manager` "Zhang Manager" by an exact-id read, as the server does. */
function directorySource() {
  return {
    find: vi.fn(async (_object: string, params: any) => {
      const ids: string[] = params?.$filter?.id?.$in ?? [];
      return { data: ids.filter((id) => id === MANAGER).map((id) => ({ id, name: 'Zhang Manager' })) };
    }),
  };
}

type ExplainAnswer = (body: any) => { status: number; json?: unknown } | Promise<never>;

/** A recording `apiFetch` answering `POST /api/v1/security/explain` with `answer(body)`. */
function explainFetch(answer: ExplainAnswer) {
  const bodies: any[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe('/api/v1/security/explain');
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    const out = await answer(body);
    return new Response(JSON.stringify(out.json ?? {}), { status: out.status, headers: { 'Content-Type': 'application/json' } });
  });
  return { fn, bodies };
}

/** The batch answer: every id `verdict(id)`. */
const batchOf = (verdict: (id: string) => { visible: boolean; decidedBy?: string }) => (body: any) => ({
  status: 200,
  json: { allowed: false, object: body.object, operation: 'read', layers: [], records: body.recordIds.map((recordId: string) => ({ recordId, ...verdict(recordId) })) },
});

const shareRow = (recordId: string, object = OBJECT, recipient = MANAGER) => ({
  object_name: object, record_id: recordId, recipient_type: 'user', recipient_id: recipient, access_level: 'read', source: 'rule',
});
const ruleRow = (object = OBJECT) => ({ object_name: object, recipient_type: 'user', recipient_id: MANAGER, access_level: 'read', active: true });

function renderRows(rows: Array<Record<string, unknown>>, apiFetch: any, language = 'en') {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={metadataStore()}>
        <SchemaRendererProvider dataSource={directorySource() as any} apiFetch={apiFetch}>
          {rows.map((row, i) => (
            <div key={i} data-testid={`cell-${i}`}>
              <RecipientCellFace value={row.recipient_id} field={{ name: 'recipient_id', type: 'text' } as any} dependentValues={row} />
            </div>
          ))}
        </SchemaRendererProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

const cell = (i: number) => screen.getByTestId(`cell-${i}`);
const nameDrawn = async (count: number) => {
  for (let i = 0; i < count; i += 1) await waitFor(() => expect(cell(i)).toHaveTextContent('Zhang Manager'));
};
/** Let a flush and its answer settle, then read the cells. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('objectstack#39419 — which rows ask the explain door, and what', () => {
  it('a share row asks about its record, a rule row about the object, anything else asks nothing', () => {
    expect(recipientAccessAskOf(MANAGER, shareRow('rec_1'))).toEqual({ kind: 'record', userId: MANAGER, object: OBJECT, recordId: 'rec_1' });
    expect(recipientAccessAskOf(MANAGER, ruleRow())).toEqual({ kind: 'object', userId: MANAGER, object: OBJECT });
    // Not a named user.
    expect(recipientAccessAskOf('sales_manager', { ...ruleRow(), recipient_type: 'position', recipient_id: 'sales_manager' })).toBeNull();
    // Not a sharing grant: an assignment rule and a queue member carry no access level.
    expect(recipientAccessAskOf(MANAGER, { object_name: OBJECT, recipient_type: 'user', recipient_id: MANAGER, strategy: 'round_robin' })).toBeNull();
    expect(recipientAccessAskOf(MANAGER, { queue: 'support', recipient_type: 'user', recipient_id: MANAGER })).toBeNull();
    // A share row whose record was not fetched is neither a share nor a rule here.
    expect(recipientAccessAskOf(MANAGER, { object_name: OBJECT, recipient_type: 'user', access_level: 'read', source: 'manual' })).toBeNull();
    // No object, no row, no user id.
    expect(recipientAccessAskOf(MANAGER, { recipient_type: 'user', access_level: 'read' })).toBeNull();
    expect(recipientAccessAskOf(MANAGER, undefined)).toBeNull();
    expect(recipientAccessAskOf('', shareRow('rec_1'))).toBeNull();
  });
});

describe('objectstack#39419 — the share list marks a recipient denied at the object layer', () => {
  it('marks every row the door denies at object_crud, in ONE batch per (user, object), naming the label and the remedy', async () => {
    const { fn, bodies } = explainFetch(batchOf((id) => (
      id === 'rec_shared_ok' ? { visible: true, decidedBy: 'sharing' }
        : id === 'rec_contact' ? { visible: false, decidedBy: 'sharing' }
          : { visible: false, decidedBy: 'object_crud' })));
    const rows = [shareRow('rec_1'), shareRow('rec_2'), shareRow('rec_shared_ok'), shareRow('rec_contact', OTHER_OBJECT)];
    renderRows(rows, fn);
    await nameDrawn(rows.length);
    await waitFor(() => expect(cell(0).querySelector(MARK)).not.toBeNull());
    await waitFor(() => expect(cell(1).querySelector(MARK)).not.toBeNull());
    await settle();

    // One call per (user, object): three repair-order ids together, the contact alone.
    expect(fn).toHaveBeenCalledTimes(2);
    const byObject = Object.fromEntries(bodies.map((b) => [b.object, b]));
    expect(byObject[OBJECT]).toEqual({ object: OBJECT, operation: 'read', userId: MANAGER, recordIds: ['rec_1', 'rec_2', 'rec_shared_ok'] });
    expect(byObject[OTHER_OBJECT]).toEqual({ object: OTHER_OBJECT, operation: 'read', userId: MANAGER, recordIds: ['rec_contact'] });

    // Control: a granted record, and a denial decided by another layer, draw no mark.
    expect(cell(2).querySelector(MARK)).toBeNull();
    expect(cell(3).querySelector(MARK)).toBeNull();

    // The label is a second read (the object list), independent of the door's
    // answer: until it lands the mark names the api name, so wait for it.
    await waitFor(() => expect(cell(0).querySelector(MARK)?.getAttribute('title')).toContain('Repair Order'));
    const mark = cell(0).querySelector(MARK)!;
    const sentence = mark.getAttribute('title') ?? '';
    expect(sentence, 'the object is named by its label').toContain('Repair Order');
    expect(sentence, 'never by its api name').not.toContain(OBJECT);
    expect(sentence, 'the string resolved').not.toContain('shareRecipientAccess');
    expect(sentence, 'it names the remedy').toContain('Assign them a permission set that grants read on Repair Order');
    expect(mark.getAttribute('aria-label')).toBe(sentence);
    expect(mark.textContent).toContain('Repair Order');
    // The recipient's name still draws beside the mark.
    expect(cell(0)).toHaveTextContent('Zhang Manager');
  });

  it('the mark reads in the viewer\'s language', async () => {
    const { fn } = explainFetch(batchOf(() => ({ visible: false, decidedBy: 'object_crud' })));
    renderRows([shareRow('rec_zh')], fn, 'zh');
    await waitFor(() => expect(cell(0).querySelector(MARK)).not.toBeNull());
    // The label is a second read (the object list), independent of the door's
    // answer: until it lands the mark names the api name, so wait for it.
    await waitFor(() => expect(cell(0).querySelector(MARK)?.textContent).toBe('无法打开 Repair Order'));
    expect(cell(0).querySelector(MARK)?.getAttribute('title')).toContain('权限集');
  });

  it('a page past the cap is split under it, never sent whole', async () => {
    const { fn, bodies } = explainFetch(batchOf(() => ({ visible: false, decidedBy: 'object_crud' })));
    const rows = Array.from({ length: EXPLAIN_BATCH_MAX_RECORD_IDS + 1 }, (_, i) => shareRow(`rec_${i}`));
    renderRows(rows, fn);
    await waitFor(() => expect(cell(rows.length - 1).querySelector(MARK)).not.toBeNull());
    expect(fn).toHaveBeenCalledTimes(2);
    expect(bodies.map((b) => b.recordIds.length).sort((a, b) => b - a)).toEqual([EXPLAIN_BATCH_MAX_RECORD_IDS, 1]);
  });

  it.each([
    ['refused (403)', () => ({ status: 403, json: { error: { code: 'PERMISSION_DENIED' } } })],
    ['unserved (501)', () => ({ status: 501, json: {} })],
    ['failed (network)', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['malformed (records out of order)', (body: any) => ({ status: 200, json: { records: [...body.recordIds].reverse().map((recordId: string) => ({ recordId, visible: false, decidedBy: 'object_crud' })) } })],
    ['the asker cannot read the record (no decider)', (body: any) => ({ status: 200, json: { records: body.recordIds.map((recordId: string) => ({ recordId, visible: false })) } })],
  ] as Array<[string, ExplainAnswer]>)('%s: no mark, the cell draws as before', async (_label, answer) => {
    const { fn } = explainFetch(answer);
    renderRows([shareRow('rec_a'), shareRow('rec_b')], fn);
    await nameDrawn(2);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    await settle();
    expect(cell(0).querySelector(MARK)).toBeNull();
    expect(cell(1).querySelector(MARK)).toBeNull();
    // Today's face, exactly: the name in its truncating span, nothing beside it.
    expect(cell(0).innerHTML).toBe('<span class="block max-w-full truncate" title="Zhang Manager">Zhang Manager</span>');
  });

  it('a row that is not a sharing grant to a named user asks nothing', async () => {
    const { fn } = explainFetch(batchOf(() => ({ visible: false, decidedBy: 'object_crud' })));
    renderRows([
      { object_name: OBJECT, recipient_type: 'user', recipient_id: MANAGER, strategy: 'round_robin' },
      { queue: 'support', recipient_type: 'user', recipient_id: MANAGER },
    ], fn);
    await nameDrawn(2);
    await settle();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('objectstack#39419 — the sharing rule page marks a named-user recipient denied at the object layer', () => {
  const objectAnswer = (allowed: boolean, crud: string) => () => ({
    status: 200,
    json: { allowed, object: OBJECT, operation: 'read', principal: { userId: MANAGER }, layers: [{ layer: 'principal', verdict: 'neutral' }, { layer: 'object_crud', verdict: crud }] },
  });

  it('asks about the object and marks on object_crud denies', async () => {
    const { fn, bodies } = explainFetch(objectAnswer(false, 'denies'));
    renderRows([ruleRow(), ruleRow()], fn);
    await waitFor(() => expect(cell(0).querySelector(MARK)).not.toBeNull());
    await waitFor(() => expect(cell(1).querySelector(MARK)).not.toBeNull());
    await settle();
    expect(fn, 'one call while it is on the wire').toHaveBeenCalledTimes(1);
    expect(bodies[0]).toEqual({ object: OBJECT, operation: 'read', userId: MANAGER });
    // The label is a second read, independent of the door's answer: wait for it.
    await waitFor(() => expect(cell(0).querySelector(MARK)?.getAttribute('title')).toContain('Repair Order'));
  });

  it.each([
    ['a granting set (object_crud grants)', objectAnswer(true, 'grants')],
    ['a denial at another layer', objectAnswer(false, 'neutral')],
    ['a refused ask', () => ({ status: 403, json: {} })],
  ] as Array<[string, ExplainAnswer]>)('%s: no mark', async (_label, answer) => {
    const { fn } = explainFetch(answer);
    renderRows([ruleRow()], fn);
    await nameDrawn(1);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    await settle();
    expect(cell(0).querySelector(MARK)).toBeNull();
  });
});
