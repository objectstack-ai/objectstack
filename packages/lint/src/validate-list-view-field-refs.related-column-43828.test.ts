// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43828] A list column's `field` may be `<lookup>.<field>`: one field of the
// record a single-valued reference points at. The rule accepts that form and
// refuses, under `list-view-field-dotted`, every other dotted column and the
// three keys such a column cannot carry. Each refusal is asserted with its
// path, the column it names and the way out.

import { describe, expect, it } from 'vitest';
import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { SEARCHABLE_FIELD_UNKNOWN, validateSearchableFields } from './validate-searchable-fields.js';
import { SORT_FIELD_UNKNOWN, validateSortableFields } from './validate-sortable-fields.js';
import { LIST_VIEW_FIELD_DOTTED, LIST_VIEW_FIELD_UNKNOWN, validateListViewFieldRefs } from './validate-list-view-field-refs.js';

type AnyRec = Record<string, unknown>;

const OBJECTS: AnyRec[] = [
  {
    name: 'crm_deal',
    label: 'Deal',
    fields: {
      title: { type: 'text', label: 'Title' },
      amount: { type: 'number', label: 'Amount' },
      address: { type: 'address', label: 'Address' },
      settings: { type: 'json', label: 'Settings' },
      account: { type: 'lookup', reference: 'crm_account', label: 'Account' },
      campaign: { type: 'master_detail', reference: 'crm_account', label: 'Campaign' },
      partners: { type: 'lookup', reference: 'crm_account', multiple: true, label: 'Partners' },
      parent_deal: { type: 'tree', reference: 'crm_deal', label: 'Parent' },
      seller: { type: 'user', label: 'Seller' },
      approver: { type: 'lookup', reference: 'sys_user', label: 'Approver' },
      loose: { type: 'lookup', label: 'Loose' },
      foreign: { type: 'lookup', reference: 'other_package_object', label: 'Foreign' },
      external: { type: 'lookup', reference: 'crm_external', label: 'External' },
    },
  },
  {
    name: 'crm_account',
    label: 'Account',
    fields: {
      name: { type: 'text', label: 'Name' },
      industry: { type: 'select', label: 'Industry' },
      score: { type: 'formula', label: 'Score' },
      region: { type: 'lookup', reference: 'crm_region', label: 'Region' },
      manager: { type: 'user', label: 'Manager' },
    },
  },
  { name: 'crm_region', label: 'Region', fields: { name: { type: 'text', label: 'Name' } } },
  { name: 'crm_external', label: 'External', external: true },
];

const listView = (patch: AnyRec): AnyRec => ({
  name: 'all',
  type: 'grid',
  data: { provider: 'object', object: 'crm_deal' },
  columns: ['title'],
  ...patch,
});
const stackOf = (patch: AnyRec): AnyRec => ({
  objects: OBJECTS,
  views: [{ name: 'crm_deal', object: 'crm_deal', list: listView(patch) }],
});
const judge = (patch: AnyRec) => validateListViewFieldRefs(stackOf(patch));
/** The one finding of a column list, asserted to be one line within the family's 200 characters. */
const only = (patch: AnyRec) => {
  const findings = judge(patch);
  expect(findings, JSON.stringify(findings)).toHaveLength(1);
  const [finding] = findings;
  for (const line of [finding!.message, finding!.hint]) {
    expect(line).not.toContain('\n');
    expect(line.length, line).toBeLessThanOrEqual(200);
  }
  return finding!;
};

describe('[#43828] a related column is accepted', () => {
  it.each([
    ['a lookup', 'account.industry'],
    ['a master-detail', 'campaign.name'],
    ['a field computed on read', 'account.score'],
    ['a column the platform adds to the related object', 'account.created_at'],
    ['the related record\'s id', 'account.id'],
  ])('through %s: `%s`', (_case, field) => {
    expect(judge({ columns: ['title', field] })).toEqual([]);
    expect(judge({ columns: ['title', { field, label: 'Related', width: 120, hidden: true }] })).toEqual([]);
    // Beside its own lookup column too.
    expect(judge({ columns: ['account', { field }] })).toEqual([]);
  });

  it('`os validate`, `os build` and the publish gate let the list through, and refuse the ones below', () => {
    const rules = (field: string) => {
      const stack = stackOf({ columns: ['title', { field }] });
      const doors = (['validate', 'build'] as const).map((command) =>
        splitBySeverity(runAuthoringRules(command, { normalized: stack })).errors,
      );
      const item = { name: 'crm_deal.all', object: 'crm_deal', viewKind: 'list', config: listView({ columns: ['title', { field }] }) };
      doors.push(runRuntimeAuthoringRules({ type: 'view', item, context: { objects: OBJECTS } }).errors as never);
      return doors.map((errors) => errors.some((e) => e.rule === LIST_VIEW_FIELD_DOTTED));
    };
    expect(rules('account.industry')).toEqual([false, false, false]);
    expect(rules('partners.name')).toEqual([true, true, true]);
  });

  it('the tail is not judged where this stack cannot know it', () => {
    // Another package's object, and one that declares no readable field map.
    expect(judge({ columns: ['foreign.anything', 'external.anything'] })).toEqual([]);
  });

  it('the keys that ask for nothing stay open: `sortable: false`, `link: false`, `summary: none`', () => {
    expect(judge({ columns: [{ field: 'account.industry', sortable: false, link: false, summary: 'none' }] })).toEqual([]);
    expect(judge({ columns: [{ field: 'account.industry', summary: { type: 'none' } }] })).toEqual([]);
  });
});

describe('[#43828] every other dotted column is refused by name', () => {
  it.each([
    ['a head that holds several records', 'partners.name', 'holds several records', 'Show the whole column "partners"'],
    ['a `user` head', 'seller.email', 'points at a person', 'Show the whole column "seller"'],
    ['a lookup at the user object', 'approver.email', 'points at a person', 'Show the whole column "approver"'],
    ['the owner the platform adds', 'owner_id.name', 'points at a person', 'Show the whole column "owner_id"'],
    ['two hops', 'account.region.name', 'more than one relationship', 'Name a field of "crm_account" itself'],
    ['a JSON head', 'settings.theme', 'of type `json`, stored as one JSON value', 'Show the whole column "settings"'],
    ['an address head', 'address.city', 'of type `address`, stored as one JSON value', 'Show the whole column "address"'],
    ['a scalar head', 'title.x', 'of type `text`', 'Show the whole column "title"'],
    ['a `tree` head', 'parent_deal.title', 'of type `tree`', 'Show the whole column "parent_deal"'],
    ['a lookup that names no object', 'loose.name', 'names no object', 'Give "loose" a `reference`'],
    ['a tail the related object does not declare', 'account.industy', 'names no field of "crm_account". Did you mean "industry"?', 'Name a field that exists on "crm_account"'],
    ['a tail that is a reference', 'account.region', 'ends at a `lookup` field of "crm_account"', 'that is not a reference'],
    ['a tail that is a person', 'account.manager', 'ends at a `user` field of "crm_account"', 'that is not a reference'],
    ['no tail', 'account.', 'names no field after "account."', 'Name a field of "crm_account"'],
  ])('%s: `%s`', (_case, field, verdict, wayOut) => {
    for (const [column, path] of [[{ field }, 'views[0].list.columns[1].field'], [field, 'views[0].list.columns[1]']] as const) {
      const finding = only({ columns: ['title', column] });
      expect(finding).toMatchObject({ rule: LIST_VIEW_FIELD_DOTTED, severity: 'error', path });
      expect(finding.message).toContain(`"${field}"`);
      expect(finding.message).toContain(verdict);
      expect(finding.hint).toContain(wayOut);
    }
  });

  it('a head the object does not declare stays the unknown-field verdict', () => {
    expect(only({ columns: ['acount.industry'] })).toMatchObject({ rule: LIST_VIEW_FIELD_UNKNOWN, severity: 'error' });
  });
});

describe('[#43828] what a related column cannot carry', () => {
  it.each([
    ['sortable', true, "sorts by its own object's fields"],
    ['summary', 'count_unique', "over the list's own object"],
    // A summary of another field is refused with the rest: the footer cell is the related column's.
    ['summary', { type: 'sum', field: 'amount' }, "over the list's own object"],
    ['link', true, "opens the list's own record"],
  ])('`%s: %j`', (key, value, because) => {
    const finding = only({ columns: ['title', { field: 'account.industry', [key]: value }] });
    expect(finding).toMatchObject({
      rule: LIST_VIEW_FIELD_DOTTED,
      severity: 'error',
      path: `views[0].list.columns[1].${key}`,
    });
    expect(finding.message).toContain('"account.industry"');
    expect(finding.message).toContain(`\`${key}\``);
    expect(finding.message).toContain(because);
    expect(finding.hint).toContain(`Remove \`${key}\``);
    // Control: the same key on the lookup's own column is not this rule's business.
    expect(judge({ columns: [{ field: 'title', [key]: value }] })).toEqual([]);
  });

  it('is judged where the tail is not known, and once per key', () => {
    const findings = judge({ columns: [{ field: 'foreign.anything', sortable: true, summary: 'count', link: true }] });
    expect(findings.map((f) => f.path)).toEqual(
      ['sortable', 'summary', 'link'].map((key) => `views[0].list.columns[0].${key}`),
    );
  });

  it('a column refused for its form is reported once, not again for its keys', () => {
    expect(only({ columns: [{ field: 'partners.name', sortable: true, link: true }] }).path).toBe('views[0].list.columns[0].field');
  });
});

describe('[#43828] a related path elsewhere on the list view', () => {
  it('`grouping`: refused', () => {
    const finding = only({ grouping: { fields: [{ field: 'account.industry' }] } });
    expect(finding).toMatchObject({
      rule: LIST_VIEW_FIELD_DOTTED,
      severity: 'error',
      path: 'views[0].list.grouping.fields[0].field',
    });
    expect(finding.message).toContain('"account.industry"');
    expect(finding.hint).toContain('Group by "account" itself');
  });

  it('`searchableFields`: refused by the search rule', () => {
    const findings = validateSearchableFields(stackOf({ searchableFields: ['title', 'account.industry'] }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: SEARCHABLE_FIELD_UNKNOWN, severity: 'error' });
    expect(findings[0]!.message).toContain('"account.industry"');
    expect(findings[0]!.hint).toContain('search the related object instead');
  });

  it('`sort`: warned, since the server answers 400 on every load', () => {
    const finding = only({ sort: [{ field: 'title', order: 'asc' }, { field: 'account.industry', order: 'desc' }] });
    expect(finding).toMatchObject({
      rule: LIST_VIEW_FIELD_DOTTED,
      severity: 'warning',
      path: 'views[0].list.sort[1].field',
    });
    expect(finding.message).toContain('"account.industry"');
    expect(finding.message).toContain('400 INVALID_SORT');
    expect(finding.hint).toContain('Sort by a field of "crm_deal" itself');
    // The sort rule says nothing about it, and keeps the head that resolves to nothing.
    expect(validateSortableFields(stackOf({ sort: [{ field: 'account.industry', order: 'desc' }] }))).toEqual([]);
    const unknown = { sort: [{ field: 'acount.industry', order: 'asc' }] };
    expect(judge(unknown)).toEqual([]);
    expect(validateSortableFields(stackOf(unknown)).map((f) => f.rule)).toEqual([SORT_FIELD_UNKNOWN]);
  });

  it('a warning does not stop a save or a build', () => {
    const stack = stackOf({ sort: [{ field: 'account.industry', order: 'asc' }], rowColor: { field: 'account.industry', colors: {} } });
    const { errors, advisories } = splitBySeverity(runAuthoringRules('build', { normalized: stack }));
    expect(errors.map((e) => e.rule)).not.toContain(LIST_VIEW_FIELD_DOTTED);
    expect(advisories.filter((e) => e.rule === LIST_VIEW_FIELD_DOTTED)).toHaveLength(2);
  });

  it('`rowColor`: warned, since every row still renders without its colour', () => {
    const finding = only({ rowColor: { field: 'account.industry', colors: { retail: 'red' } } });
    expect(finding).toMatchObject({
      rule: LIST_VIEW_FIELD_DOTTED,
      severity: 'warning',
      path: 'views[0].list.rowColor.field',
    });
    expect(finding.message).toContain('"account.industry"');
    expect(finding.hint).toContain('Colour by a field of "crm_deal"');
    // Control, and a head that resolves to nothing keeps its one finding.
    expect(judge({ rowColor: { field: 'title', colors: {} } })).toEqual([]);
    expect(only({ rowColor: { field: 'acount.industry', colors: {} } }).rule).toBe(LIST_VIEW_FIELD_UNKNOWN);
  });
});

describe('[#44556] a related path where only a flat key is read', () => {
  /** One list view of `type`, its block beside it. Its `columns` are plain unless given. */
  const drawn = (type: string, patch: AnyRec) => ({ type, columns: ['title'], ...patch });

  it.each([
    ['kanban', 'columns', 'the card shows nothing for it', 'Name "account" itself'],
    ['gallery', 'visibleFields', 'the card shows nothing for it', 'Name "account" itself'],
    ['tree', 'fields', 'the tree leaves its cells empty', 'Name "account" itself'],
  ])('`%s.%s`: warned at the entry', (type, key, cost, wayOut) => {
    const finding = only(drawn(type, { [type]: { [key]: ['amount', 'account.industry'] } }));
    expect(finding).toMatchObject({
      rule: LIST_VIEW_FIELD_DOTTED,
      severity: 'warning',
      where: `view "crm_deal" › list › ${type}`,
      path: `views[0].list.${type}.${key}[1]`,
    });
    expect(finding.message).toContain(`${key}[1] "account.industry"`);
    expect(finding.message).toContain('only a grid draws');
    expect(finding.message).toContain(cost);
    expect(finding.hint).toContain(wayOut);
    // Control: the lookup itself is a field of the listed object.
    expect(judge(drawn(type, { [type]: { [key]: ['amount', 'account'] } }))).toEqual([]);
  });

  it.each([
    ['kanban', 'titleField', "titled by the record's own name"],
    ['gallery', 'titleField', "titled by the record's own name"],
    ['gallery', 'coverField', 'shows no cover'],
    ['tree', 'labelField', 'empty label'],
    ['calendar', 'titleField', "titled by the record's own name"],
    ['timeline', 'titleField', 'shows no title'],
    ['map', 'titleField', "titled by the record's own name"],
    ['map', 'descriptionField', 'shows no description'],
  ])('`%s.%s`: warned', (type, key, cost) => {
    const finding = only(drawn(type, { [type]: { [key]: 'account.industry' } }));
    expect(finding).toMatchObject({ rule: LIST_VIEW_FIELD_DOTTED, severity: 'warning', path: `views[0].list.${type}.${key}` });
    expect(finding.message).toContain(cost);
    expect(judge(drawn(type, { [type]: { [key]: 'title' } }))).toEqual([]);
  });

  it('a gantt walks a path at its title and tooltip: not warned', () => {
    expect(judge(drawn('gantt', { gantt: { titleField: 'account.name', tooltipFields: ['account.industry'] } }))).toEqual([]);
  });

  it.each(['kanban', 'gallery', 'tree', 'calendar', 'timeline', 'gantt', 'map'])(
    '`columns` of a %s no reader can open as a grid: warned, in either spelling',
    (type) => {
      for (const [column, path] of [['account.industry', 'columns[1]'], [{ field: 'account.industry' }, 'columns[1].field']] as const) {
        const finding = only({ type, columns: ['title', column] });
        expect(finding).toMatchObject({ rule: LIST_VIEW_FIELD_DOTTED, severity: 'warning', path: `views[0].list.${path}` });
        expect(finding.message).toContain(`this ${type} view shows nothing for it`);
        expect(finding.hint).toContain('`appearance.allowedVisualizations`');
      }
      // Two layouts, neither of them a grid.
      only({ type, columns: ['account.industry'], appearance: { allowedVisualizations: [type, 'chart'] } });
    },
  );

  it('the way out at `columns` names the lookup only where the layout draws the list', () => {
    expect(only({ type: 'kanban', columns: ['account.industry'], kanban: { groupByField: 'account', columns: [] } }).hint).toContain('Name "account" itself');
    expect(only({ type: 'kanban', columns: ['account.industry'], kanban: { groupByField: 'account', columns: ['amount'] } }).hint).toContain('Remove the column');
    expect(only({ type: 'gallery', columns: ['account.industry'] }).hint).toContain('Remove the column');
  });

  it('`columns` a grid of the same view draws: not warned', () => {
    const columns = ['title', { field: 'account.industry' }];
    expect(judge({ type: 'grid', columns })).toEqual([]);
    expect(judge({ type: undefined, columns })).toEqual([]);
    for (const type of ['kanban', 'gallery', 'calendar']) {
      expect(judge({ type, columns, appearance: { allowedVisualizations: [type, 'grid'] } })).toEqual([]);
    }
    // The card list of the same view is the card's alone, so it still is.
    const switched = { type: 'kanban', columns, appearance: { allowedVisualizations: ['kanban', 'grid'] } };
    expect(only({ ...switched, kanban: { columns: ['account.industry'] } }).path).toBe('views[0].list.kanban.columns[0]');
  });

  it('one finding per name', () => {
    // Refused as a column, or for a key it carries: the error alone.
    expect(only({ type: 'kanban', columns: ['partners.name'] }).severity).toBe('error');
    expect(only({ type: 'kanban', columns: [{ field: 'account.industry', sortable: true }] })).toMatchObject({
      severity: 'error',
      path: 'views[0].list.columns[0].sortable',
    });
    // A head that resolves to nothing: the unknown-field verdict alone.
    expect(only({ type: 'kanban', kanban: { columns: ['acount.industry'] } }).rule).toBe(LIST_VIEW_FIELD_UNKNOWN);
    // Named on the card and in the view's own list: told at the card.
    expect(only({ type: 'kanban', columns: ['account.industry'], kanban: { columns: ['account.industry'] } }).path).toBe('views[0].list.kanban.columns[0]');
    // A refusal at `columns[1]` does not silence `columns[10]`.
    const columns = ['title', 'partners.name', ...Array.from({ length: 8 }, () => 'amount'), 'account.industry'];
    expect(judge({ type: 'kanban', columns }).map((f) => [f.path, f.severity])).toEqual([
      ['views[0].list.columns[1]', 'error'],
      ['views[0].list.columns[10]', 'warning'],
    ]);
  });

  it('a field declared under the whole dotted name is a field: not warned', () => {
    const objects = [{ name: 'crm_deal', fields: { account: { type: 'text' }, 'account.industry': { type: 'text' } } }];
    const list = listView({ type: 'gallery', columns: ['account'], gallery: { visibleFields: ['account.industry'] } });
    expect(validateListViewFieldRefs({ objects, views: [{ name: 'crm_deal', object: 'crm_deal', list }] })).toEqual([]);
  });

  it('no door refuses it: `os validate`, `os build` and the save door answer a warning', () => {
    const view = { type: 'kanban', columns: ['title', 'account.industry'], kanban: { groupByField: 'account', columns: ['account.score'] } };
    const stack = stackOf(view);
    for (const command of ['validate', 'build'] as const) {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: stack }));
      expect(errors.filter((e) => e.rule === LIST_VIEW_FIELD_DOTTED)).toEqual([]);
      expect(advisories.filter((e) => e.rule === LIST_VIEW_FIELD_DOTTED)).toHaveLength(2);
    }
    const item = { name: 'crm_deal.board', object: 'crm_deal', viewKind: 'list', config: listView(view) };
    const saved = runRuntimeAuthoringRules({ type: 'view', item, context: { objects: OBJECTS } });
    expect(saved.errors).toEqual([]);
    expect(saved.advisories.filter((e) => e.rule === LIST_VIEW_FIELD_DOTTED)).toHaveLength(2);
  });
});

it('[#43828] `os explain list-view-field-dotted` states the form, its limits and the platform version it needs', () => {
  const text = explainRule(LIST_VIEW_FIELD_DOTTED)!.paragraphs.join('\n');
  for (const fact of ['`<lookup>.<field>`', '`sys_user`', 'two hops', '`sortable: true`', '`summary`', '`link: true`', '`engines`']) {
    expect(text, fact).toContain(fact);
  }
});
