// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41411 — the record-tabs editor over an object whose
 * `relatedLists` holds `'*'` (the remaining lists, in default order). It opens
 * on what the page shows (every list, the attachments tab drawn), and a save
 * keeps `'*'` at its place unless the draft hides a tab, which `'*'` would
 * draw again. Each case's control is the same object without `'*'`.
 */

import { describe, expect, it } from 'vitest';
import {
  editRecordTabsDraft,
  initialRecordTabsDraft,
  recordTabsCatalog,
  recordTabsEntries,
} from '../recordTabsConfigModel';

const PKG = 'app.crm';
const lookup = (reference: string) => ({ type: 'lookup', reference });

const account = (relatedLists?: unknown[]): Record<string, unknown> => ({
  name: 'account',
  label: 'Account',
  _packageId: PKG,
  enable: { files: true },
  fields: { name: { type: 'text' } },
  ...(relatedLists ? { relatedLists } : {}),
});

function open(def: Record<string, unknown>) {
  const objects = [
    def,
    { name: 'contact', label: 'Contact', _packageId: PKG, fields: { account: lookup('account') } },
    { name: 'opportunity', label: 'Opportunity', _packageId: PKG, fields: { account: lookup('account') } },
  ];
  const catalog = recordTabsCatalog(def as never, objects as never[]);
  const draft = initialRecordTabsDraft(def as never, objects as never[], catalog);
  return { catalog, draft };
}

describe("the record-tabs editor over relatedLists '*' (objectstack#41411)", () => {
  it("opens on what ['*'] draws: every list, then the built-ins, attachments shown", () => {
    const { draft } = open(account(['*']));
    expect(draft.order).toEqual(['contact.account', 'opportunity.account', 'sys_attachment', 'sys_approval_request', 'sys_activity']);
    expect(draft.hidden).toEqual([]);
    expect(draft.attachmentsHidden).toBe(false);
    // Control: a declared list without '*' hides the unlisted ones and the attachments tab.
    const plain = open(account(['opportunity'])).draft;
    expect(plain.hidden).toEqual(['contact.account']);
    expect(plain.attachmentsHidden).toBe(true);
  });

  it('a move keeps * at its place, so a list a child adds later still shows', () => {
    const def = account(['opportunity', '*']);
    const { catalog, draft } = open(def);
    expect(draft.order.slice(0, 2)).toEqual(['opportunity.account', 'contact.account']);
    const moved = editRecordTabsDraft(draft, { kind: 'move', id: 'contact.account', to: 0 });
    expect(recordTabsEntries(moved, def.relatedLists as unknown[], catalog, draft)).toEqual(['contact', 'opportunity', '*']);
  });

  it('a hide drops *, which would draw the hidden tab again', () => {
    const def = account(['opportunity', '*']);
    const { catalog, draft } = open(def);
    const hidden = editRecordTabsDraft(draft, { kind: 'hide', id: 'contact.account' });
    const written = recordTabsEntries(hidden, def.relatedLists as unknown[], catalog, draft);
    expect(written).not.toContain('*');
    expect(written).toContain('opportunity');
    expect(written).not.toContain('contact');
  });
});
