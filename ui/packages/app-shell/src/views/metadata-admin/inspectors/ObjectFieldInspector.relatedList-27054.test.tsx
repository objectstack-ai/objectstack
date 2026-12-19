// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field inspector authors how a relationship's child records appear on the
 * PARENT's record page: the two-state `relatedList` control and the
 * `relatedListFilter` builder, on `lookup` / `master_detail` fields.
 *
 *  - Where a shown list sits is the PARENT's field groups' to say
 *    (objectstack#41413), so the control offers no 「主要」 state: shown and
 *    hidden only, checked against the lead page the platform synthesizes
 *    from the draft (the real `deriveRelatedLists` → `buildDefaultPageSchema`
 *    chain).
 *  - 「不显示」 writes `false`; 「显示」 leaves the key ABSENT, and a stored
 *    retired `true` / `'primary'` reads as shown and is cleared by 「显示」.
 *  - Every draft the control writes is one the spec's `ObjectSchema` accepts.
 *  - The filter is the shared `FilterConditionField` (the dataset designer's
 *    builder over the list toolbar's `FilterBuilder`), reading a stored
 *    `FilterCondition`; it is offered while the list is shown at all, and the
 *    section is absent on a `tree` field, which the spec gives no related list.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ObjectSchema } from '@objectstack/spec/data';
// The synthesizer the running app's record page uses; module scope (ui/AGENTS.md).
import { buildDefaultPageSchema } from '@object-ui/plugin-detail';

const h = vi.hoisted(() => {
  const CATALOG: Array<Record<string, unknown>> = [{ name: 'lead', label: 'Lead' }];
  const get = async (_type: string, name: string) =>
    name === 'lead' ? { name, fields: { name: { type: 'text', label: 'Name' } } } : null;
  const client = {
    get,
    withPreviewDrafts: (_on: boolean) => ({ list: async (_type: string) => CATALOG, get }),
    list: async (_type: string) => CATALOG,
    listDrafts: async () => [] as unknown[],
  };
  return { client };
});
vi.mock('../useMetadata', () => ({ useMetadataClient: () => h.client }));

// The inspector's dynamic imports, paid at collection, not in a clocked case.
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { ObjectFieldInspector } from './ObjectFieldInspector';
import { deriveRelatedLists } from '../../../utils/deriveRelatedLists';
import { t } from '../i18n';

type Row = Record<string, unknown>;

afterEach(cleanup);

const LEAD = { name: 'lead', label: 'Lead', fields: { name: { type: 'text', label: 'Name' } } };

const taskWith = (leadFk: Row): Row => ({
  name: 'task',
  label: 'Task',
  sharingModel: 'public_read_write',
  fields: {
    subject: { type: 'text', label: 'Subject' },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] },
    lead: leadFk,
  },
});

/**
 * An owned child of the lead, served before the task: its list comes first,
 * in discovery order (objectstack#41409). No group places it, so it is a tab.
 */
const NOTE = {
  name: 'note',
  label: 'Note',
  fields: { body: { type: 'text' }, lead: { type: 'master_detail', reference: 'lead', label: 'Lead' } },
};

function Designer({ initial, drafts }: { initial: Row; drafts: Row[] }) {
  const [draft, setDraft] = React.useState<Row>(initial);
  return (
    <ObjectFieldInspector
      type="object"
      name="task"
      draft={draft}
      selection={{ kind: 'field', id: 'lead' }}
      onPatch={(patch: Row) => {
        setDraft((d) => {
          const next = { ...d, ...patch };
          drafts.push(next);
          return next;
        });
      }}
      onClearSelection={() => {}}
      onSelectionChange={() => {}}
      readOnly={false}
      locale={'en-US'}
    />
  );
}

const leadFkOf = (draft: Row) => (draft.fields as Record<string, Row>).lead;
const radio = (mode: 'shown' | 'hidden') => screen.getByTestId(`field-related-list-${mode}`);

/** The child object of every related list the synthesized lead page draws, in tab order. */
function relatedOrderOnLeadPage(task: Row): string[] {
  const derived = deriveRelatedLists(LEAD as any, [NOTE as any, task as any]);
  const page = buildDefaultPageSchema(LEAD as any, {
    related: derived.map((d) => ({
      title: d.title ?? d.childLabel,
      objectName: d.childObject,
      relationshipField: d.referenceField,
      ...(d.isPrimary ? { isPrimary: true } : {}),
    })),
  });
  const order: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    if (n.type === 'record:related_list') {
      const props = (n.properties ?? n) as Record<string, unknown>;
      order.push(String(props.objectName));
    }
    Object.values(n).forEach(walk);
  };
  walk(page);
  return order;
}

describe('ObjectFieldInspector — the related list on the parent (relatedList / relatedListFilter)', () => {
  it('offers shown and hidden only: no state places the list in the body (objectstack#41413)', () => {
    const initial = taskWith({ type: 'lookup', label: 'Lead', reference: 'lead' });
    expect(relatedOrderOnLeadPage(initial)).toEqual(['note', 'task']);
    render(<Designer initial={initial} drafts={[]} />);
    expect(radio('shown').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByTestId('field-related-list-primary')).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });

  it('「不显示」 writes false and drops the list; 「显示」 leaves the key absent on a lookup', () => {
    const drafts: Row[] = [];
    render(<Designer initial={taskWith({ type: 'lookup', label: 'Lead', reference: 'lead' })} drafts={drafts} />);
    fireEvent.click(radio('hidden'));
    expect(leadFkOf(drafts.at(-1)!).relatedList).toBe(false);
    expect(relatedOrderOnLeadPage(drafts.at(-1)!)).toEqual(['note']);
    expect(ObjectSchema.safeParse(drafts.at(-1)!).success).toBe(true);

    fireEvent.click(radio('shown'));
    const shown = leadFkOf(drafts.at(-1)!);
    expect('relatedList' in shown).toBe(false);
    expect(ObjectSchema.safeParse(drafts.at(-1)!).success).toBe(true);
  });

  it.each([
    // The inline-edited row (the FK's `inlineEdit: 'grid'`) left with the key
    // in spec 19.1.0 (objectstack#41414): the form factor is the parent's
    // placing group's now, so the FK has nothing left to vary here.
    ['a plain master_detail', {}],
  ])('%s with no relatedList reads as shown; 「不显示」 writes false, 「显示」 clears it (objectstack#35889, #41413)', (_name, keys) => {
    // A `master_detail` FK that declares no `relatedList` is a tab; only a
    // field group of the parent makes it a body table.
    const drafts: Row[] = [];
    render(<Designer initial={taskWith({ type: 'master_detail', label: 'Lead', reference: 'lead', ...keys })} drafts={drafts} />);
    expect(radio('shown').getAttribute('aria-checked')).toBe('true');
    expect(deriveRelatedLists(LEAD as any, [taskWith({ type: 'master_detail', label: 'Lead', reference: 'lead', ...keys }) as any])[0].isPrimary).toBe(false);

    fireEvent.click(radio('hidden'));
    expect(leadFkOf(drafts.at(-1)!).relatedList).toBe(false);
    expect(ObjectSchema.safeParse(drafts.at(-1)!).success).toBe(true);

    // Picking the default again clears the key, so a parent field group can
    // place the list.
    fireEvent.click(radio('shown'));
    expect('relatedList' in leadFkOf(drafts.at(-1)!)).toBe(false);
    expect(deriveRelatedLists(LEAD as any, [drafts.at(-1)! as any])[0].isPlaceable).toBe(true);
  });

  it.each([true, 'primary'])('reads a stored retired `%s` as shown, and 「显示」 clears it; re-picking an absent key writes nothing', (stored) => {
    const drafts: Row[] = [];
    render(<Designer initial={taskWith({ type: 'lookup', label: 'Lead', reference: 'lead', relatedList: stored })} drafts={drafts} />);
    expect(radio('shown').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radio('shown'));
    expect('relatedList' in leadFkOf(drafts.at(-1)!)).toBe(false);
    expect(ObjectSchema.safeParse(drafts.at(-1)!).success).toBe(true);
    const settled = drafts.length;
    fireEvent.click(radio('shown'));
    expect(drafts).toHaveLength(settled);
  });

  it('edits relatedListFilter with the shared FilterCondition builder, offered while the list is shown', () => {
    const drafts: Row[] = [];
    render(
      <Designer
        initial={taskWith({ type: 'lookup', label: 'Lead', reference: 'lead', relatedListFilter: { status: { $ne: 'closed' } } })}
        drafts={drafts}
      />,
    );
    const filter = screen.getByTestId('field-related-list-filter');
    expect(filter.textContent).toContain(t('designer.field.relatedList.filter', 'en-US'));
    // The stored condition is read by the builder's bridge (one row), not shown as JSON.
    expect(filter.querySelector('button')?.textContent).toContain('1 condition');
    expect(filter.querySelector('textarea')).toBeNull();

    fireEvent.click(radio('hidden'));
    expect(screen.queryByTestId('field-related-list-filter')).toBeNull();
  });

  it('a nested filter the builder cannot hold is kept and named, not rewritten', () => {
    render(
      <Designer
        initial={taskWith({
          type: 'lookup', label: 'Lead', reference: 'lead',
          relatedListFilter: { $or: [{ status: 'open' }, { subject: 'x' }] },
        })}
        drafts={[]}
      />,
    );
    expect(screen.getByTestId('field-related-list-filter').textContent)
      .toContain(t('designer.field.relatedList.filterAdvanced', 'en-US'));
  });

  it('offers no related-list section on a tree field', () => {
    render(<Designer initial={taskWith({ type: 'tree', label: 'Lead' })} drafts={[]} />);
    expect(screen.getByText('Related object')).toBeInTheDocument();
    expect(screen.queryByTestId('field-related-list')).toBeNull();
  });
});
