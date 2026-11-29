// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11783 — the shared object picker: what it offers, in which order,
 * and when it lets a name out.
 *
 * The catalog double answers the one read the picker makes — the
 * draft-overlaid object list — with entries shaped as the platform serves
 * them: `isSystem` on code-package objects, no `isSystem` key at all on a
 * runtime-authored one, `_packageId` on each, `_draft` on a draft.
 *
 * The rows are chosen so the PLATFORM'S MARK is what is tested, not a name:
 * `sys_file` carries a platform-looking name and is served `isSystem: false`
 * (it stays up front), while `audit_trail` carries a plain name and is served
 * `isSystem: true` (it is collapsed under System).
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// Paid at collection, not inside a clocked case: the picker's closure loads
// it lazily (check:test-source-alias).
import '@objectstack/lint';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const h = vi.hoisted(() => {
  const CATALOG: Array<Record<string, unknown>> = [
    { name: 'showcase_account', label: 'Account', isSystem: false, _packageId: 'com.example.showcase' },
    { name: 'sys_file', label: 'File', isSystem: false, _packageId: 'com.objectstack.service.storage' },
    { name: 'sys_user', label: 'User', isSystem: true, _packageId: 'com.objectstack.plugin-auth' },
    { name: 'audit_trail', label: 'Audit Trail', isSystem: true, _packageId: 'com.objectstack.audit' },
    // Runtime-authored, so served without `isSystem` — published, and a draft.
    { name: 'repairs_technician', label: 'Technician', _packageId: 'com.example.repairs' },
    { name: 'repairs_repair_ticket', label: 'Repair Ticket', _packageId: 'com.example.repairs', _draft: true },
  ];
  const previewList = vi.fn(async (_type: string) => CATALOG);
  const client = { withPreviewDrafts: vi.fn((_on: boolean) => ({ list: previewList })) };
  return { CATALOG, previewList, client };
});

vi.mock('../useMetadata', () => ({ useMetadataClient: () => h.client }));

import { ObjectPicker, type ObjectPickerProps } from './ObjectPicker';
import { t } from '../i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

// The refusal-line pins read the zh table, which the namespace loads lazily.
await loadStudioCatalogue('zh');

// objectstack#28240 — editing a package, the picker reads `GET /api/v1/packages`
// for the package's closure. No package is listed here, so nothing is narrowed
// and this file's offers are the whole catalog. Up for the whole file: the read
// is fire-and-forget on mount.
vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response(JSON.stringify({ success: true, data: [] }), { status: 200 })),
);

afterEach(cleanup);
beforeEach(() => {
  h.previewList.mockClear();
  h.client.withPreviewDrafts.mockClear();
});

/** Mount under Studio's route, so `:packageId` names the package being edited. */
function renderPicker(props: Partial<ObjectPickerProps> = {}, path = '/studio/com.example.repairs/data') {
  const onCommit = vi.fn();
  const picker = <ObjectPicker label="Related object" value="" onCommit={onCommit} {...props} />;
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studio/:packageId/:tab" element={picker} />
        <Route path="*" element={picker} />
      </Routes>
    </MemoryRouter>,
  );
  return { onCommit, input: screen.getByRole('combobox', { name: 'Related object' }) };
}

/** The object names the open list offers, top to bottom. */
function offered(): string[] {
  return screen
    .queryAllByRole('option')
    .map((o) => o.getAttribute('data-object-name'))
    .filter((n): n is string => !!n);
}

async function openList(input: HTMLElement) {
  await userEvent.click(input);
  await waitFor(() => expect(offered().length).toBeGreaterThan(0));
}

describe('ObjectPicker — what it offers (objectui#11783)', () => {
  it('offers this package first, then the other objects, and no isSystem object up front', async () => {
    const { input } = renderPicker();
    await openList(input);
    // This package (by label), then the rest (by label). `sys_file` is offered:
    // the platform does not mark it system. `sys_user` / `audit_trail` are not.
    expect(offered()).toEqual(['repairs_repair_ticket', 'repairs_technician', 'showcase_account', 'sys_file']);
    // The package's objects sit in their own group, ahead of the others.
    const groups = screen.getAllByRole('group');
    expect(groups[0]).toContainElement(document.querySelector('[data-object-name="repairs_technician"]') as HTMLElement);
    expect(groups[1]).toContainElement(document.querySelector('[data-object-name="showcase_account"]') as HTMLElement);
  });

  it('offers the package draft object, labelled from its draft and marked as a draft', async () => {
    const { input } = renderPicker();
    await openList(input);
    const draft = document.querySelector('[data-object-name="repairs_repair_ticket"]') as HTMLElement;
    expect(draft).toHaveTextContent('Repair Ticket');
    expect(draft).toHaveTextContent(t('engine.inspector.draftSuffix', 'en-US'));
    const published = document.querySelector('[data-object-name="repairs_technician"]') as HTMLElement;
    expect(published).not.toHaveTextContent(t('engine.inspector.draftSuffix', 'en-US'));
  });

  it('opening the collapsed System group offers the isSystem objects', async () => {
    const { input } = renderPicker();
    await openList(input);
    await userEvent.click(document.querySelector('[data-system-toggle]') as HTMLElement);
    expect(offered()).toEqual(expect.arrayContaining(['sys_user', 'audit_trail']));
  });

  it('a search reaches a System object without opening the group, and choosing it commits it', async () => {
    const { input, onCommit } = renderPicker();
    await openList(input);
    await userEvent.type(input, 'user');
    expect(offered()).toEqual(['sys_user']);
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.click(document.querySelector('[data-object-name="sys_user"]') as HTMLElement);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('sys_user');
  });

  it('with no package in scope, no object is grouped as this package', async () => {
    const { input } = renderPicker({}, '/setup/metadata/object/x');
    await openList(input);
    expect(screen.getAllByRole('group')).toHaveLength(2); // the objects, then System
    expect(offered()).toEqual(['showcase_account', 'sys_file', 'repairs_repair_ticket', 'repairs_technician']);
  });
});

describe('ObjectPicker — when a name leaves it (objectui#11783)', () => {
  it('typing commits nothing; Enter commits the typed name once', async () => {
    const { input, onCommit } = renderPicker();
    await userEvent.click(input);
    await userEvent.type(input, 'repairs_repair_ticket');
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('repairs_repair_ticket');
  });

  it('Enter keeps a value that names no object, exactly as typed', async () => {
    const { input, onCommit } = renderPicker();
    await userEvent.click(input);
    // `{{` is user-event's escape for one literal `{`.
    await userEvent.type(input, '{{{{trigger.object}}');
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('{{trigger.object}}');
  });

  it('blur commits what was typed; a focus that typed nothing commits nothing', async () => {
    const { input, onCommit } = renderPicker({ value: 'showcase_account' });
    await userEvent.click(input);
    await userEvent.tab();
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.click(input);
    await userEvent.clear(input);
    await userEvent.type(input, 'sys_file');
    await userEvent.tab();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('sys_file');
  });

  it('Escape abandons the typing', async () => {
    const { input, onCommit } = renderPicker({ value: 'showcase_account' });
    await userEvent.click(input);
    await userEvent.type(input, '_x');
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveValue('showcase_account');
    await userEvent.tab();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('reads the catalog once, from the draft-overlaid list, and never while typing', async () => {
    const { input } = renderPicker();
    await openList(input);
    await userEvent.type(input, 'repairs_repair_ticket');
    expect(h.client.withPreviewDrafts).toHaveBeenCalledWith(true);
    expect(h.previewList).toHaveBeenCalledTimes(1);
    expect(h.previewList).toHaveBeenCalledWith('object');
  });
});

describe('ObjectPicker — objectsOnly: a door that takes no expression (objectstack#30038)', () => {
  const refusal = () => document.querySelector('[data-object-refused]');

  it('Enter on a typed prefix with one match left commits that match, not the prefix', async () => {
    const { input, onCommit } = renderPicker({ objectsOnly: true });
    await openList(input);
    await userEvent.type(input, 'techn');
    expect(offered()).toEqual(['repairs_technician']);
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('repairs_technician');
    expect(refusal()).toBeNull();
  });

  /** The refusal line `key` renders for `text` in `locale`. */
  const line = (key: string, locale: 'en-US' | 'zh-CN', text: string) =>
    t(`engine.inspector.objectPicker.${key}`, locale).replace('{text}', text);

  /** The refusal reads `key` in `locale`, and a zh line is its own text, not the en fallback. */
  const expectRefusal = (key: string, locale: 'en-US' | 'zh-CN', text: string) => {
    expect(refusal()).toHaveTextContent(line(key, locale, text));
    if (locale !== 'en-US') expect(refusal()).not.toHaveTextContent(line(key, 'en-US', text));
  };

  for (const locale of ['en-US', 'zh-CN'] as const) {
    it(`[${locale}] Enter on a prefix that leaves several matches commits no object and says none is chosen`, async () => {
      const { input, onCommit } = renderPicker({ objectsOnly: true, locale });
      await openList(input);
      await userEvent.type(input, 'repairs');
      expect(offered()).toHaveLength(2);
      await userEvent.keyboard('{Enter}');
      // The value was empty and stays empty: nothing to commit.
      expect(onCommit).not.toHaveBeenCalled();
      expectRefusal('notChosen', locale, 'repairs');
    });

    it(`[${locale}] a typed name that is no object keeps the chosen one and says it is kept, on Enter and on blur alike`, async () => {
      const enter = renderPicker({ objectsOnly: true, value: 'showcase_account', locale });
      await openList(enter.input);
      await userEvent.clear(enter.input);
      await userEvent.type(enter.input, 'crm_custom_eval');
      await userEvent.keyboard('{Enter}');
      expect(enter.onCommit).not.toHaveBeenCalled();
      expect(enter.input).toHaveValue('showcase_account');
      // The stored target stays, so the line says so -- never "no object chosen".
      expectRefusal('notAnObjectKept', locale, 'crm_custom_eval');
      expect(refusal()).not.toHaveTextContent(line('notChosen', locale, 'crm_custom_eval'));
      cleanup();

      const blur = renderPicker({ objectsOnly: true, value: 'showcase_account', locale });
      await openList(blur.input);
      await userEvent.clear(blur.input);
      await userEvent.type(blur.input, 'crm_custom_eval');
      await userEvent.tab();
      expect(blur.onCommit).not.toHaveBeenCalled();
      expectRefusal('notAnObjectKept', locale, 'crm_custom_eval');
    });
  }

  it('an input cleared on purpose still commits no object', async () => {
    const { input, onCommit } = renderPicker({ objectsOnly: true, value: 'showcase_account' });
    await openList(input);
    await userEvent.clear(input);
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('');
    expect(refusal()).toBeNull();
  });

  it('a name typed out in full is committed as itself', async () => {
    const { input, onCommit } = renderPicker({ objectsOnly: true });
    await openList(input);
    await userEvent.type(input, 'sys_file');
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('sys_file');
  });

  it('without objectsOnly, the same one-match prefix is committed as typed (a flow reference may hold an expression)', async () => {
    const { input, onCommit } = renderPicker();
    await openList(input);
    await userEvent.type(input, 'techn');
    expect(offered()).toEqual(['repairs_technician']);
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('techn');
    expect(refusal()).toBeNull();
  });
});
