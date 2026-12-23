// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #20371 — six `ComponentPropsMap` rows for the curated objectui public blocks
// that had none: `action:button`, `action:group`, `action:menu`, `action:icon`,
// `element:definition-list`, `element:repeater`.
//
// Before these rows the four `action:*` types were skipped by the props gate
// (outside every namespace the enum populates) and the two `element:*` lists
// were refused as `component-type-unknown` (inside the reserved `element:`
// namespace with neither an enum member nor a row). Each row is strict from
// birth, with its key set measured from the renderer's read points (recorded
// in `liveness/page.json`, row `regions`; the rows sit in `component.zod.ts`
// section 4b). The key sets are asserted WHOLE, as #18305's were: a row derived
// from read points is a claim about a complete set, and only an equality holds
// a later addition to having been measured too.

import { describe, expect, it } from 'vitest';
import {
  ActionButtonPropsSchema,
  ActionGroupPropsSchema,
  ActionIconPropsSchema,
  ActionMenuPropsSchema,
  ComponentPropsMap,
  ElementDefinitionListPropsSchema,
  ElementRepeaterPropsSchema,
} from './component.zod';
import {
  KNOWN_COMPONENT_TYPE_CANDIDATES,
  STRING_ARM_REGISTERED_TYPES,
  hasReservedComponentNamespace,
  isKnownComponentType,
} from './component-type-vocabulary';
import { ElementDataSourceSchema, PageComponentSchema, PageComponentType } from './page.zod';

type Issue = { code: string; path: PropertyKey[]; message: string; keys?: string[]; errors?: Issue[][] };

/** The issues of a failed safeParse — fails the test when the parse succeeded. */
const issuesOf = (result: { success: boolean; error?: { issues: unknown[] } }): Issue[] => {
  expect(result.success).toBe(false);
  return result.error!.issues as Issue[];
};

/** The one `unrecognized_keys` issue at the bag's root. */
const unknownKeyIssue = (result: { success: boolean; error?: { issues: unknown[] } }): Issue => {
  const at = issuesOf(result).filter((i) => i.code === 'unrecognized_keys' && i.path.length === 0);
  expect(at).toHaveLength(1);
  return at[0]!;
};

/** Top-level declared keys of a (lazy) strict object schema. */
const keysOf = (schema: unknown): string[] =>
  Object.keys((schema as { shape: Record<string, unknown> }).shape).sort();

const ROWS = {
  'action:button': ActionButtonPropsSchema,
  'action:group': ActionGroupPropsSchema,
  'action:menu': ActionMenuPropsSchema,
  'action:icon': ActionIconPropsSchema,
  'element:definition-list': ElementDefinitionListPropsSchema,
  'element:repeater': ElementRepeaterPropsSchema,
} as const;

describe('the six rows exist and are the exported schemas', () => {
  it.each(Object.entries(ROWS))('`%s` dispatches to its exported schema', (type, schema) => {
    expect(Object.keys(ComponentPropsMap)).toContain(type);
    expect((ComponentPropsMap as Record<string, unknown>)[type]).toBe(schema);
  });

  it('the page node still parses all six through the open `type` arm — the rows add no parse change there', () => {
    for (const type of Object.keys(ROWS)) {
      const node = PageComponentSchema.safeParse({ type, properties: { anything: 1 } });
      // The carrier stays an open bag: the rows are judged at the authoring
      // door (the props gate), not by `PageComponentSchema.parse`.
      expect(node.success, type).toBe(true);
    }
  });
});

describe('key sets, asserted whole — measured from the renderers\' read points', () => {
  // Forwarded to the action runner by `action:button` / `action:icon`
  // (`execute({ ...forwarded })`). `undoable` / `recordIdField` are forwarded
  // by the button only. `objectName` joined the forward with the pin that
  // carries it; the four renderers forward it, the two containers per member.
  // `endpoint` is forwarded too and deliberately NOT declared (#21005): no
  // console `api` handler reads it, and the rows refuse it with
  // `ActionSchema`'s rename onto `target` (`component-action-row-endpoint-21005.test.ts`).
  const FORWARDED = [
    'params', 'description', 'target', 'openIn', 'method', 'bodyExtra', 'bodyShape',
    'operation', 'patch', 'confirmText', 'successMessage', 'errorMessage', 'refreshAfter',
    'locations', 'toast', 'resultDialog', 'onSuccess', 'objectName',
  ];

  it('action:button', () => {
    expect(keysOf(ActionButtonPropsSchema)).toEqual([
      'name', 'label', 'icon', 'actionType', 'variant', 'size', 'visible', 'disabled',
      ...FORWARDED, 'undoable', 'recordIdField',
    ].sort());
  });

  it('action:icon — no `size` (fixed icon size), no `undoable` / `recordIdField` (not forwarded)', () => {
    expect(keysOf(ActionIconPropsSchema)).toEqual([
      'name', 'label', 'icon', 'actionType', 'variant', 'visible', 'disabled', ...FORWARDED,
    ].sort());
  });

  it('action:group — no group-level `name` (never read)', () => {
    expect(keysOf(ActionGroupPropsSchema)).toEqual(
      ['actions', 'display', 'location', 'label', 'icon', 'variant', 'size', 'visible'].sort(),
    );
  });

  it('action:menu', () => {
    expect(keysOf(ActionMenuPropsSchema)).toEqual(
      ['actions', 'label', 'icon', 'variant', 'size', 'visible'].sort(),
    );
  });

  it('element:definition-list', () => {
    expect(keysOf(ElementDefinitionListPropsSchema)).toEqual(['items', 'columns', 'inline'].sort());
  });

  it('element:repeater', () => {
    // `object` / `filter` / `sort` / `limit` are tombstones since v18 (#11509):
    // a `retiredKey()` stays a key of the walked shape, and the list's query is
    // the node-level `dataSource` binding.
    expect(keysOf(ElementRepeaterPropsSchema)).toEqual(
      ['object', 'titleField', 'fields', 'filter', 'sort', 'limit', 'emptyText', 'divided'].sort(),
    );
  });

  it('no row declares a node key (`className` / `style` / `id` stay on the node)', () => {
    for (const [type, schema] of Object.entries(ROWS)) {
      for (const nodeKey of ['className', 'style', 'id', 'dataSource', 'responsiveStyles']) {
        expect(keysOf(schema), `${type}.${nodeKey}`).not.toContain(nodeKey);
      }
    }
  });
});

describe('one accepted authored example per type, taken from objectui', () => {
  it('action:button — the node objectui\'s AGENTS.md teaches', () => {
    const authored = { label: 'Open details', actionType: 'url', target: '/users/ada' };
    expect(ActionButtonPropsSchema.parse(authored)).toEqual(authored);
  });

  it('action:icon — the registration\'s own defaults', () => {
    const authored = { icon: 'play', actionType: 'script', variant: 'ghost' as const };
    expect(ActionIconPropsSchema.parse(authored)).toEqual(authored);
  });

  it('action:group — the registration\'s defaults with one member action', () => {
    const authored = {
      display: 'inline' as const,
      variant: 'outline' as const,
      size: 'sm' as const,
      actions: [{ name: 'approve', label: 'Approve', type: 'api', target: '/api/approve' }],
    };
    expect(ActionGroupPropsSchema.parse(authored)).toEqual(authored);
  });

  it('action:menu — the registration\'s defaults with one member action', () => {
    const authored = {
      variant: 'ghost' as const,
      actions: [{ name: 'archive', label: 'Archive', type: 'script', tags: ['separator-before'] }],
    };
    expect(ActionMenuPropsSchema.parse(authored)).toEqual(authored);
  });

  it('element:definition-list — objectui\'s own renderer specimen', () => {
    const authored = {
      items: [
        { term: 'Status', description: 'Active' },
        { term: 'Owner', description: 'Ada' },
      ],
    };
    expect(ElementDefinitionListPropsSchema.parse(authored)).toEqual(authored);
  });

  it('element:repeater — objectui\'s own renderer specimen', () => {
    // The specimen's `object` moved onto the node-level binding in v18
    // (#11509); the props bag keeps the display keys.
    const authored = { fields: ['name'], emptyText: 'Nothing here' };
    expect(ElementRepeaterPropsSchema.parse(authored)).toEqual(authored);
  });
});

describe('strict from birth — an unknown key is refused on every row', () => {
  it.each(Object.entries(ROWS))('`%s` refuses an undeclared key, naming its surface', (type, schema) => {
    const issue = unknownKeyIssue(schema.safeParse({ notARealProp: 1 }));
    expect(issue.keys).toEqual(['notARealProp']);
    expect(issue.message).toContain(`\`${type}\``);
  });

  it('a node key written into the bag gets the wrong-layer prescription, not a bare refusal', () => {
    const issue = unknownKeyIssue(ActionButtonPropsSchema.safeParse({ label: 'X', className: 'mt-2' }));
    expect(issue.keys).toEqual(['className']);
    expect(issue.message).toContain('NODE');
  });
});

describe('what the measurement decided, pinned', () => {
  it('`name` is OPTIONAL on action:button — the renderer reads `schema.name ?? schema.label`', () => {
    expect(ActionButtonPropsSchema.safeParse({ label: 'Save', actionType: 'script' }).success).toBe(true);
  });

  it('`type` is refused on action:button / action:icon and renamed to `actionType`', () => {
    for (const schema of [ActionButtonPropsSchema, ActionIconPropsSchema]) {
      const issue = unknownKeyIssue(schema.safeParse({ label: 'X', type: 'url' }));
      expect(issue.keys).toEqual(['type']);
      expect(issue.message).toContain('`actionType`');
    }
  });

  it('`enabled` and `autoTrigger` are read-but-not-authorable on action:button / action:icon', () => {
    for (const schema of [ActionButtonPropsSchema, ActionIconPropsSchema]) {
      for (const key of ['enabled', 'autoTrigger']) {
        const issue = unknownKeyIssue(schema.safeParse({ label: 'X', [key]: true }));
        expect(issue.keys).toEqual([key]);
      }
    }
  });

  it('action:icon refuses `size` — the renderer pins the icon size', () => {
    expect(unknownKeyIssue(ActionIconPropsSchema.safeParse({ size: 'sm' })).keys).toEqual(['size']);
    // Firing control: the button sibling reads `size`.
    expect(ActionButtonPropsSchema.safeParse({ size: 'sm' }).success).toBe(true);
  });

  it('action:group refuses a group-level `name`, which the registration publishes and nothing reads', () => {
    expect(unknownKeyIssue(ActionGroupPropsSchema.safeParse({ name: 'toolbar' })).keys).toEqual(['name']);
  });

  it('`variant` / `size`: `primary` and `md` only where the renderer maps them', () => {
    // action:button maps both; action:icon maps `primary` (no `size` at all).
    expect(ActionButtonPropsSchema.safeParse({ variant: 'primary', size: 'md' }).success).toBe(true);
    expect(ActionIconPropsSchema.safeParse({ variant: 'primary' }).success).toBe(true);
    // action:menu hands both to the Button primitive unmapped; action:group
    // maps `md` on its dropdown trigger only, not in its default inline mode.
    for (const schema of [ActionMenuPropsSchema, ActionGroupPropsSchema]) {
      const variant = issuesOf(schema.safeParse({ variant: 'primary' }));
      expect(variant.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_value', 'variant']]);
      const size = issuesOf(schema.safeParse({ size: 'md' }));
      expect(size.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_value', 'size']]);
    }
  });

  it('`actions` is a LIST of action objects — a bare action-name list is refused', () => {
    for (const schema of [ActionGroupPropsSchema, ActionMenuPropsSchema]) {
      const issues = issuesOf(schema.safeParse({ actions: ['approve'] }));
      expect(issues.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_type', 'actions.0']]);
      // The object form, and the record shape the registration publishes, is
      // not a list either.
      expect(schema.safeParse({ actions: { approve: {} } }).success).toBe(false);
    }
  });

  it('a bare CEL `visible` normalizes to the canonical envelope; a boolean stays a literal', () => {
    const parsed = ActionMenuPropsSchema.parse({ visible: "record.status == 'open'" });
    expect(parsed.visible).toEqual({ dialect: 'cel', source: "record.status == 'open'" });
    expect(ActionButtonPropsSchema.parse({ visible: false, disabled: true })).toEqual({ visible: false, disabled: true });
  });

  it('definition-list `columns` is the NUMBER 1 or 2 — the registration\'s string spelling is refused', () => {
    expect(ElementDefinitionListPropsSchema.safeParse({ columns: 2 }).success).toBe(true);
    const issues = issuesOf(ElementDefinitionListPropsSchema.safeParse({ columns: '2' }));
    expect(issues.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_value', 'columns']]);
    expect(issues[0]!.message).toContain('`columns: 2`');
    expect(ElementDefinitionListPropsSchema.safeParse({ columns: 3 }).success).toBe(false);
  });

  it('definition-list items are strict — the designer\'s old `label` / `value` pair is refused and renamed', () => {
    const issues = issuesOf(ElementDefinitionListPropsSchema.safeParse({ items: [{ label: 'A', value: 1 }] }));
    const keyIssue = issues.find((i) => i.code === 'unrecognized_keys');
    expect(keyIssue?.path).toEqual(['items', 0]);
    expect(keyIssue?.keys).toEqual(['label', 'value']);
    expect(keyIssue?.message).toContain('`term`');
    expect(keyIssue?.message).toContain('`description`');
    // `term` is required on an item; `items` itself is optional (the renderer
    // shows its "No details" state for absent and empty alike).
    expect(issues.some((i) => i.code === 'invalid_type' && i.path.join('.') === 'items.0.term')).toBe(true);
    expect(ElementDefinitionListPropsSchema.safeParse({}).success).toBe(true);
  });

  it('repeater: its object is the binding\'s since v18 — the props bag requires none, and refuses a flat one', () => {
    // The measurement made the flat `object` REQUIRED (without it the list
    // never queries). #11509 moved the list onto the node-level `dataSource`,
    // so the requirement moved with it: the component-props lint reports a
    // repeater with no `dataSource.object`, and the props bag refuses `object`.
    expect(ElementRepeaterPropsSchema.safeParse({ fields: ['name'] }).success).toBe(true);
    const issues = issuesOf(ElementRepeaterPropsSchema.safeParse({ object: 'task', fields: ['name'] }));
    expect(issues.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_type', 'object']]);
    expect(issues[0]!.message).toContain('`dataSource.object`');
  });

  it('repeater `fields` takes a name or `{ field }`; the unrendered `label` is refused inside the union', () => {
    expect(ElementRepeaterPropsSchema.safeParse({ fields: ['a', { field: 'b' }] }).success).toBe(true);
    const [union] = issuesOf(ElementRepeaterPropsSchema.safeParse({ fields: [{ field: 'b', label: 'B' }] }));
    expect(union!.code).toBe('invalid_union');
    expect(union!.path).toEqual(['fields', 0]);
    // Exactly one arm judged keys, and only keys — the shape the props gate
    // unpacks back onto its unknown-key rule.
    const keyArms = union!.errors!.filter((arm) => arm.some((i) => i.code === 'unrecognized_keys'));
    expect(keyArms).toHaveLength(1);
    expect(keyArms[0]!.map((i) => i.keys)).toEqual([['label']]);
  });

  it('repeater `filter` / `sort` / `limit` are the binding\'s since v18, in the family\'s one orthography', () => {
    // Born on the rule array and the sort array; #11509 moved all three onto
    // the node-level `dataSource`, which carries the same shapes.
    const ok = ElementDataSourceSchema.safeParse({
      object: 'task',
      filter: [{ field: 'status', operator: 'equals', value: 'open' }],
      sort: [{ field: 'due_date', order: 'asc' }],
      limit: 10,
    });
    expect(ok.success).toBe(true);
    const record = issuesOf(ElementDataSourceSchema.safeParse({ object: 'task', filter: { status: 'open' } }));
    expect(record.map((i) => [i.code, i.path.join('.')])).toEqual([['invalid_type', 'filter']]);
    const limit = issuesOf(ElementDataSourceSchema.safeParse({ object: 'task', limit: 0 }));
    expect(limit.map((i) => [i.code, i.path.join('.')])).toEqual([['too_small', 'limit']]);
    // …and the flat keys are refused at the props bag, with the prescription.
    for (const key of ['filter', 'sort', 'limit']) {
      const flat = issuesOf(ElementRepeaterPropsSchema.safeParse({ [key]: [] }));
      expect(flat.map((i) => [i.code, i.path.join('.')]), key).toEqual([['invalid_type', key]]);
    }
  });

  it('`objectName` is declared where the renderer forwards it — on the action, never on a container', () => {
    for (const schema of [ActionButtonPropsSchema, ActionIconPropsSchema]) {
      expect(schema.parse({ label: 'Close child', objectName: 'task' })).toEqual({ label: 'Close child', objectName: 'task' });
    }
    // `action:group` / `action:menu` forward each MEMBER's `objectName`: it
    // rides the member object, which declares it (#21464, the S-final stage) ...
    for (const schema of [ActionGroupPropsSchema, ActionMenuPropsSchema]) {
      const member = { name: 'close', label: 'Close', type: 'script', objectName: 'task' };
      expect(schema.safeParse({ actions: [member] }).success).toBe(true);
      // ... and a container-level one is read by nothing.
      expect(unknownKeyIssue(schema.safeParse({ objectName: 'task' })).keys).toEqual(['objectName']);
    }
  });

  it('repeater: the `object-*` family\'s `objectName` is refused and pointed at the binding\'s `object`', () => {
    // Until v18 this renamed to the flat `object`; that key retired onto the
    // node-level binding (#11509), so the spelling points there instead.
    const issue = unknownKeyIssue(ElementRepeaterPropsSchema.safeParse({ objectName: 'task' }));
    expect(issue.keys).toEqual(['objectName']);
    expect(issue.message).toContain('`dataSource.object`');
  });
});

describe('the `element:` vocabulary admits the two lists through their rows', () => {
  it('both are reserved-namespace AND known — `component-type-unknown` no longer refuses them', () => {
    for (const type of ['element:definition-list', 'element:repeater']) {
      expect(hasReservedComponentNamespace(type), type).toBe(true);
      expect(isKnownComponentType(type), type).toBe(true);
      expect(KNOWN_COMPONENT_TYPE_CANDIDATES, type).toContain(type);
    }
    // Firing control: a typo inside the same namespace is still unknown, so
    // the claim did not open the namespace — it named two members of it.
    expect(isKnownComponentType('element:repeatr')).toBe(false);
    expect(hasReservedComponentNamespace('element:repeatr')).toBe(true);
  });

  it('they join by ROW, not by enum member or string-arm ledger entry (the `element:metadata_viewer` shape)', () => {
    for (const type of ['element:definition-list', 'element:repeater']) {
      expect(PageComponentType.options as readonly string[]).not.toContain(type);
      expect(STRING_ARM_REGISTERED_TYPES).not.toContain(type);
    }
  });

  it('the four `action:*` types stay outside every reserved namespace — the rows add no vocabulary claim', () => {
    for (const type of ['action:button', 'action:group', 'action:menu', 'action:icon']) {
      expect(hasReservedComponentNamespace(type), type).toBe(false);
      expect(isKnownComponentType(type), type).toBe(true);
    }
  });
});

describe('`action:menu` / `action:group` take an inline locale map for their texts, as `element:button` does (#41390)', () => {
  const LEAVE = { en: 'Leave organization', zh: '离开此组织' };
  const CONFIRM = { en: 'Leave this organization?', 'zh-CN': '确定离开此组织？' };
  const OWNER_REASON = { en: 'Transfer ownership first', 'zh-CN': '需先转交所有权' };
  /** The cloud 我的组织 card's member, every text an inline locale map. */
  const leaveMember = {
    name: 'leave_organization',
    type: 'api',
    target: '/api/v1/cloud/organizations/leave',
    label: LEAVE,
    description: { en: 'You lose access at once.', 'zh-CN': '离开后立即失去访问权限。' },
    confirmText: CONFIRM,
    successMessage: { en: 'You left the organization', 'zh-CN': '已离开此组织' },
    errorMessage: { en: 'Could not leave', 'zh-CN': '离开失败' },
    disabled: true,
    disabledReason: OWNER_REASON,
  };
  const CONTAINERS = [
    ['action:menu', ActionMenuPropsSchema],
    ['action:group', ActionGroupPropsSchema],
  ] as const;

  it.each(CONTAINERS)('%s accepts a locale map on the trigger `label` and on every member text, with a member `disabledReason`', (_type, schema) => {
    const result = schema.safeParse({ label: { en: 'More', 'zh-CN': '更多' }, actions: [leaveMember] });
    expect(result.error?.issues ?? []).toEqual([]);
    expect(result.success).toBe(true);
  });

  it.each(CONTAINERS)('%s keeps every string spelling it took before (CONTROL)', (_type, schema) => {
    const result = schema.safeParse({
      label: 'More',
      actions: [{
        name: 'leave_organization', type: 'api', target: '/api/v1/cloud/organizations/leave',
        label: 'Leave organization', description: 'You lose access at once.',
        confirmText: 'Leave {{ record.name }}?', successMessage: { dialect: 'template', source: 'Left' },
        errorMessage: 'Could not leave', disabledReason: 'Transfer ownership first',
      }],
    });
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it.each(CONTAINERS)('%s still refuses a non-string, non-map text — at the member key, not as an unknown key', (_type, schema) => {
    for (const key of ['label', 'description', 'confirmText', 'successMessage', 'errorMessage', 'disabledReason']) {
      const result = schema.safeParse({ actions: [{ name: 'x', type: 'script', [key]: 42 }] });
      const issues = issuesOf(result);
      expect(issues.some((i) => i.path.join('.') === `actions.0.${key}`), key).toBe(true);
      expect(issues.some((i) => i.code === 'unrecognized_keys'), key).toBe(false);
    }
    const trigger = issuesOf(schema.safeParse({ label: 42 }));
    expect(trigger.map((i) => i.path.join('.'))).toEqual(['label']);
  });

  it.each(CONTAINERS)('%s refuses a blank `disabledReason`, as a registered action does', (_type, schema) => {
    const issues = issuesOf(schema.safeParse({ actions: [{ name: 'x', type: 'script', disabledReason: '  ' }] }));
    expect(issues.map((i) => i.path.join('.'))).toContain('actions.0.disabledReason');
  });

  it('the locale map is keyed by locale tags: the retired `{ key, defaultValue }` reference form is refused', () => {
    const issues = issuesOf(ActionMenuPropsSchema.safeParse({ actions: [{ name: 'x', type: 'script', label: { key: 'a.b', defaultValue: 'X' } }] }));
    expect(issues.map((i) => i.path.join('.'))).toContain('actions.0.label');
  });
});
