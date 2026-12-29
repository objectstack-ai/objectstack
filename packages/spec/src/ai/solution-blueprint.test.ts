// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  BlueprintViewSchema,
  SolutionBlueprintSchema,
  SolutionBlueprintStrictSchema,
  defineSolutionBlueprint,
  type SolutionBlueprint,
} from './solution-blueprint.zod';
import { ViewFilterRuleSchema } from '../ui/view.zod';
import { SortItemSchema } from '../shared/enums.zod';
import { FieldSchema, FieldType, SelectOptionSchema, multiDeclarableFieldTypes } from '../data/field.zod';
import { FILE_REFERENCE_TYPES } from '../data/field-value.zod';
import { ObjectSchema } from '../data/object.zod';
import { VIRTUAL_FIELD_AGGREGATE_REMEDY } from '../data/aggregate-field-type-compatibility';

const validBlueprint: SolutionBlueprint = {
  summary: 'A simple project tracker',
  assumptions: ['Projects own many tasks', 'Tasks have a status'],
  objects: [
    {
      name: 'project',
      label: 'Project',
      fields: [
        { name: 'name', label: 'Name', type: 'text', required: true },
        { name: 'due_date', type: 'date' },
      ],
    },
    {
      name: 'task',
      label: 'Task',
      fields: [
        { name: 'title', type: 'text', required: true },
        { name: 'status', type: 'select', options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] },
        { name: 'project_id', type: 'lookup', reference: 'project' },
      ],
    },
  ],
  views: [
    { object: 'task', name: 'open_tasks', label: 'Open Tasks', type: 'list', columns: ['title', 'status'] },
  ],
};

describe('SolutionBlueprintSchema', () => {
  it('parses a valid blueprint', () => {
    const parsed = SolutionBlueprintSchema.parse(validBlueprint);
    expect(parsed.objects).toHaveLength(2);
    expect(parsed.objects[1].fields[2]).toMatchObject({ type: 'lookup', reference: 'project' });
    expect(parsed.views?.[0].type).toBe('list');
  });

  it('keeps summaryOperations (incl. a conditional roll-up) on a summary field', () => {
    // z.object STRIPS unknown keys, so before this slot existed a blueprint that
    // correctly declared { type:'summary', summaryOperations:{…filter…} } lost the
    // config at the parse waist and materialized runtime-dead (cloud#970).
    const parsed = SolutionBlueprintSchema.parse({
      summary: 'tasks',
      objects: [
        {
          name: 'project',
          fields: [
            { name: 'task_total', type: 'summary', summaryOperations: { object: 'task', field: 'id', function: 'count' } },
            {
              name: 'completed_task_count', type: 'summary',
              summaryOperations: { object: 'task', field: 'id', function: 'count', filter: { status: 'completed' } },
            },
            {
              name: 'open_task_count', type: 'summary',
              summaryOperations: { object: 'task', function: 'count', conditions: [{ field: 'status', op: 'ne', value: 'completed' }] },
            },
          ],
        },
      ],
    });
    expect(parsed.objects[0].fields[0].summaryOperations).toEqual({ object: 'task', field: 'id', function: 'count' });
    expect(parsed.objects[0].fields[1].summaryOperations?.filter).toEqual({ status: 'completed' });
    expect(parsed.objects[0].fields[2].summaryOperations?.conditions).toEqual([
      { field: 'status', op: 'ne', value: 'completed' },
    ]);
  });

  it('accepts a blueprint with no top-level `summary` — a prose one-liner must not sink a valid build', () => {
    // cloud#970: apply_blueprint parses the model's re-emitted blueprint with this
    // schema. A missing `summary` used to hard-fail with `path: "summary"`, which
    // the model read as "the summary FIELDS are invalid" and repaired by deleting
    // the roll-up fields.
    const parsed = SolutionBlueprintSchema.parse({
      objects: [{ name: 'thing', fields: [{ name: 'name', type: 'text' }] }],
    });
    expect(parsed.summary).toBeUndefined();
    expect(parsed.objects).toHaveLength(1);
  });

  it('defaults assumptions to an empty array and view type to list', () => {
    const parsed = SolutionBlueprintSchema.parse({
      summary: 'minimal',
      objects: [{ name: 'thing', fields: [{ name: 'name', type: 'text' }] }],
      views: [{ object: 'thing', name: 'all_things', columns: ['name'] }],
    });
    expect(parsed.assumptions).toEqual([]);
    expect(parsed.views?.[0].type).toBe('list');
  });

  it('accepts gallery and gantt as first-class view kinds (not only list/form/kanban/calendar)', () => {
    // A build agent that wants a poster wall or a schedule must be able to PROPOSE
    // a gallery/gantt view directly — otherwise the closest allowed enum value
    // (list) wins and the view silently downgrades to a grid.
    const parsed = SolutionBlueprintSchema.parse({
      summary: 'events',
      objects: [{ name: 'event', fields: [{ name: 'name', type: 'text' }, { name: 'poster', type: 'image' }] }],
      views: [
        { object: 'event', name: 'poster_wall', type: 'gallery', columns: ['poster', 'name'] },
        { object: 'event', name: 'schedule', type: 'gantt', columns: ['name'] },
      ],
    });
    expect(parsed.views?.map((v) => v.type)).toEqual(['gallery', 'gantt']);
  });

  it('still rejects a missing `objects` — structure is required even though prose is not', () => {
    const { objects: _drop, ...noObjects } = validBlueprint;
    expect(() => SolutionBlueprintSchema.parse(noObjects)).toThrow();
  });

  it('rejects an invalid field type', () => {
    expect(() =>
      SolutionBlueprintSchema.parse({
        summary: 'bad',
        objects: [{ name: 'x', fields: [{ name: 'f', type: 'not_a_real_type' }] }],
      }),
    ).toThrow();
  });

  it('rejects a non-snake_case object name', () => {
    expect(() =>
      SolutionBlueprintSchema.parse({
        summary: 'bad',
        objects: [{ name: 'MyObject', fields: [{ name: 'f', type: 'text' }] }],
      }),
    ).toThrow();
  });

  it('rejects more than 2 clarifying questions', () => {
    expect(() =>
      SolutionBlueprintSchema.parse({
        summary: 'too many questions',
        objects: [{ name: 'x', fields: [{ name: 'f', type: 'text' }] }],
        questions: ['a?', 'b?', 'c?'],
      }),
    ).toThrow();
  });

  it('defineSolutionBlueprint validates and returns the parsed value', () => {
    const bp = defineSolutionBlueprint(validBlueprint);
    expect(bp.summary).toBe('A simple project tracker');
  });

  it('accepts an optional app with explicit nav', () => {
    const parsed = SolutionBlueprintSchema.parse({
      ...validBlueprint,
      app: {
        name: 'project_mgmt',
        label: 'Project Management',
        icon: 'kanban',
        nav: [
          { type: 'object', target: 'project', label: 'Projects' },
          { type: 'object', target: 'task' },
          { type: 'dashboard', target: 'overview' },
        ],
      },
    });
    expect(parsed.app?.name).toBe('project_mgmt');
    expect(parsed.app?.nav).toHaveLength(3);
    expect(parsed.app?.nav?.[1].type).toBe('object'); // default applied
  });

  it('allows an app with no nav (auto-surfaced at apply time)', () => {
    const parsed = SolutionBlueprintSchema.parse({
      ...validBlueprint,
      app: { name: 'pm', label: 'PM' },
    });
    expect(parsed.app?.nav).toBeUndefined();
  });

  it('app is optional', () => {
    expect(SolutionBlueprintSchema.parse(validBlueprint).app).toBeUndefined();
  });

  it('rejects a non-snake_case app name', () => {
    expect(() =>
      SolutionBlueprintSchema.parse({ ...validBlueprint, app: { name: 'MyApp' } }),
    ).toThrow();
  });

  it('rejects an invalid nav item type', () => {
    expect(() =>
      SolutionBlueprintSchema.parse({
        ...validBlueprint,
        app: { name: 'pm', nav: [{ type: 'flow', target: 'project' }] },
      }),
    ).toThrow();
  });

  it('accepts dashboard widgets that name an explicit measure + groupBy', () => {
    const parsed = SolutionBlueprintSchema.parse({
      ...validBlueprint,
      dashboards: [
        {
          name: 'overview',
          widgets: [
            { id: 'revenue', title: 'Total revenue', object: 'task', chart: 'metric', measure: 'amount' },
            { id: 'by_status', title: 'By status', object: 'task', chart: 'bar', measure: 'count', groupBy: 'status' },
          ],
        },
      ],
    });
    expect(parsed.dashboards?.[0].widgets?.[0]).toMatchObject({ measure: 'amount' });
    expect(parsed.dashboards?.[0].widgets?.[1]).toMatchObject({ measure: 'count', groupBy: 'status' });
  });

  it('allows a dashboard widget to omit measure + groupBy (builder infers them)', () => {
    const parsed = SolutionBlueprintSchema.parse({
      ...validBlueprint,
      dashboards: [{ name: 'overview', widgets: [{ id: 'w1', title: 'Tasks', object: 'task', chart: 'metric' }] }],
    });
    expect(parsed.dashboards?.[0].widgets?.[0].measure).toBeUndefined();
    expect(parsed.dashboards?.[0].widgets?.[0].groupBy).toBeUndefined();
  });

  it('rejects a non-snake_case widget measure / groupBy', () => {
    expect(() =>
      SolutionBlueprintSchema.parse({
        ...validBlueprint,
        dashboards: [{ name: 'd', widgets: [{ id: 'w', object: 'task', chart: 'bar', groupBy: 'By Status' }] }],
      }),
    ).toThrow();
  });

  it('carries an explicit sharingModel (OWD) through the parse — user visibility intent must survive to apply', () => {
    // cloud#1466: the ADR-0090 publish gate refuses a custom object without a
    // sharingModel, and cloud stamps a deterministic default in every authoring
    // path. Before this slot existed, z.object STRIPPED the key at this waist,
    // so a propose-stage "this is personal data → private" was silently replaced
    // by the default (public_read_write) — the most expensive silence on the
    // privacy axis. Cloud's `objectBody` cast-read picks the key up from here.
    const owds = [
      'private', 'company_read', 'company_read_write', 'public_read', 'public_read_company_write', 'public_read_write',
      'controlled_by_parent',
    ] as const;
    for (const owd of owds) {
      const parsed = SolutionBlueprintSchema.parse({
        summary: 'hr',
        objects: [{ name: 'performance_review', sharingModel: owd, fields: [{ name: 'score', type: 'number' }] }],
      });
      expect(parsed.objects[0].sharingModel).toBe(owd);
    }
  });

  it('sharingModel is optional — omitting it defers to the platform default', () => {
    const parsed = SolutionBlueprintSchema.parse({
      summary: 's',
      objects: [{ name: 'thing', fields: [{ name: 'name', type: 'text' }] }],
    });
    expect(parsed.objects[0].sharingModel).toBeUndefined();
  });

  it('does NOT carry an undeclared sibling key — the sharingModel accept is not pass-through', () => {
    // The pin that keeps the accept above non-vacuous: this schema strips
    // undeclared keys, so "sharingModel survives the parse" is evidence the key
    // is DECLARED, only as long as an undeclared sibling provably does not
    // survive. `publicSharing` is a real key on the full ObjectSchema (the
    // share-link policy) that the blueprint deliberately does not author.
    const parsed = SolutionBlueprintSchema.parse({
      summary: 's',
      objects: [{
        name: 'review',
        sharingModel: 'private',
        publicSharing: { enabled: true },
        fields: [{ name: 'name', type: 'text' }],
      }],
    });
    expect(parsed.objects[0].sharingModel).toBe('private');
    expect('publicSharing' in parsed.objects[0]).toBe(false);
  });

  it('rejects a non-canonical sharingModel value (legacy aliases are not part of the vocabulary)', () => {
    // ADR-0090 D4: the canonical values only. A legacy alias must fail loudly here,
    // not be carried through to fail (or worse, pass) at publish time.
    const result = SolutionBlueprintSchema.safeParse({
      summary: 's',
      objects: [{ name: 'review', sharingModel: 'read_write', fields: [{ name: 'name', type: 'text' }] }],
    });
    expect(result.success).toBe(false);
  });

  describe('view filters + sort (a view named by a condition carries the condition)', () => {
    const taskObject = {
      name: 'task',
      fields: [
        { name: 'title', type: 'text' as const },
        { name: 'status', type: 'select' as const },
        { name: 'due_date', type: 'date' as const },
      ],
    };
    const overdueRules = [
      { field: 'due_date', operator: 'less_than' as const, value: '{today}' },
      { field: 'status', operator: 'not_equals' as const, value: 'completed' },
    ];
    /** The first issue of a failed lenient parse, as `{ path, code }`. */
    const firstIssue = (input: unknown) => {
      const result = SolutionBlueprintSchema.safeParse(input);
      expect(result.success).toBe(false);
      const issue = result.success ? undefined : result.error.issues[0];
      return { path: issue?.path, code: issue?.code };
    };

    it('carries a view\'s filters and sort through the parse — z.object would strip an undeclared key', () => {
      const parsed = SolutionBlueprintSchema.parse({
        summary: 's',
        objects: [taskObject],
        views: [{
          object: 'task', name: 'overdue_tasks', label: '逾期任务', columns: ['title', 'due_date'],
          filters: overdueRules,
          sort: [{ field: 'due_date', order: 'asc' }],
        }],
      });
      expect(parsed.views?.[0].filters).toEqual(overdueRules);
      expect(parsed.views?.[0].sort).toEqual([{ field: 'due_date', order: 'asc' }]);
    });

    it('keeps both keys optional — a view over every record omits them', () => {
      const parsed = SolutionBlueprintSchema.parse({
        summary: 's',
        objects: [taskObject],
        views: [{ object: 'task', name: 'all_tasks' }],
      });
      expect(parsed.views?.[0].filters).toBeUndefined();
      expect(parsed.views?.[0].sort).toBeUndefined();
    });

    it('declares no new format: `filters` IS ViewFilterRuleSchema and `sort` IS the shared SortItemSchema', () => {
      // Identity, not shape: a copy would agree today and drift on the next
      // edit of the ListView rule, which is the dialect this key must not fork.
      const shape = (BlueprintViewSchema as any).shape;
      expect(shape.filters.unwrap().element).toBe(ViewFilterRuleSchema);
      expect(shape.sort.unwrap().element).toBe(SortItemSchema);
    });

    it('refuses a rule that compares two fields, which the strict mirror cannot carry (#45477)', () => {
      const rule = { field: 'due_date', operator: 'after', value: { $field: 'promised_on' } };
      expect(ViewFilterRuleSchema.safeParse(rule).success).toBe(true);
      const parsed = BlueprintViewSchema.safeParse({ object: 'task', name: 'late_tasks', filters: [rule] });
      expect(parsed.error?.issues).toEqual([expect.objectContaining({
        path: ['filters', 0, 'value'],
        message: expect.stringContaining('compares a field with a value, never with another field'),
      })]);
    });

    it('refuses an operator outside the view-filter vocabulary, at the rule\'s own path', () => {
      expect(firstIssue({
        summary: 's',
        objects: [taskObject],
        views: [{ object: 'task', name: 'overdue_tasks', filters: [{ field: 'due_date', operator: 'older_than', value: '{today}' }] }],
      })).toEqual({ path: ['views', 0, 'filters', 0, 'operator'], code: 'invalid_value' });
    });

    it('refuses the list-view rule\'s value-shape violations too (the rule is reused, refinement included)', () => {
      // The strict mirror cannot express this coupling in JSON Schema; the
      // lenient parse `apply_blueprint` runs is where it is refused.
      expect(firstIssue({
        summary: 's',
        objects: [taskObject],
        views: [{ object: 'task', name: 'open_or_new', filters: [{ field: 'status', operator: 'in', value: 'open' }] }],
      })).toEqual({ path: ['views', 0, 'filters', 0, 'value'], code: 'custom' });
    });

    it('refuses a sort order outside asc / desc, at the entry\'s own path', () => {
      expect(firstIssue({
        summary: 's',
        objects: [taskObject],
        views: [{ object: 'task', name: 'by_due', sort: [{ field: 'due_date', order: 'descending' }] }],
      })).toEqual({ path: ['views', 0, 'sort', 0, 'order'], code: 'invalid_value' });
    });

    it('refuses a bare-string sort clause — the array is the only spelling, as on ListView', () => {
      expect(firstIssue({
        summary: 's',
        objects: [taskObject],
        views: [{ object: 'task', name: 'by_due', sort: 'due_date desc' }],
      })).toEqual({ path: ['views', 0, 'sort'], code: 'invalid_type' });
    });
  });

  describe('option `kind` + object `stageField` (an AI-built status field ships its lifecycle kinds)', () => {
    const LOAN_STAGES = [
      { label: '申请中', value: 'applied', kind: 'open' as const },
      { label: '已放款', value: 'disbursed', kind: 'open' as const },
      { label: '已还清', value: 'repaid', kind: 'won' as const },
      { label: '已核销', value: 'written_off', kind: 'lost' as const },
    ];
    const loanObject = (stages: Array<Record<string, unknown>> = LOAN_STAGES, extra: Record<string, unknown> = {}) => ({
      name: 'loan',
      fields: [
        { name: 'title', type: 'text' as const },
        { name: 'status', type: 'select' as const, options: stages },
      ],
      stageField: 'status',
      ...extra,
    });
    /** The first issue of a failed lenient parse, as `{ path, code }`. */
    const firstIssue = (input: unknown) => {
      const result = SolutionBlueprintSchema.safeParse(input);
      expect(result.success).toBe(false);
      const issue = result.success ? undefined : result.error.issues[0];
      return { path: issue?.path, code: issue?.code };
    };

    it('carries every option\'s kind and the object\'s stageField through the parse — z.object would strip an undeclared key', () => {
      const parsed = SolutionBlueprintSchema.parse({ summary: 's', objects: [loanObject()] });
      expect(parsed.objects[0].stageField).toBe('status');
      expect(parsed.objects[0].fields[1].options?.map((o) => o.kind)).toEqual(['open', 'open', 'won', 'lost']);
    });

    it('keeps both keys optional — a plain select on an object that names no stage field omits them', () => {
      const parsed = SolutionBlueprintSchema.parse(validBlueprint);
      const task = parsed.objects.find((o) => o.name === 'task');
      expect(task?.stageField).toBeUndefined();
      const status = task?.fields.find((f) => f.name === 'status');
      expect(status?.options?.every((o) => !Object.prototype.hasOwnProperty.call(o, 'kind'))).toBe(true);
    });

    it('reuses SelectOption.kind\'s enum by identity — the blueprint spells no lifecycle vocabulary of its own', () => {
      // Identity, not shape: a copy would agree today and drift the day the
      // object field's option gains or loses a kind.
      const ownEnum = (SelectOptionSchema as any).shape.kind.unwrap();
      const lenientKind = (SolutionBlueprintSchema as any).shape.objects.element.shape.fields.element.shape
        .options.unwrap().element.shape.kind;
      const strictKind = (SolutionBlueprintStrictSchema as any).shape.objects.element.shape.fields.element.shape
        .options.unwrap().element.shape.kind;
      expect(lenientKind.unwrap()).toBe(ownEnum);
      expect(strictKind.unwrap()).toBe(ownEnum);
      expect(ownEnum.options).toEqual(['open', 'won', 'lost']);
    });

    it('refuses a kind outside open / won / lost, at the option\'s own path', () => {
      const stages = LOAN_STAGES.map((o) => (o.value === 'repaid' ? { ...o, kind: 'done' } : o));
      expect(firstIssue({ summary: 's', objects: [loanObject(stages)] }))
        .toEqual({ path: ['objects', 0, 'fields', 1, 'options', 2, 'kind'], code: 'invalid_value' });
    });

    it('refuses a stageField that is not a snake_case field name', () => {
      expect(firstIssue({ summary: 's', objects: [loanObject(LOAN_STAGES, { stageField: 'Status' })] }))
        .toEqual({ path: ['objects', 0, 'stageField'], code: 'invalid_format' });
    });

    it('carries exactly what the object schema reads: a 1:1 copy parses, and an option missing its kind is refused at both doors', () => {
      // The two keys land on the object schema's own spellings — `stageField`
      // on the object, `kind` on the option — so a plain copy is all an
      // applier has to do, and the copy parses.
      const toObject = (bp: ReturnType<typeof loanObject>) => ({
        name: bp.name,
        fields: Object.fromEntries(bp.fields.map(({ name, ...field }) => [name, { label: name, ...field }])),
        stageField: bp.stageField,
      });
      const parsed = SolutionBlueprintSchema.parse({ summary: 's', objects: [loanObject()] }).objects[0];
      expect(ObjectSchema.safeParse(toObject(parsed as ReturnType<typeof loanObject>)).success).toBe(true);

      // [#32764] An option missing its kind is refused by the blueprint parse
      // `apply_blueprint` runs, before anything is staged, at the option's own
      // array path; the object schema refuses the same option at its map path.
      const forgot = LOAN_STAGES.map((o) => (o.value === 'written_off' ? { label: o.label, value: o.value } : o));
      expect(firstIssue({ summary: 's', objects: [loanObject(forgot)] }))
        .toEqual({ path: ['objects', 0, 'fields', 1, 'options', 3, 'kind'], code: 'custom' });
      const refused = ObjectSchema.safeParse(toObject(loanObject(forgot)));
      expect(refused.success).toBe(false);
      expect(refused.error?.issues.map((i) => ({ path: i.path, code: i.code })))
        .toEqual([{ path: ['fields', 'status', 'options', 3, 'kind'], code: 'custom' }]);
    });

    describe('[#32764] the blueprint object runs the object schema\'s stage-field rule', () => {
      /** Every issue of a lenient blueprint parse of one object, as `{ path, code }`. */
      const issues = (object: Record<string, unknown>) => {
        const result = SolutionBlueprintSchema.safeParse({ summary: 's', objects: [object] });
        return result.success ? [] : result.error.issues.map((i) => ({ path: i.path, code: i.code }));
      };
      /** The same object as an `ObjectSchema` body: the field array keyed by name. */
      const asObject = (object: { name: string; fields: Array<Record<string, unknown>>; stageField?: string }) => ({
        name: object.name,
        fields: Object.fromEntries(object.fields.map(({ name, ...field }) => [name as string, { label: name, ...field }])),
        ...(object.stageField !== undefined ? { stageField: object.stageField } : {}),
      });

      it('refuses one issue per option without kind, each at that option\'s own path', () => {
        const noKinds = LOAN_STAGES.map(({ label, value }) => ({ label, value }));
        expect(issues(loanObject(noKinds))).toEqual([0, 1, 2, 3].map((i) => (
          { path: ['objects', 0, 'fields', 1, 'options', i, 'kind'], code: 'custom' }
        )));
      });

      it('accepts the same stage field once every option declares its kind', () => {
        expect(issues(loanObject())).toEqual([]);
      });

      it('locates the option by the field\'s index in the ARRAY, wherever the stage field sits', () => {
        const forgot = LOAN_STAGES.map((o, i) => (i === 0 ? { label: o.label, value: o.value } : o));
        const object = {
          name: 'loan',
          fields: [
            { name: 'status', type: 'select' as const, options: forgot },
            { name: 'title', type: 'text' as const },
          ],
          stageField: 'status',
        };
        expect(issues(object)).toEqual([{ path: ['objects', 0, 'fields', 0, 'options', 0, 'kind'], code: 'custom' }]);
      });

      it('judges EVERY entry carrying the stage field\'s name: a kind-less duplicate after a clean one is refused at its own index', () => {
        // Which of two same-named entries an applier keeps is the applier's
        // choice, so the parse judges both rather than betting on one.
        const noKinds = LOAN_STAGES.map(({ label, value }) => ({ label, value }));
        const object = {
          name: 'loan',
          fields: [
            { name: 'title', type: 'text' as const },
            { name: 'status', type: 'select' as const, options: LOAN_STAGES },
            { name: 'status', type: 'select' as const, options: noKinds.slice(0, 1) },
          ],
          stageField: 'status',
        };
        expect(issues(object)).toEqual([{ path: ['objects', 0, 'fields', 2, 'options', 0, 'kind'], code: 'custom' }]);
        // …and the reverse order: the kind-less one first, the clean one after.
        const reversed = { ...object, fields: [object.fields[0], object.fields[2], object.fields[1]] };
        expect(issues(reversed)).toEqual([{ path: ['objects', 0, 'fields', 1, 'options', 0, 'kind'], code: 'custom' }]);
      });

      it('refuses a stage field that holds no single option code, at stageField', () => {
        const object = loanObject(LOAN_STAGES.map(({ label, value }) => ({ label, value })));
        object.fields[1] = { ...object.fields[1], type: 'multiselect' as never };
        expect(issues(object)).toEqual([{ path: ['objects', 0, 'stageField'], code: 'custom' }]);
      });

      it('leaves alone what the object schema leaves alone: no stageField, an undeclared one, a field with no options', () => {
        const noKinds = LOAN_STAGES.map(({ label, value }) => ({ label, value }));
        const { stageField: _omit, ...withoutStageField } = loanObject(noKinds);
        expect(issues(withoutStageField)).toEqual([]);
        expect(issues(loanObject(noKinds, { stageField: 'phase' }))).toEqual([]);
        const optionless = loanObject(noKinds);
        optionless.fields[1] = { name: 'status', type: 'select' as const } as never;
        expect(issues(optionless)).toEqual([]);
      });

      it('agrees with ObjectSchema on every case: refused by one iff refused by the other, with as many issues', () => {
        // One rule, not two that agree today: the blueprint hands its field
        // array to the very function `ObjectSchema` runs. This walks the
        // cases that function distinguishes and holds the verdicts equal.
        const noKinds = LOAN_STAGES.map(({ label, value }) => ({ label, value }));
        const oneMissing = LOAN_STAGES.map((o, i) => (i === 2 ? { label: o.label, value: o.value } : o));
        let refusedCases = 0;
        const cases: Array<{ type: string; options?: Array<Record<string, unknown>>; stageField?: string }> = [
          { type: 'select', options: LOAN_STAGES },
          { type: 'select', options: noKinds },
          { type: 'select', options: oneMissing },
          { type: 'radio', options: noKinds },
          { type: 'radio', options: LOAN_STAGES },
          { type: 'multiselect', options: noKinds },
          { type: 'select' },
          { type: 'text' },
          { type: 'select', options: noKinds, stageField: 'missing_field' },
        ];
        for (const c of cases) {
          const object = {
            name: 'loan',
            fields: [
              { name: 'title', type: 'text' },
              { name: 'status', type: c.type, ...(c.options ? { options: c.options } : {}) },
            ],
            stageField: c.stageField ?? 'status',
          };
          // Only the stage rule's two issue sites are compared: the object
          // schema judges the field itself too (a select with no options),
          // which is not this rule and not the blueprint's to repeat.
          const stageRule = (path: PropertyKey[]) => path.at(-1) === 'kind' || path.at(-1) === 'stageField';
          const blueprint = issues(object).filter((i) => stageRule(i.path)).length;
          const result = ObjectSchema.safeParse(asObject(object));
          const viaObject = result.success ? 0 : result.error.issues.filter((i) => stageRule(i.path)).length;
          expect({ case: c, blueprint }).toEqual({ case: c, blueprint: viaObject });
          refusedCases += blueprint > 0 ? 1 : 0;
        }
        // The walk is not vacuous: four of the cases above are refusals.
        expect(refusedCases).toBe(4);
      });
    });
  });
});

// The strict mirror is what `generateObject` sends to OpenAI: every property
// must be present in `required` (optional → nullable), and no open `z.record`
// (seedData dropped). A live run proved the lenient schema's optional fields
// made OpenAI strict structured outputs reject the request.
describe('SolutionBlueprintStrictSchema (OpenAI strict mirror)', () => {
  const strictBp = {
    summary: 's',
    assumptions: [],
    questions: null,
    objects: [
      {
        name: 'project',
        label: null,
        description: null,
        icon: null,
        color: null,
        sharingModel: null,
        nameField: null,
        stageField: null,
        fields: [
          { name: 'name', label: null, type: 'text', required: null, reference: null, options: null, summaryOperations: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null },
        ],
      },
    ],
    views: null,
    dashboards: null,
    app: null,
  };

  it('accepts a blueprint with null for every optional field', () => {
    const parsed = SolutionBlueprintStrictSchema.parse(strictBp);
    expect(parsed.objects[0].fields[0].type).toBe('text');
    expect(parsed.views).toBeNull();
    expect(parsed.app).toBeNull();
  });

  it('accepts gallery/gantt view kinds in the strict mirror (the structured-output contract)', () => {
    // This is the schema the build agent's structured output is validated against,
    // so the gallery/gantt enum values MUST live here too — else the model can
    // never emit them and a requested gallery degrades to a list/grid.
    const parsed = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      views: [
        { object: 'event', name: 'wall', label: null, type: 'gallery', columns: null, groupBy: null, filters: null, sort: null, startDateField: null },
        { object: 'event', name: 'plan', label: null, type: 'gantt', columns: null, groupBy: null, filters: null, sort: null, startDateField: null },
      ],
    });
    expect(parsed.views?.map((v) => v.type)).toEqual(['gallery', 'gantt']);
  });

  it('requires every top-level key to be present (OpenAI strict needs all in `required`)', () => {
    const { views: _v, ...missingViews } = strictBp;
    expect(() => SolutionBlueprintStrictSchema.parse(missingViews)).toThrow();
  });

  it('requires every (nullable) field key to be present — omitting `label` throws', () => {
    const badField = {
      ...strictBp,
      objects: [
        { name: 'x', label: null, description: null, icon: null, color: null, sharingModel: null, nameField: null, stageField: null, fields: [{ name: 'f', type: 'text', required: null, reference: null, options: null, summaryOperations: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null }] },
      ],
    };
    // `f` is missing the (nullable, required) `label` key.
    delete (badField.objects[0].fields[0] as { label?: unknown }).label;
    expect(() => SolutionBlueprintStrictSchema.parse(badField)).toThrow();
  });

  it('carries summaryOperations on a strict field, with the predicate as a flat conditions ARRAY', () => {
    // The design step's structured output is the ONLY place a conditional
    // roll-up can be designed — the aggregation is known there ("已完成任务数
    // counts only completed tasks") and roll-ups only recompute on child writes,
    // so a config bolted on after the build's sample data loaded stays empty.
    // Strict mode cannot express the canonical `filter` MAP, hence `conditions`.
    const parsed = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      objects: [
        {
          name: 'project',
          label: null,
          description: null,
          icon: null,
          color: null,
          sharingModel: null,
          nameField: null,
          stageField: null,
          fields: [
            {
              name: 'task_total', label: '任务总数', type: 'summary', required: null, reference: null, options: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null,
              summaryOperations: { object: 'task', function: 'count', field: 'id', relationshipField: null, conditions: null },
            },
            {
              name: 'completed_task_count', label: '已完成任务数', type: 'summary', required: null, reference: null, options: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null,
              summaryOperations: {
                object: 'task', function: 'count', field: 'id', relationshipField: null,
                conditions: [{ field: 'status', op: 'eq', value: 'completed' }],
              },
            },
          ],
        },
      ],
    });
    expect(parsed.objects[0].fields[0].summaryOperations).toMatchObject({ object: 'task', function: 'count' });
    expect(parsed.objects[0].fields[0].summaryOperations?.conditions).toBeNull();
    expect(parsed.objects[0].fields[1].summaryOperations?.conditions).toEqual([
      { field: 'status', op: 'eq', value: 'completed' },
    ]);
  });

  it('drops the un-strict-able seedData record (OpenAI strict cannot represent open key/value maps)', () => {
    expect('seedData' in SolutionBlueprintStrictSchema.shape).toBe(false);
  });

  it('carries sharingModel on a strict object — nullable, and REQUIRED to be present (OpenAI strict)', () => {
    // Shape pin: the strict mirror is the structured-output contract the design
    // model emits against — without the key here, the propose-stage LLM can
    // never author an OWD choice, whatever the lenient schema accepts.
    const objectShape = (SolutionBlueprintStrictSchema as any).shape.objects.element.shape;
    expect('sharingModel' in objectShape).toBe(true);

    // null is accepted (defer to the platform default)…
    const parsed = SolutionBlueprintStrictSchema.parse(strictBp);
    expect(parsed.objects[0].sharingModel).toBeNull();

    // …an explicit OWD choice is carried…
    const explicit = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      objects: [{ ...strictBp.objects[0], sharingModel: 'private' }],
    });
    expect(explicit.objects[0].sharingModel).toBe('private');

    // …and OMITTING the key throws (strict mode: every key in `required`).
    const missingKey = { ...strictBp, objects: [{ ...strictBp.objects[0] }] };
    delete (missingKey.objects[0] as { sharingModel?: unknown }).sharingModel;
    expect(() => SolutionBlueprintStrictSchema.parse(missingKey)).toThrow();
  });

  it('carries nameField on a strict object — nullable, and REQUIRED to be present (OpenAI strict)', () => {
    // Shape pin: the strict mirror is the structured-output contract the design
    // model emits against — without the key here, the propose-stage LLM can
    // never author an ADR-0079 record-title choice, whatever the lenient schema
    // accepts, and the platform auto-pick always wins.
    const objectShape = (SolutionBlueprintStrictSchema as any).shape.objects.element.shape;
    expect('nameField' in objectShape).toBe(true);

    // null is accepted (defer to the platform auto-pick)…
    const parsed = SolutionBlueprintStrictSchema.parse(strictBp);
    expect(parsed.objects[0].nameField).toBeNull();

    // …an explicit record-title choice is carried…
    const explicit = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      objects: [{ ...strictBp.objects[0], nameField: 'name' }],
    });
    expect(explicit.objects[0].nameField).toBe('name');

    // …and OMITTING the key throws (strict mode: every key in `required`).
    const missingKey = { ...strictBp, objects: [{ ...strictBp.objects[0] }] };
    delete (missingKey.objects[0] as { nameField?: unknown }).nameField;
    expect(() => SolutionBlueprintStrictSchema.parse(missingKey)).toThrow();
  });

  describe('stageField + option kind (the model names the stage field and states each option\'s kind, or says null)', () => {
    const statusField = (options: Array<Record<string, unknown>>) => ({
      name: 'status', label: null, type: 'select', required: null, reference: null, options, summaryOperations: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null,
    });
    const STAGES = [
      { label: 'New', value: 'new', kind: 'open' },
      { label: 'Closed Won', value: 'closed_won', kind: 'won' },
      { label: 'Closed Lost', value: 'closed_lost', kind: 'lost' },
    ];
    const withStatus = (options: Array<Record<string, unknown>>, stageField: string | null = 'status') => ({
      ...strictBp,
      objects: [{ ...strictBp.objects[0], stageField, fields: [...strictBp.objects[0].fields, statusField(options)] }],
    });
    /** The issue paths of a failed strict parse. */
    const issuePaths = (input: unknown) => {
      const result = SolutionBlueprintStrictSchema.safeParse(input);
      expect(result.success).toBe(false);
      return result.success ? [] : result.error.issues.map((i) => i.path.join('.'));
    };

    it('carries the stage field and every option\'s kind — the lifecycle is expressible in the structured output', () => {
      const parsed = SolutionBlueprintStrictSchema.parse(withStatus(STAGES));
      expect(parsed.objects[0].stageField).toBe('status');
      expect(parsed.objects[0].fields[1].options?.map((o) => o.kind)).toEqual(['open', 'won', 'lost']);
    });

    it('accepts null for both — an object with no stage field, options with no stated kind', () => {
      const parsed = SolutionBlueprintStrictSchema.parse(
        withStatus(STAGES.map((o) => ({ ...o, kind: null })), null),
      );
      expect(parsed.objects[0].stageField).toBeNull();
      expect(parsed.objects[0].fields[1].options?.every((o) => o.kind === null)).toBe(true);
    });

    it('requires both keys to be present (OpenAI strict: every key in `required`)', () => {
      const noStageField = withStatus(STAGES);
      delete (noStageField.objects[0] as { stageField?: unknown }).stageField;
      expect(issuePaths(noStageField)).toEqual(['objects.0.stageField']);

      const noKind = withStatus(STAGES.map((o, i) => (i === 1 ? { label: o.label, value: o.value } : o)));
      expect(issuePaths(noKind)).toEqual(['objects.0.fields.1.options.1.kind']);
    });

    it('refuses a kind outside open / won / lost', () => {
      expect(issuePaths(withStatus(STAGES.map((o, i) => (i === 1 ? { ...o, kind: 'done' } : o)))))
        .toEqual(['objects.0.fields.1.options.1.kind']);
    });

    it('refuses a stageField that is not a snake_case field name', () => {
      expect(issuePaths(withStatus(STAGES, 'Status'))).toEqual(['objects.0.stageField']);
    });
  });

  it('carries viewName on a strict nav item — nullable, and REQUIRED to be present (OpenAI strict)', () => {
    // cloud#2150 shape pin. This mirror is the design step's output contract,
    // so a `viewName` that exists only in the lenient schema is a fix on no
    // path the product actually runs: `propose_blueprint` could never author a
    // board entry, and `apply_blueprint` would accept a key nothing emits.
    const navShape = (SolutionBlueprintStrictSchema as any).shape.app.unwrap().shape.nav.unwrap().element.shape;
    expect('viewName' in navShape).toBe(true);

    // null is accepted (the entry opens the object's default list)…
    const bare = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      app: { name: 'ticketing', label: null, icon: null, nav: [
        { type: 'object', target: 'ticket', label: '工单列表', icon: 'list', viewName: null },
      ] },
    });
    expect(bare.app?.nav?.[0].viewName).toBeNull();

    // …and the whole point of the card: list AND board for ONE object, told
    // apart by the view each entry opens rather than by decoration.
    const board = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      app: { name: 'ticketing', label: null, icon: null, nav: [
        { type: 'object', target: 'ticket', label: '工单列表', icon: 'list', viewName: null },
        { type: 'object', target: 'ticket', label: '工单看板', icon: 'kanban', viewName: 'ticket_status_board' },
      ] },
    });
    expect(board.app?.nav?.map((n) => n.viewName)).toEqual([null, 'ticket_status_board']);

    // …and OMITTING the key throws (strict mode: every key in `required`).
    const missingKey = {
      ...strictBp,
      app: { name: 'ticketing', label: null, icon: null, nav: [{ type: 'object', target: 'ticket', label: null, icon: null }] },
    };
    expect(() => SolutionBlueprintStrictSchema.parse(missingKey)).toThrow();
  });

  it('accepts the QUALIFIED <object>.<view> spelling too — the applier normalizes, the mirror must not refuse', () => {
    // `viewName` is deliberately un-regexed on BOTH sides: a view answers to a
    // bare key and to the `<object>.<key>` name its staged record carries.
    // Constraining it here would make one of the two legal to generate and
    // illegal to apply (cloud#1967).
    const parsed = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      app: { name: 'ticketing', label: null, icon: null, nav: [
        { type: 'object', target: 'ticket', label: '工单看板', icon: 'kanban', viewName: 'ticket.ticket_status_board' },
      ] },
    });
    expect(parsed.app?.nav?.[0].viewName).toBe('ticket.ticket_status_board');
  });

  it('accepts a dashboard widget carrying the (nullable) measure + groupBy + condition keys', () => {
    const parsed = SolutionBlueprintStrictSchema.parse({
      ...strictBp,
      dashboards: [
        {
          name: 'overview',
          label: null,
          widgets: [
            { id: 'revenue', title: 'Total revenue', object: 'project', chart: 'metric', measure: 'amount', aggregate: 'sum', groupBy: null, condition: null },
            { id: 'low_stock', title: 'Low stock', object: 'project', chart: 'table', measure: null, aggregate: null, groupBy: null, condition: { field: 'qty', op: 'lt', value: 10 } },
          ],
        },
      ],
    });
    expect(parsed.dashboards?.[0].widgets?.[0]).toMatchObject({ measure: 'amount', groupBy: null });
    expect(parsed.dashboards?.[0].widgets?.[0].condition).toBeNull();
    expect(parsed.dashboards?.[0].widgets?.[1].condition).toMatchObject({ field: 'qty', op: 'lt', value: 10 });
  });

  it('requires the (nullable) measure + groupBy widget keys to be present (OpenAI strict)', () => {
    const missingKeys = {
      ...strictBp,
      // widget omits `measure` and `groupBy` — strict mode needs every key in `required`.
      dashboards: [{ name: 'd', label: null, widgets: [{ id: 'w', title: null, object: null, chart: null }] }],
    };
    expect(() => SolutionBlueprintStrictSchema.parse(missingKeys)).toThrow();
  });

  describe('view filters + sort (the model states a view\'s filter or says null)', () => {
    const strictView = {
      object: 'task', name: 'overdue_tasks', label: '逾期任务', type: 'list', columns: ['title', 'due_date'], groupBy: null, startDateField: null,
    };
    /** The first issue of a failed strict parse, as `{ path, code }`. */
    const firstIssue = (input: unknown) => {
      const result = SolutionBlueprintStrictSchema.safeParse(input);
      expect(result.success).toBe(false);
      const issue = result.success ? undefined : result.error.issues[0];
      return { path: issue?.path, code: issue?.code };
    };

    it('carries a view\'s filters and sort — the filter its name promises is expressible in the structured output', () => {
      const filters = [
        { field: 'due_date', operator: 'less_than', value: '{today}' },
        { field: 'status', operator: 'not_equals', value: 'completed' },
        { field: 'status', operator: 'in', value: ['open', 'blocked'] },
        { field: 'archived_at', operator: 'is_null', value: null },
      ];
      const parsed = SolutionBlueprintStrictSchema.parse({
        ...strictBp,
        views: [{ ...strictView, filters, sort: [{ field: 'due_date', order: 'asc' }] }],
      });
      expect(parsed.views?.[0].filters).toEqual(filters);
      expect(parsed.views?.[0].sort).toEqual([{ field: 'due_date', order: 'asc' }]);
    });

    it('accepts null for both keys — a view over every record, in the platform default order', () => {
      const parsed = SolutionBlueprintStrictSchema.parse({
        ...strictBp,
        views: [{ ...strictView, name: 'all_tasks', filters: null, sort: null }],
      });
      expect(parsed.views?.[0].filters).toBeNull();
      expect(parsed.views?.[0].sort).toBeNull();
    });

    it('requires both keys to be present (OpenAI strict: every key in `required`)', () => {
      expect(firstIssue({ ...strictBp, views: [{ ...strictView, sort: null }] }))
        .toEqual({ path: ['views', 0, 'filters'], code: 'invalid_type' });
      expect(firstIssue({ ...strictBp, views: [{ ...strictView, filters: null }] }))
        .toEqual({ path: ['views', 0, 'sort'], code: 'invalid_type' });
    });

    it('requires a rule\'s `value` key to be present — null is the unary operators\' spelling', () => {
      expect(firstIssue({
        ...strictBp,
        views: [{ ...strictView, filters: [{ field: 'archived_at', operator: 'is_null' }], sort: null }],
      // `invalid_union`: an absent key fails every arm of the nullable value union.
      })).toEqual({ path: ['views', 0, 'filters', 0, 'value'], code: 'invalid_union' });
    });

    it('takes the canonical operator vocabulary only — a legacy shorthand is not a word the model may emit', () => {
      expect(firstIssue({
        ...strictBp,
        views: [{ ...strictView, filters: [{ field: 'status', operator: 'eq', value: 'open' }], sort: null }],
      })).toEqual({ path: ['views', 0, 'filters', 0, 'operator'], code: 'invalid_value' });
    });

    it('refuses a sort order outside asc / desc', () => {
      expect(firstIssue({
        ...strictBp,
        views: [{ ...strictView, filters: null, sort: [{ field: 'due_date', order: 'descending' }] }],
      })).toEqual({ path: ['views', 0, 'sort', 0, 'order'], code: 'invalid_value' });
    });
  });
});

// ---------------------------------------------------------------------------
// The mirror and the lenient schema must not diverge.
//
// This pin is the actual lesson of the `formula` gap it was added with. The
// blueprint could name `type: 'formula'` (it uses the full `FieldType` enum)
// but had no `expression` key in EITHER schema — so a model could declare a
// formula field and had no way, anywhere on this surface, to say what it
// computes. It materialized runtime-dead, cloud's graph-lint correctly flagged
// `formula_without_expression`, and the prescribed fix ("set the expression")
// was unwritable in the blueprint the agent was holding. Detected, but
// unfixable on the surface that produced it.
//
// A key that exists in one schema and not the other is the same defect waiting
// to happen: the mirror is what the model may EMIT, the lenient schema is what
// downstream READS. Drift in either direction silently drops authored config.
// ---------------------------------------------------------------------------
describe('strict mirror ↔ lenient schema — key parity', () => {
  const lenientFieldKeys = () =>
    Object.keys((SolutionBlueprintSchema as any).shape.objects.element.shape.fields.element.shape).sort();
  const strictFieldKeys = () =>
    Object.keys((SolutionBlueprintStrictSchema as any).shape.objects.element.shape.fields.element.shape).sort();

  it('the field schemas carry exactly the same keys', () => {
    expect(strictFieldKeys()).toEqual(lenientFieldKeys());
  });

  it('the select OPTION schemas carry exactly the same keys', () => {
    // One level below the field pin, for the reason the filter-rule pin sits
    // below the view pin: both sides declare the option inline, so a key added
    // to one is a key the other drops. `kind` is the reason this pin exists —
    // with it on the lenient side only, the design model could never state an
    // option's lifecycle kind, and the object schema refuses a stage field
    // whose options do not each declare one. No deliberate exclusions.
    const optionKeys = (root: any) =>
      Object.keys(root.shape.objects.element.shape.fields.element.shape.options.unwrap().element.shape).sort();
    expect(optionKeys(SolutionBlueprintStrictSchema)).toEqual(optionKeys(SolutionBlueprintSchema));
    expect(optionKeys(SolutionBlueprintSchema)).toEqual(['kind', 'label', 'value']);
  });

  it('the OBJECT schemas carry exactly the same keys', () => {
    // The `nameField` gap proved the field-level pin alone is not enough: the
    // lenient object schema carried the ADR-0079 record-title key while the
    // strict mirror did not, so the design-stage model could never author it —
    // detected by cloud lint, unfixable on the surface that produced it. There
    // are NO deliberate object-level exclusions (measured: both sides carry
    // name/label/description/fields/sharingModel/nameField/stageField); if one
    // ever becomes deliberate, list it explicitly here with its reason.
    const lenientObjectKeys = Object.keys(
      (SolutionBlueprintSchema as any).shape.objects.element.shape,
    ).sort();
    const strictObjectKeys = Object.keys(
      (SolutionBlueprintStrictSchema as any).shape.objects.element.shape,
    ).sort();
    expect(strictObjectKeys).toEqual(lenientObjectKeys);
    // `stageField` named outright: it is the only trigger of the object
    // schema's mandatory-kind rule, so the option key pin above is half a fix
    // without it.
    expect(lenientObjectKeys).toContain('stageField');
  });

  it('the NAV ITEM schemas carry exactly the same keys', () => {
    // Widened for cloud#2150, the third time the same gap was found one level
    // further out (fields → objects → nav items). The nav item is where "which
    // VIEW does this menu entry open" lives; with `viewName` on one side only,
    // the design step could not author a board entry (mirror missing) or the
    // applier would drop one it was handed (lenient missing). There are NO
    // deliberate nav-level exclusions; if one ever becomes deliberate, list it
    // explicitly here with its reason.
    const lenientNavKeys = Object.keys(
      (SolutionBlueprintSchema as any).shape.app.unwrap().shape.nav.unwrap().element.shape,
    ).sort();
    const strictNavKeys = Object.keys(
      (SolutionBlueprintStrictSchema as any).shape.app.unwrap().shape.nav.unwrap().element.shape,
    ).sort();
    expect(strictNavKeys).toEqual(lenientNavKeys);
  });

  const lenientViewShape = () => (SolutionBlueprintSchema as any).shape.views.unwrap().element.shape;
  const strictViewShape = () => (SolutionBlueprintStrictSchema as any).shape.views.unwrap().element.shape;

  it('the VIEW schemas carry exactly the same keys', () => {
    // Widened with `filters` / `sort`, the fourth level of the same gap
    // (fields → objects → nav items → views). The view is where "WHICH records
    // does this view show" lives; with the key on the lenient side only, the
    // design step could never state the filter its view's name promises, and the
    // applier would accept a filter no proposal can contain. There are NO
    // deliberate view-level exclusions (measured: both sides carry
    // object/name/label/type/columns/groupBy/filters/sort/startDateField); if one ever becomes
    // deliberate, list it explicitly here with its reason.
    expect(Object.keys(strictViewShape()).sort()).toEqual(Object.keys(lenientViewShape()).sort());
    expect(Object.keys(lenientViewShape())).toEqual(expect.arrayContaining(['filters', 'sort', 'startDateField']));
  });

  it('the DASHBOARD and WIDGET schemas carry exactly the same keys', () => {
    // The fifth level of the same gap, pinned with the widget `aggregate`
    // (ruling A on cloud#3607 row 2): with the key on the lenient side only,
    // the design model could never say "average", and a widget meant to
    // average a number field summed it. No deliberate exclusions at either
    // level (measured: both sides carry name/label/widgets, and the widget
    // id/title/object/chart/measure/aggregate/groupBy/condition).
    const dashboardShape = (root: any) => root.shape.dashboards.unwrap().element.shape;
    const widgetShape = (root: any) => dashboardShape(root).widgets.unwrap().element.shape;
    expect(Object.keys(dashboardShape(SolutionBlueprintStrictSchema)).sort())
      .toEqual(Object.keys(dashboardShape(SolutionBlueprintSchema)).sort());
    expect(Object.keys(widgetShape(SolutionBlueprintStrictSchema)).sort())
      .toEqual(Object.keys(widgetShape(SolutionBlueprintSchema)).sort());
    expect(Object.keys(widgetShape(SolutionBlueprintSchema))).toContain('aggregate');
    // Value parity for the enum the VALUE-parity walker below cannot see.
    expect([...widgetShape(SolutionBlueprintStrictSchema).aggregate.unwrap().options].sort())
      .toEqual([...widgetShape(SolutionBlueprintSchema).aggregate.unwrap().options].sort());
  });

  it('the view FILTER RULE and SORT ENTRY shapes carry exactly the same keys', () => {
    // One level down, for the same reason the field pin sits under the object
    // pin: the strict mirror re-declares these two shapes inline (strict mode
    // cannot take the lenient rule's preprocess / refinement), so a key added to
    // `ViewFilterRuleSchema` or `SortItemSchema` would otherwise be one the
    // model can never emit. No deliberate exclusions at either level.
    const keysOf = (arraySchema: any) => Object.keys(arraySchema.unwrap().element.shape).sort();
    expect(keysOf(strictViewShape().filters)).toEqual(keysOf(lenientViewShape().filters));
    expect(keysOf(strictViewShape().sort)).toEqual(keysOf(lenientViewShape().sort));
  });

  it('the strict filter rule offers exactly the view-filter operator vocabulary the lenient rule accepts', () => {
    // Value parity for the one enum the VALUE-parity walker below cannot see
    // (it indexes string patterns): the lenient operator is an enum behind a
    // preprocess, the strict one the same enum without it. A canonical operator
    // missing here is one the model cannot choose; an extra one, a rule the
    // applier refuses.
    const strictOperators = strictViewShape().filters.unwrap().element.shape.operator.options;
    const lenientOperators = lenientViewShape().filters.unwrap().element.shape.operator.def.out.options;
    expect([...strictOperators].sort()).toEqual([...lenientOperators].sort());
    const strictOrders = strictViewShape().sort.unwrap().element.shape.order.options;
    const lenientOrders = lenientViewShape().sort.unwrap().element.shape.order.options;
    expect([...strictOrders].sort()).toEqual([...lenientOrders].sort());
  });

  it('carries `viewName`, so a menu entry can say WHICH view it opens', () => {
    // Guards the specific hole (cloud#2150): this surface can always author a
    // kanban view AND a nav entry, so without a way to bind the two the model's
    // only remaining move is a duplicate entry distinguished by label alone —
    // which is what shipped, silently, to users.
    const lenientNavKeys = Object.keys(
      (SolutionBlueprintSchema as any).shape.app.unwrap().shape.nav.unwrap().element.shape,
    );
    const strictNavKeys = Object.keys(
      (SolutionBlueprintStrictSchema as any).shape.app.unwrap().shape.nav.unwrap().element.shape,
    );
    expect(lenientNavKeys).toContain('viewName');
    expect(strictNavKeys).toContain('viewName');
  });

  it('states ONE `label` rule on both sides: the empty spelling inherits, a written label is verbatim', () => {
    // cloud#2021. The lenient describe said what an absent label means; the
    // strict mirror — the describe the design model actually reads — said only
    // "or null", so nothing on the generating side told the model that null is
    // the choice that follows a rename of the target. Each side spells "empty"
    // its own way (`absent` / `null`) and "written" its own way (`present` /
    // `a string`); what each spelling MEANS must be the same text on both.
    const navLabelDescribe = (schema: any): string =>
      schema.shape.app.unwrap().shape.nav.unwrap().element.shape.label.description;
    const rule = (describe: string) => ({
      empty: describe.match(/\b(?:absent|null) ⇒ ([^;]+);/)?.[1],
      written: describe.match(/\b(?:present|a string) ⇒ ([^.]+)\./)?.[1],
    });
    const lenient = rule(navLabelDescribe(SolutionBlueprintSchema));
    const strict = rule(navLabelDescribe(SolutionBlueprintStrictSchema));
    expect(strict.empty).toBeDefined();
    expect(strict.written).toBeDefined();
    expect(strict).toEqual(lenient);
  });

  it('round-trips a list + board pair on ONE object through the lenient schema', () => {
    const parsed = SolutionBlueprintSchema.parse({
      summary: 's',
      objects: [{ name: 'ticket', fields: [{ name: 'title', type: 'text' }, { name: 'status', type: 'select' }] }],
      views: [{ object: 'ticket', name: 'ticket_status_board', type: 'kanban', groupBy: 'status' }],
      app: {
        name: 'ticket_management',
        nav: [
          { type: 'object', target: 'ticket', label: '工单列表', icon: 'list' },
          { type: 'object', target: 'ticket', label: '工单看板', icon: 'kanban', viewName: 'ticket_status_board' },
        ],
      },
    });
    // The negative control rides along: the entry that named no view keeps
    // carrying none, so the default-list behaviour is untouched.
    expect(parsed.app?.nav?.map((n) => n.viewName)).toEqual([undefined, 'ticket_status_board']);
  });

  it('carries `expression`, so a formula field can state what it computes', () => {
    // Guards the specific hole: `FieldType` includes `formula`, so this surface
    // can always NAME one. If it cannot also carry the body, every formula it
    // produces is dead on arrival.
    expect(lenientFieldKeys()).toContain('expression');
    expect(strictFieldKeys()).toContain('expression');
  });

  it('round-trips a formula field with its expression through the lenient schema', () => {
    const parsed = SolutionBlueprintSchema.parse({
      summary: 's',
      objects: [{
        name: 'invoice',
        nameField: 'title',
        fields: [
          { name: 'order_no', type: 'text' },
          { name: 'customer', type: 'text' },
          { name: 'title', type: 'formula', expression: "record.order_no + ' · ' + record.customer" },
        ],
      }],
    });
    expect(parsed.objects[0].fields[2].expression).toBe("record.order_no + ' · ' + record.customer");
  });
});

// ---------------------------------------------------------------------------
// VALUE parity — the twin of the key-parity gate above (cloud#1967).
//
// The key gate pins WHICH keys each side carries. Nothing pinned the
// CONSTRAINTS on those keys, and they had drifted: every identifier in the
// lenient schema carried `.regex(SNAKE_CASE)`, the strict mirror carried none.
// So the model could legally GENERATE `1_49` for a select option value (from a
// 「1-49人」 label) and `apply_blueprint` — which validates against the LENIENT
// schema — then rejected the very blueprint the user had approved:
//   objects.0.fields.2.options.0.value: Invalid string: must match pattern
//   /^[a-z_][a-z0-9_]*$/
// Nothing was staged, the approval became a no-op, and the build landed only
// because the model happened to retry with a repaired blueprint the user never
// saw. Two declarations of one contract, disagreeing about values.
// ---------------------------------------------------------------------------
describe('strict mirror ↔ lenient schema — VALUE parity', () => {
  /** The regex a zod string leaf enforces, or null when it enforces none. */
  const patternOf = (schema: any): string | null => {
    const checks = schema?.def?.checks;
    if (!Array.isArray(checks)) return null;
    for (const c of checks) {
      const p = c?._zod?.def?.pattern;
      if (p) return String(p);
    }
    return null;
  };

  /**
   * Index every string leaf reachable from `schema` by its authoring path,
   * mapping it to the pattern it enforces. Wrapper nodes (optional / nullable /
   * default / lazy) are transparent so the lenient `.optional()` and the strict
   * `.nullable()` spelling of the same key land on the SAME path.
   */
  const indexPatterns = (schema: any): Map<string, string | null> => {
    const out = new Map<string, string | null>();
    const seen = new Set<unknown>();
    const walk = (node: any, path: string, depth: number): void => {
      if (!node || depth > 12) return;
      const def = node.def;
      if (!def) return;
      switch (def.type) {
        case 'optional':
        case 'nullable':
        case 'default':
        case 'prefault':
        case 'nonoptional':
        case 'readonly':
          return walk(def.innerType, path, depth + 1);
        case 'lazy':
          return walk(def.getter(), path, depth + 1);
        case 'array':
          return walk(def.element, `${path}[]`, depth + 1);
        case 'object': {
          if (seen.has(def.shape)) return;
          seen.add(def.shape);
          for (const [key, child] of Object.entries(def.shape as Record<string, unknown>)) {
            walk(child, path ? `${path}.${key}` : key, depth + 1);
          }
          return;
        }
        case 'string':
          out.set(path, patternOf(node));
          return;
        default:
          return; // unions / enums / records / numbers carry no identifier pattern
      }
    };
    walk(schema, '', 0);
    return out;
  };

  /**
   * The paths where the mirror is DELIBERATELY narrower than the applier, each
   * with both patterns spelled out. Narrower is the one safe direction: every
   * value the model can generate is still one the applier accepts. Each entry
   * must carry its reason; the pin below fails on any drift not listed here and
   * on any listed entry that no longer drifts.
   */
  const DELIBERATE_NARROWER_MIRROR: Record<string, { lenient: string; strict: string; reason: string }> = {
    // [#32762] The applier also admits the qualified `OBJECT.KEY` view name
    // when the qualifier is the view's own object: a cross-key rule the
    // per-leaf mirror cannot state, so the mirror keeps the bare key and the
    // model cannot generate a qualifier naming another object.
    'views[].name': {
      lenient: String(/^(?:[a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*$/),
      strict: String(/^[a-z_][a-z0-9_]*$/),
      reason: 'qualified OBJECT.KEY admitted on apply, cross-key, not generated',
    },
  };

  it('every identifier the applier constrains is constrained the same way in the model-facing mirror', () => {
    const lenient = indexPatterns(SolutionBlueprintSchema);
    const strict = indexPatterns(SolutionBlueprintStrictSchema);
    // Only paths BOTH sides carry are comparable — the key-parity gate above
    // owns "which keys exist"; this one owns "what values they accept".
    const drifting = [...lenient.entries()]
      .filter(([path]) => strict.has(path))
      .filter(([path, pattern]) => strict.get(path) !== pattern);
    const drift = drifting
      .filter(([path]) => !Object.prototype.hasOwnProperty.call(DELIBERATE_NARROWER_MIRROR, path))
      .map(([path, pattern]) => `${path}: lenient ${pattern ?? 'none'} vs strict ${strict.get(path) ?? 'none'}`);
    expect(drift).toEqual([]);
    // Every listed exception still drifts, and exactly as listed.
    for (const [path, expected] of Object.entries(DELIBERATE_NARROWER_MIRROR)) {
      expect({ path, lenient: lenient.get(path), strict: strict.get(path) })
        .toEqual({ path, lenient: expected.lenient, strict: expected.strict });
    }
  });

  it('the model cannot emit the leading-digit option value the applier rejects', () => {
    // The exact value from the live run: a 「1-49人」 company-size band.
    const optionsWithLeadingDigit = [
      { label: '1-49人', value: '1_49' },
      { label: '50-199人', value: '50_199' },
    ];
    const lenient = SolutionBlueprintSchema.safeParse({
      summary: 's',
      objects: [{
        name: 'customer',
        fields: [{ name: 'company_size', type: 'select', options: optionsWithLeadingDigit }],
      }],
    });
    expect(lenient.success).toBe(false);

    const strict = SolutionBlueprintStrictSchema.safeParse({
      summary: 's',
      assumptions: [],
      questions: null,
      objects: [{
        name: 'customer',
        label: null,
        description: null,
        icon: null,
        color: null,
        sharingModel: null,
        nameField: null,
        stageField: null,
        fields: [{
          name: 'company_size',
          label: null,
          type: 'select',
          required: null,
          reference: null,
          // Every strict option key present (`kind: null`), so the ONLY defect
          // left in this proposal is the leading digit the pin is about.
          options: optionsWithLeadingDigit.map((o) => ({ ...o, kind: null })),
          summaryOperations: null,
          expression: null,
          defaultValue: null,
          multiple: null,
          accept: null,
          maxSize: null,
        }],
      }],
      views: null,
      dashboards: null,
      app: null,
    });
    // Before cloud#1967 this parse SUCCEEDED — the proposal was legal to
    // generate and illegal to apply.
    expect(strict.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Widget `aggregate` (ruling A on cloud#3607 row 2) and the calendar view's
// `startDateField` (ruling B on cloud#3607). Both are optional on the lenient
// side and required-but-nullable on the strict mirror.
// ---------------------------------------------------------------------------
describe('blueprint widget `aggregate` and calendar view `startDateField`', () => {
  const AGGREGATES = ['sum', 'avg', 'min', 'max', 'count'] as const;
  const strictBase = {
    summary: 's',
    assumptions: [],
    questions: null,
    objects: [{
      name: 'interview', label: null, description: null, icon: null, color: null, sharingModel: null, nameField: null, stageField: null,
      fields: [{
        name: 'score', label: null, type: 'number', required: null, reference: null, options: null,
        summaryOperations: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null,
      }],
    }],
    views: null,
    dashboards: null,
    app: null,
  };
  const strictWidget = (aggregate: unknown) => ({
    ...strictBase,
    dashboards: [{ name: 'hiring', label: null, widgets: [{
      id: 'avg_score', title: '平均面试评分', object: 'interview', chart: 'metric',
      measure: aggregate === 'count' ? null : 'score', aggregate, groupBy: null, condition: null,
    }] }],
  });
  const lenientWidget = (widget: Record<string, unknown>) => ({
    summary: 's',
    objects: [{ name: 'interview', fields: [{ name: 'score', type: 'number' }] }],
    dashboards: [{ name: 'hiring', widgets: [{ id: 'w', object: 'interview', chart: 'metric', ...widget }] }],
  });
  const strictView = (view: Record<string, unknown>) => ({
    ...strictBase,
    views: [{
      object: 'interview', name: 'interview_calendar', label: null, type: 'calendar', columns: null,
      groupBy: null, filters: null, sort: null, startDateField: null, ...view,
    }],
  });
  /** The issues of a failed parse, as `{ path, code }`. */
  const issuesOf = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; code: string }> } }) => {
    expect(result.success).toBe(false);
    return (result.error?.issues ?? []).map((i) => ({ path: i.path, code: i.code }));
  };

  it.each(AGGREGATES)('accepts aggregate %s on both sides', (aggregate) => {
    expect(SolutionBlueprintStrictSchema.parse(strictWidget(aggregate)).dashboards?.[0].widgets?.[0].aggregate)
      .toBe(aggregate);
    const measure = aggregate === 'count' ? {} : { measure: 'score' };
    expect(SolutionBlueprintSchema.parse(lenientWidget({ ...measure, aggregate })).dashboards?.[0].widgets?.[0].aggregate)
      .toBe(aggregate);
  });

  it('`count` needs no measure field on either side', () => {
    const lenient = SolutionBlueprintSchema.parse(lenientWidget({ aggregate: 'count' }));
    expect(lenient.dashboards?.[0].widgets?.[0]).toMatchObject({ aggregate: 'count' });
    expect(lenient.dashboards?.[0].widgets?.[0].measure).toBeUndefined();
    expect(SolutionBlueprintStrictSchema.parse(strictWidget('count')).dashboards?.[0].widgets?.[0].measure).toBeNull();
  });

  it('refuses an unknown aggregate on both sides, at the key', () => {
    for (const bad of ['average', 'median', 'count_distinct', 'AVG', '']) {
      expect(issuesOf(SolutionBlueprintStrictSchema.safeParse(strictWidget(bad))))
        .toEqual([{ path: ['dashboards', 0, 'widgets', 0, 'aggregate'], code: 'invalid_value' }]);
      expect(issuesOf(SolutionBlueprintSchema.safeParse(lenientWidget({ measure: 'score', aggregate: bad }))))
        .toEqual([{ path: ['dashboards', 0, 'widgets', 0, 'aggregate'], code: 'invalid_value' }]);
    }
  });

  it('absent still parses on the lenient side; the strict mirror takes null and refuses the key missing', () => {
    expect(SolutionBlueprintSchema.parse(lenientWidget({ measure: 'score' })).dashboards?.[0].widgets?.[0].aggregate)
      .toBeUndefined();
    expect(SolutionBlueprintStrictSchema.parse(strictWidget(null)).dashboards?.[0].widgets?.[0].aggregate).toBeNull();
    const missing = strictWidget(null);
    delete (missing.dashboards[0].widgets[0] as Record<string, unknown>).aggregate;
    // A missing enum key reads as a value outside the enum; the path is the fact.
    expect(issuesOf(SolutionBlueprintStrictSchema.safeParse(missing)).map((i) => i.path))
      .toEqual([['dashboards', 0, 'widgets', 0, 'aggregate']]);
  });

  it('no describe tells the author to infer the aggregation from the title', () => {
    const widgetShape = (root: any) => root.shape.dashboards.unwrap().element.shape.widgets.unwrap().element.shape;
    for (const root of [SolutionBlueprintSchema, SolutionBlueprintStrictSchema]) {
      for (const key of ['measure', 'aggregate']) {
        const text: string = widgetShape(root)[key].description;
        expect(text).not.toMatch(/infer/i);
        expect(text).not.toMatch(/chosen automatically/i);
        expect(text).not.toMatch(/title/i);
      }
    }
  });

  it('no aggregate describe promises a default when it is unset; both read the one refusal rule', () => {
    // Ruling B on cloud#3607: a reader may refuse a widget that names a
    // `measure` and leaves `aggregate` unset, so neither side may tell the
    // design model that a default stands in for it.
    const widgetShape = (root: any) => root.shape.dashboards.unwrap().element.shape.widgets.unwrap().element.shape;
    const [lenient, strict]: string[] = [SolutionBlueprintSchema, SolutionBlueprintStrictSchema]
      .map((root) => widgetShape(root).aggregate.description);
    for (const text of [lenient, strict]) {
      expect(text).not.toMatch(/reader's own default|default of its own|falls back/i);
      expect(text).toMatch(/may refuse it/);
    }
    // The strict mirror's null stays legal for a count widget, and says so.
    expect(strict).toMatch(/null on a count widget/);
  });

  it('accepts startDateField on a calendar view on both sides', () => {
    expect(SolutionBlueprintStrictSchema.parse(strictView({ startDateField: 'interview_date' })).views?.[0].startDateField)
      .toBe('interview_date');
    expect(BlueprintViewSchema.parse({
      object: 'interview', name: 'interview_calendar', type: 'calendar', startDateField: 'interview_date',
    }).startDateField).toBe('interview_date');
    expect(BlueprintViewSchema.parse({ object: 'interview', name: 'interview_calendar', type: 'calendar' }).startDateField)
      .toBeUndefined();
  });

  it('refuses a wrong-typed or non-identifier startDateField, at the key', () => {
    for (const bad of [42, true, ['interview_date'], { field: 'interview_date' }, 'Interview Date']) {
      expect(issuesOf(SolutionBlueprintStrictSchema.safeParse(strictView({ startDateField: bad }))).map((i) => i.path))
        .toEqual([['views', 0, 'startDateField']]);
      expect(issuesOf(BlueprintViewSchema.safeParse({
        object: 'interview', name: 'v', type: 'calendar', startDateField: bad,
      })).map((i) => i.path)).toEqual([['startDateField']]);
    }
    const missing = strictView({});
    delete (missing.views[0] as Record<string, unknown>).startDateField;
    expect(issuesOf(SolutionBlueprintStrictSchema.safeParse(missing)))
      .toEqual([{ path: ['views', 0, 'startDateField'], code: 'invalid_type' }]);
  });

  it('is ignored, not refused, on a non-calendar view: legal to generate stays legal to apply', () => {
    // The strict mirror cannot state a cross-key rule, so both sides accept
    // the key on every view type and the reader reads it on a calendar only.
    for (const type of ['list', 'form', 'kanban', 'gallery', 'gantt'] as const) {
      expect(SolutionBlueprintStrictSchema.safeParse(strictView({ type, startDateField: 'interview_date' })).success)
        .toBe(true);
      expect(BlueprintViewSchema.safeParse({
        object: 'interview', name: 'v', type, startDateField: 'interview_date',
      }).success).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Field `defaultValue` (ruling B on cloud#3619). Optional on the lenient side
// and required-but-nullable on the strict mirror; one scalar union on both.
// Whether a field takes a default, and which value, is the lenient field's
// refinement: the mirror cannot read `type` while it judges this key.
// ---------------------------------------------------------------------------
describe('blueprint field `defaultValue`', () => {
  /**
   * The design call this PR states, restated here so a widening of the admitted
   * set is a diff to this pin: each admitted type with a value it takes, and a
   * value of the wrong type for it.
   */
  const ADMITTED: Record<string, { ok: unknown; wrong: unknown }> = {
    boolean: { ok: false, wrong: 'false' },
    toggle: { ok: true, wrong: 1 },
    number: { ok: 0, wrong: '0' },
    currency: { ok: 99.5, wrong: '99.5' },
    percent: { ok: 50, wrong: true },
    rating: { ok: 3, wrong: '3' },
    slider: { ok: 10, wrong: '10' },
    progress: { ok: 0, wrong: false },
    text: { ok: '待处理', wrong: 0 },
    textarea: { ok: '', wrong: false },
    email: { ok: 'ops@example.com', wrong: 1 },
    url: { ok: 'https://example.com', wrong: 1 },
    phone: { ok: '+1 555 0100', wrong: 5550100 },
    markdown: { ok: '# Notes', wrong: 1 },
    html: { ok: '<p>Notes</p>', wrong: 1 },
    richtext: { ok: 'Notes', wrong: 1 },
    code: { ok: '{}', wrong: 1 },
    color: { ok: '#3b82f6', wrong: 1 },
    time: { ok: '09:00', wrong: '9am' },
    select: { ok: 'open', wrong: 'Open' },
    radio: { ok: 'done', wrong: 'closed' },
  };
  const OPTIONS = [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }];
  const withOptions = (type: string) => (type === 'select' || type === 'radio' ? { options: OPTIONS } : {});
  const lenientField = (field: Record<string, unknown>) => SolutionBlueprintSchema.safeParse({
    summary: 's',
    objects: [{ name: 'task', fields: [{ name: 'flag', ...field }] }],
  });
  const strictField = (field: Record<string, unknown>) => SolutionBlueprintStrictSchema.safeParse({
    summary: 's',
    assumptions: [],
    questions: null,
    objects: [{
      name: 'task', label: null, description: null, icon: null, color: null, sharingModel: null, nameField: null, stageField: null,
      fields: [{
        name: 'flag', label: null, required: null, reference: null, options: null, summaryOperations: null,
        expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null, ...field,
      }],
    }],
    views: null,
    dashboards: null,
    app: null,
  });
  const PATH = ['objects', 0, 'fields', 0, 'defaultValue'];
  /** The by-name refusals of a failed parse: custom issues at the key whose message names the field type. */
  const namedRefusals = (result: ReturnType<typeof lenientField>, type: string) =>
    (result.error?.issues ?? []).filter((i) => i.code === 'custom'
      && JSON.stringify(i.path) === JSON.stringify(PATH)
      && i.message.includes(`"flag" (${type})`));

  it('carries a boolean flag\'s `defaultValue: false` through the parse, and the key survives', () => {
    const parsed = lenientField({ type: 'boolean', defaultValue: false });
    expect(parsed.success).toBe(true);
    const field = parsed.data!.objects[0].fields[0];
    expect(Object.prototype.hasOwnProperty.call(field, 'defaultValue')).toBe(true);
    expect(field.defaultValue).toBe(false);
  });

  it('admits exactly the declared types: each takes its value, every other FieldType is refused by name', () => {
    expect(Object.keys(ADMITTED).every((t) => (FieldType.options as readonly string[]).includes(t))).toBe(true);
    for (const type of FieldType.options) {
      const admitted = ADMITTED[type];
      // A value each refused type's own value class would hold, so the refusal is
      // the type's, never the value's.
      const value = admitted ? admitted.ok : (type === 'date' ? '2026-01-01' : type === 'number' ? 0 : 'x');
      const result = lenientField({ type, ...withOptions(type), defaultValue: value });
      if (admitted) {
        expect({ type, success: result.success }).toEqual({ type, success: true });
        expect(result.data!.objects[0].fields[0].defaultValue).toEqual(value);
      } else {
        expect({ type, success: result.success }).toEqual({ type, success: false });
        expect({ type, named: namedRefusals(result, type).length }).toEqual({ type, named: 1 });
      }
    }
  });

  it('refuses a value of the wrong type for an admitted type, by name at the key', () => {
    for (const [type, { wrong }] of Object.entries(ADMITTED)) {
      const result = lenientField({ type, ...withOptions(type), defaultValue: wrong });
      expect({ type, success: result.success }).toEqual({ type, success: false });
      expect({ type, issues: result.error!.issues.length, named: namedRefusals(result, type).length })
        .toEqual({ type, issues: 1, named: 1 });
    }
  });

  it('refuses a select default that is not one of the field\'s OWN option values', () => {
    for (const bad of ['Open', 'closed', 'done ']) {
      expect(namedRefusals(lenientField({ type: 'select', options: OPTIONS, defaultValue: bad }), 'select')).toHaveLength(1);
    }
    // A value another field declares is not this field's option.
    const other = SolutionBlueprintSchema.safeParse({
      summary: 's',
      objects: [{
        name: 'task',
        fields: [
          { name: 'priority', type: 'select', options: [{ label: 'High', value: 'high' }] },
          { name: 'flag', type: 'select', options: OPTIONS, defaultValue: 'high' },
        ],
      }],
    });
    expect(other.error?.issues.map((i) => i.path)).toEqual([['objects', 0, 'fields', 1, 'defaultValue']]);
    // With no options declared there is nothing a default could name.
    expect(namedRefusals(lenientField({ type: 'radio', defaultValue: 'open' }), 'radio')).toHaveLength(1);
  });

  it('refuses a runtime token on an admitted type: a blueprint default is a literal', () => {
    for (const [type, token] of [['text', 'NOW()'], ['time', 'now()'], ['select', 'current_user']] as const) {
      const options = type === 'select' ? { options: [...OPTIONS, { label: 'Me', value: 'current_user' }] } : {};
      expect(namedRefusals(lenientField({ type, ...options, defaultValue: token }), type)).toHaveLength(1);
    }
  });

  it('refuses a runtime token on a type that takes no default with the token\'s reason, never the type\'s', () => {
    // The type's reason is false of a token: `current_user` names no record and
    // `NOW()` is not frozen at design time.
    for (const [type, token] of [['user', 'current_user'], ['lookup', 'current_user'], ['date', 'NOW()'], ['datetime', 'now()']] as const) {
      const result = lenientField({ type, ...(type === 'lookup' ? { reference: 'sys_user' } : {}), defaultValue: token });
      const named = namedRefusals(result, type);
      expect({ type, issues: result.error?.issues.length, named: named.length }).toEqual({ type, issues: 1, named: 1 });
      expect(named[0].message).toContain('is a runtime token');
      expect(named[0].message).toContain(`A "${type}" field takes no defaultValue in a blueprint`);
      expect(named[0].message.endsWith('Remove defaultValue from this field.')).toBe(true);
      expect(named[0].message).not.toMatch(/no record exists|fixed when the blueprint is written/);
    }
  });

  it('refuses a list default on a multi-value field by name, beside the key\'s own union refusal', () => {
    const result = lenientField({ type: 'multiselect', options: OPTIONS, defaultValue: ['open'] });
    expect(result.success).toBe(false);
    expect(namedRefusals(result, 'multiselect')).toHaveLength(1);
  });

  it('absent still parses on the lenient side; the strict mirror takes null and refuses the key missing', () => {
    const lenient = lenientField({ type: 'boolean' });
    expect(lenient.success).toBe(true);
    expect('defaultValue' in lenient.data!.objects[0].fields[0]).toBe(false);
    expect(strictField({ type: 'boolean', defaultValue: null }).success).toBe(true);
    // Strict mode needs every key in `required`: a field without the key is refused at it.
    const bare = SolutionBlueprintStrictSchema.safeParse({
      summary: 's', assumptions: [], questions: null, views: null, dashboards: null, app: null,
      objects: [{
        name: 'task', label: null, description: null, icon: null, color: null, sharingModel: null, nameField: null, stageField: null,
        fields: [{
          name: 'flag', label: null, type: 'boolean', required: null, reference: null, options: null,
          summaryOperations: null, expression: null, multiple: null, accept: null, maxSize: null,
        }],
      }],
    });
    expect(bare.error?.issues.map((i) => i.path)).toEqual([PATH]);
  });

  it('the strict mirror accepts what the lenient schema accepts for each admitted type, and null', () => {
    for (const [type, { ok }] of Object.entries(ADMITTED)) {
      const options = type === 'select' || type === 'radio' ? { options: OPTIONS.map((o) => ({ ...o, kind: null })) } : {};
      const strict = strictField({ type, ...options, defaultValue: ok });
      expect({ type, success: strict.success }).toEqual({ type, success: true });
      expect(strict.data!.objects[0].fields[0].defaultValue).toEqual(ok);
      expect({ type, success: lenientField({ type, ...withOptions(type), defaultValue: ok }).success })
        .toEqual({ type, success: true });
      expect(strictField({ type, ...options, defaultValue: null }).success).toBe(true);
    }
  });

  it('a value legal to generate is either kept by the lenient schema or refused there BY NAME, never stripped', () => {
    // VALUE parity for a key whose rule spans `type`: the mirror's union cannot
    // say which arm a type takes, so it generates values the lenient field
    // refuses. Every such refusal must name the field's type at this key.
    for (const type of FieldType.options) {
      for (const value of [true, false, 0, 7.5, '', 'x', 'open', '09:00', '2026-01-01']) {
        expect({ type, value, strict: strictField({ type, defaultValue: value }).success })
          .toEqual({ type, value, strict: true });
        const lenient = lenientField({ type, ...withOptions(type), defaultValue: value });
        if (lenient.success) {
          expect({ type, value, kept: lenient.data!.objects[0].fields[0].defaultValue })
            .toEqual({ type, value, kept: value });
        } else {
          expect({ type, value, issues: lenient.error!.issues.length, named: namedRefusals(lenient, type).length })
            .toEqual({ type, value, issues: 1, named: 1 });
        }
      }
    }
  });

  it('every default the blueprint admits is one the built field\'s own schema admits', () => {
    // The applier carries the value into the object field, where `FieldSchema`
    // judges it again: a value legal to apply must be legal to stage.
    for (const [type, { ok }] of Object.entries(ADMITTED)) {
      const built = FieldSchema.safeParse({ name: 'flag', label: 'Flag', type, ...withOptions(type), defaultValue: ok });
      expect({ type, success: built.success }).toEqual({ type, success: true });
      expect(built.data?.defaultValue).toEqual(ok);
    }
  });

  it('both describes state the admitted types and the boolean-flag rule', () => {
    const describeOf = (root: any): string =>
      root.shape.objects.element.shape.fields.element.shape.defaultValue.description;
    for (const text of [describeOf(SolutionBlueprintSchema), describeOf(SolutionBlueprintStrictSchema)]) {
      for (const type of Object.keys(ADMITTED)) expect(text).toContain(`"${type}"`);
      expect(text).toContain('never `required`');
      expect(text).toContain('defaultValue false');
      expect(text).toContain('refused by name');
    }
  });
});

// ---------------------------------------------------------------------------
// A blueprint field's `expression` has two uses (ruling B on #32443): the body
// of a `formula`, computed on read and never totallable, and — on a field of
// the value's own return type — a stored computed value the engine computes
// on every write, which `sum` / `avg` can read. The SHAPE always admitted the
// second use; the describes the design model reads told it "null for every
// other field type", so the AI builder authored a totalled amount as a formula
// and every sum over it was refused (#32614).
// ---------------------------------------------------------------------------
describe('blueprint field `expression` — the stored computed value', () => {
  const STORED = { name: 'amount', type: 'number', expression: 'record.quantity * record.unit_price' } as const;
  const expressionDescribeOf = (root: any): string =>
    root.shape.objects.element.shape.fields.element.shape.expression.description;

  it('a non-formula field with an expression parses under the lenient schema and keeps its expression', () => {
    const parsed = SolutionBlueprintSchema.parse({
      summary: 's',
      objects: [{
        name: 'order_line',
        fields: [
          { name: 'quantity', type: 'number' },
          { name: 'unit_price', type: 'currency' },
          STORED,
        ],
      }],
    });
    expect(parsed.objects[0].fields[2]).toMatchObject(STORED);
  });

  it('the same field parses under the strict mirror and keeps its expression', () => {
    const parsed = SolutionBlueprintStrictSchema.parse({
      summary: 's',
      assumptions: [],
      questions: null,
      objects: [{
        name: 'order_line', label: null, description: null, icon: null, color: null, sharingModel: null, nameField: null, stageField: null,
        fields: [{
          ...STORED, label: null, required: null, reference: null, options: null, summaryOperations: null, defaultValue: null, multiple: null, accept: null, maxSize: null,
        }],
      }],
      views: null,
      dashboards: null,
      app: null,
    });
    expect(parsed.objects[0].fields[0]).toMatchObject(STORED);
  });

  it('the built field\'s own schema admits it as a stored computed field', () => {
    // The applier carries the field into the object, where `FieldSchema` judges
    // it again: a field legal to propose must be legal to stage.
    const built = FieldSchema.safeParse({ ...STORED, label: 'Amount' });
    expect(built.success).toBe(true);
    expect(built.data?.expression).toBeDefined();
  });

  it('both describes carry the aggregate refusals\' remedy sentence verbatim and teach the stored use in lockstep', () => {
    const tails = [SolutionBlueprintSchema, SolutionBlueprintStrictSchema].map((root) => {
      const text = expressionDescribeOf(root);
      expect(text).not.toContain('null for every other field type');
      const at = text.indexOf(VIRTUAL_FIELD_AGGREGATE_REMEDY);
      expect(at).toBeGreaterThan(-1);
      // The shared tail runs from the remedy to the closing absence sentence,
      // which each side spells its own way (omit / null).
      return text.slice(at).replace(/ (Omit it|Null) on a field that is neither a formula nor a stored computed value\.$/, '');
    });
    expect(tails[1]).toEqual(tails[0]);
  });

  it('neither describe gives a stored expression that reads another record or the clock', () => {
    // A stored expression reads only the row's own fields (ruling 6816315099):
    // one reading another record is warned at authoring
    // (`stored-expression-cross-record-input`), one reading the clock or the
    // acting user keeps its write-time value and is warned at authoring too
    // (`stored-expression-volatile-input`). The only lookup read in the
    // describes is the formula's composed title, before the stored half.
    for (const root of [SolutionBlueprintSchema, SolutionBlueprintStrictSchema]) {
      const text = expressionDescribeOf(root);
      const stored = text.slice(text.indexOf(VIRTUAL_FIELD_AGGREGATE_REMEDY));
      expect(stored).not.toMatch(/record\.\w+\.\w+/);
      expect(text).not.toMatch(/\b(today|now)\(\)/);
    }
  });
});

// ---------------------------------------------------------------------------
// [#32763] The blueprint object's `icon` — `ObjectSchema.icon`'s own leaf.
// ---------------------------------------------------------------------------
describe('blueprint object `icon`', () => {
  const lenientIcon = () => (SolutionBlueprintSchema as any).shape.objects.element.shape.icon;
  const strictIcon = () => (SolutionBlueprintStrictSchema as any).shape.objects.element.shape.icon;
  const objectIcon = () => (ObjectSchema as any).shape.icon;

  it('is ObjectSchema.icon\'s own leaf, by identity, on both sides', () => {
    // Identity, not shape: a re-declared leaf would agree today and drift the
    // day the object's icon gains a rule.
    expect(lenientIcon().unwrap()).toBe(objectIcon().unwrap());
    expect(strictIcon().unwrap()).toBe(objectIcon().unwrap());
  });

  it('carries an icon through the lenient parse, into a body the object schema accepts', () => {
    const parsed = SolutionBlueprintSchema.parse({
      summary: 's',
      objects: [{ name: 'invoice', icon: 'receipt', fields: [{ name: 'title', type: 'text' }] }],
    });
    expect(parsed.objects[0].icon).toBe('receipt');
    const asObject = {
      name: parsed.objects[0].name,
      icon: parsed.objects[0].icon,
      fields: { title: { label: 'Title', type: 'text' } },
    };
    expect(ObjectSchema.safeParse(asObject).success).toBe(true);
  });

  it('stays optional on the lenient side, and is refused when it is not a string, at the key', () => {
    const absent = SolutionBlueprintSchema.parse({ summary: 's', objects: [{ name: 'invoice', fields: [] }] });
    expect(absent.objects[0].icon).toBeUndefined();
    const result = SolutionBlueprintSchema.safeParse({ summary: 's', objects: [{ name: 'invoice', icon: 7, fields: [] }] });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => ({ path: i.path, code: i.code })))
      .toEqual([{ path: ['objects', 0, 'icon'], code: 'invalid_type' }]);
  });

  it('is required-but-nullable on the strict mirror (OpenAI strict: every key in `required`)', () => {
    const object = {
      name: 'invoice', label: null, description: null, icon: 'receipt', color: null, sharingModel: null, nameField: null, stageField: null,
      fields: [{ name: 'title', label: null, type: 'text', required: null, reference: null, options: null, summaryOperations: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null }],
    };
    const bp = (o: Record<string, unknown>) => ({ summary: 's', assumptions: [], questions: null, objects: [o], views: null, dashboards: null, app: null });
    expect(SolutionBlueprintStrictSchema.parse(bp(object)).objects[0].icon).toBe('receipt');
    expect(SolutionBlueprintStrictSchema.parse(bp({ ...object, icon: null })).objects[0].icon).toBeNull();
    const { icon: _omit, ...missing } = object;
    const result = SolutionBlueprintStrictSchema.safeParse(bp(missing));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['objects.0.icon']);
  });
});

// ---------------------------------------------------------------------------
// [#35985] The blueprint object's `color` — `ObjectSchema.color`'s own leaf.
// ---------------------------------------------------------------------------
describe('blueprint object `color`', () => {
  const lenientColor = () => (SolutionBlueprintSchema as any).shape.objects.element.shape.color;
  const strictColor = () => (SolutionBlueprintStrictSchema as any).shape.objects.element.shape.color;
  const objectColor = () => (ObjectSchema as any).shape.color;

  it('is ObjectSchema.color\'s own leaf, by identity, on both sides', () => {
    expect(lenientColor().unwrap()).toBe(objectColor().unwrap());
    expect(strictColor().unwrap()).toBe(objectColor().unwrap());
  });

  it('tells the model to give every object a colour, a different one per object while the palette lasts', () => {
    for (const leaf of [lenientColor(), strictColor()]) {
      expect(leaf.description).toMatch(/SET it on every object/);
      expect(leaf.description).toMatch(/DIFFERENT colour/);
    }
  });

  it('carries a colour through the lenient parse, into a body the object schema accepts', () => {
    const parsed = SolutionBlueprintSchema.parse({
      summary: 's',
      objects: [{ name: 'invoice', icon: 'receipt', color: 'orange', fields: [{ name: 'title', type: 'text' }] }],
    });
    expect(parsed.objects[0].color).toBe('orange');
    const asObject = { name: 'invoice', color: parsed.objects[0].color, fields: { title: { label: 'Title', type: 'text' } } };
    expect(ObjectSchema.safeParse(asObject).success).toBe(true);
  });

  it('refuses a colour outside the palette, at the key', () => {
    const result = SolutionBlueprintSchema.safeParse({ summary: 's', objects: [{ name: 'invoice', color: '#ff0000', fields: [] }] });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['objects.0.color']);
  });

  it('is required-but-nullable on the strict mirror', () => {
    const object = {
      name: 'invoice', label: null, description: null, icon: 'receipt', color: 'teal', sharingModel: null, nameField: null, stageField: null,
      fields: [{ name: 'title', label: null, type: 'text', required: null, reference: null, options: null, summaryOperations: null, expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null }],
    };
    const bp = (o: Record<string, unknown>) => ({ summary: 's', assumptions: [], questions: null, objects: [o], views: null, dashboards: null, app: null });
    expect(SolutionBlueprintStrictSchema.parse(bp(object)).objects[0].color).toBe('teal');
    expect(SolutionBlueprintStrictSchema.parse(bp({ ...object, color: null })).objects[0].color).toBeNull();
    const { color: _omit, ...missing } = object;
    const result = SolutionBlueprintStrictSchema.safeParse(bp(missing));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['objects.0.color']);
  });
});

// ---------------------------------------------------------------------------
// [#32762] A blueprint view's `name`: the bare key, or `OBJECT.KEY` qualified
// with the view's own object — the spelling every stored view record carries.
// ---------------------------------------------------------------------------
describe('blueprint view `name` — bare, or qualified with its own object', () => {
  const view = (name: string, object = 'ticket') => ({
    summary: 's',
    objects: [{ name: 'ticket', fields: [{ name: 'title', type: 'text' as const }] }],
    views: [{ object, name, type: 'list' as const }],
  });
  const verdict = (input: unknown) => {
    const result = SolutionBlueprintSchema.safeParse(input);
    return result.success ? 'ok' : result.error.issues.map((i) => ({ path: i.path, code: i.code }));
  };

  it('accepts the bare snake_case key, as before', () => {
    expect(verdict(view('open_list'))).toBe('ok');
  });

  it('accepts OBJECT.KEY when the qualifier is the view\'s own object, and carries it as written', () => {
    expect(verdict(view('ticket.open_list'))).toBe('ok');
    expect(SolutionBlueprintSchema.parse(view('ticket.open_list')).views?.[0].name).toBe('ticket.open_list');
  });

  it('refuses a qualifier naming another object, at the view\'s name', () => {
    expect(verdict(view('case.open_list'))).toEqual([{ path: ['views', 0, 'name'], code: 'custom' }]);
  });

  it('refuses what is neither spelling, by the pattern, at the view\'s name', () => {
    for (const name of ['ticket.open.list', 'Ticket.open_list', 'ticket.', '.open_list', 'ticket/open_list', 'open-list']) {
      expect({ name, verdict: verdict(view(name)) })
        .toEqual({ name, verdict: [{ path: ['views', 0, 'name'], code: 'invalid_format' }] });
    }
  });

  it('keeps the strict mirror on the bare key: the model cannot generate a qualifier naming another object', () => {
    // The cross-key half of the rule has no per-leaf form, so the mirror stays
    // narrower than the applier (listed in the VALUE-parity exceptions).
    const strictName = (SolutionBlueprintStrictSchema as any).shape.views.unwrap().element.shape.name;
    expect(strictName.safeParse('open_list').success).toBe(true);
    expect(strictName.safeParse('ticket.open_list').success).toBe(false);
  });

  it('BlueprintViewSchema on its own judges the same rule', () => {
    expect(BlueprintViewSchema.safeParse({ object: 'ticket', name: 'ticket.open_list' }).success).toBe(true);
    const foreign = BlueprintViewSchema.safeParse({ object: 'ticket', name: 'case.open_list' });
    expect(foreign.error?.issues.map((i) => ({ path: i.path, code: i.code })))
      .toEqual([{ path: ['name'], code: 'custom' }]);
  });
});

// ---------------------------------------------------------------------------
// The field contract's `multiple`, `accept` and `maxSize`, on the blueprint
// field and its strict mirror (the `defaultValue` precedent, ruling B on
// cloud#3619). An AI build of "an expense claim with its e-invoices" names one
// file field holding several invoices; without these keys the blueprint could
// not say "several", which file types, or how large.
// ---------------------------------------------------------------------------
describe('blueprint field `multiple`, `accept` and `maxSize`', () => {
  const KEYS = ['multiple', 'accept', 'maxSize'] as const;
  const OPTIONS = [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }];
  const lenientField = (field: Record<string, unknown>) => SolutionBlueprintSchema.safeParse({
    summary: 's',
    objects: [{ name: 'claim', fields: [{ name: 'invoices', ...field }] }],
  });
  const strictField = (field: Record<string, unknown>) => SolutionBlueprintStrictSchema.safeParse({
    summary: 's', assumptions: [], questions: null, views: null, dashboards: null, app: null,
    objects: [{
      name: 'claim', label: null, description: null, icon: null, color: null, sharingModel: null, nameField: null, stageField: null,
      fields: [{
        name: 'invoices', label: null, required: null, reference: null, options: null, summaryOperations: null,
        expression: null, defaultValue: null, multiple: null, accept: null, maxSize: null, ...field,
      }],
    }],
  });
  /** What the field needs besides `type` for the BUILT field's schema to judge only the key under test. */
  const builtExtras = (type: string): Record<string, unknown> => {
    if (type === 'select' || type === 'radio') return { options: OPTIONS };
    if (type === 'lookup' || type === 'master_detail') return { reference: 'contact' };
    return {};
  };
  const lenientShape = () => (SolutionBlueprintSchema as any).shape.objects.element.shape.fields.element.shape;
  const strictShape = () => (SolutionBlueprintStrictSchema as any).shape.objects.element.shape.fields.element.shape;
  const MULTIPLE_PATH = ['objects', 0, 'fields', 0, 'multiple'];
  const issuesAt = (result: { error?: { issues: Array<{ path: PropertyKey[]; code: string; message: string }> } }, path: PropertyKey[]) =>
    (result.error?.issues ?? []).filter((i) => JSON.stringify(i.path) === JSON.stringify(path));

  it('both sides carry the three keys (key parity)', () => {
    for (const key of KEYS) {
      expect({ key, lenient: key in lenientShape(), strict: key in strictShape() })
        .toEqual({ key, lenient: true, strict: true });
    }
  });

  it('each key takes exactly the values the built field\'s own key takes (VALUE parity with FieldSchema)', () => {
    const fieldShape = (FieldSchema as any).shape;
    const BATTERY: Record<(typeof KEYS)[number], unknown[]> = {
      multiple: [true, false, 'true', 1, 0, [], {}],
      accept: [[], ['application/pdf', 'image/*', '.ofd'], [''], 'image/*', [1], [null], {}],
      maxSize: [1, 10485760, 0, -1, 1.5, '1024', Number.NaN, Number.POSITIVE_INFINITY, true],
    };
    for (const key of KEYS) {
      for (const value of BATTERY[key]) {
        const built = fieldShape[key].safeParse(value).success;
        expect({ key, value, lenient: lenientShape()[key].safeParse(value).success, strict: strictShape()[key].safeParse(value).success })
          .toEqual({ key, value, lenient: built, strict: built });
      }
      // Absence: optional on the lenient side, null on the strict mirror.
      expect({ key, absent: lenientShape()[key].safeParse(undefined).success }).toEqual({ key, absent: true });
      expect({ key, nulled: strictShape()[key].safeParse(null).success, absent: strictShape()[key].safeParse(undefined).success })
        .toEqual({ key, nulled: true, absent: false });
    }
  });

  it('CONTROL: a field that declares none of them parses as before, and gains no key', () => {
    const parsed = lenientField({ type: 'file' });
    expect(parsed.success).toBe(true);
    for (const key of KEYS) expect({ key, present: key in parsed.data!.objects[0].fields[0] }).toEqual({ key, present: false });
    const strict = strictField({ type: 'file' });
    expect(strict.success).toBe(true);
    for (const key of KEYS) expect(strict.data!.objects[0].fields[0][key]).toBeNull();
  });

  it('carries a multi-file field with its accept and maxSize through both sides, into a field the built schema accepts', () => {
    const invoices = { type: 'file', multiple: true, accept: ['application/pdf', 'image/*', '.ofd'], maxSize: 10485760 };
    const lenient = lenientField(invoices);
    expect(lenient.success).toBe(true);
    expect(lenient.data!.objects[0].fields[0]).toMatchObject(invoices);
    const strict = strictField(invoices);
    expect(strict.success).toBe(true);
    expect(strict.data!.objects[0].fields[0]).toMatchObject(invoices);
    const built = FieldSchema.safeParse({ name: 'invoices', label: 'Invoices', ...invoices });
    expect(built.success).toBe(true);
    expect(built.data).toMatchObject(invoices);
  });

  it('accepts `accept` and `maxSize` on file, lookup and select alike, as the built field does (read only on media)', () => {
    for (const type of ['file', 'lookup', 'select']) {
      const field = { type, ...builtExtras(type), accept: ['.pdf'], maxSize: 1024 };
      const lenient = lenientField(field);
      expect({ type, lenient: lenient.success }).toEqual({ type, lenient: true });
      expect(lenient.data!.objects[0].fields[0]).toMatchObject({ accept: ['.pdf'], maxSize: 1024 });
      const strictOptions = type === 'select' ? { options: OPTIONS.map((o) => ({ ...o, kind: null })) } : {};
      expect({ type, strict: strictField({ ...field, ...strictOptions }).success }).toEqual({ type, strict: true });
      expect({ type, built: FieldSchema.safeParse({ name: 'invoices', label: 'Invoices', ...field }).success })
        .toEqual({ type, built: true });
    }
  });

  it('refuses `multiple: true` on a "text" field by name at the key, naming the declarable types', () => {
    const result = lenientField({ type: 'text', multiple: true });
    expect(result.success).toBe(false);
    const named = issuesAt(result, MULTIPLE_PATH);
    expect(result.error!.issues).toHaveLength(1);
    expect(named.map((i) => i.code)).toEqual(['custom']);
    expect(named[0].message).toContain('"invoices" (text)');
    for (const type of multiDeclarableFieldTypes()) {
      if (type !== 'radio') expect(named[0].message).toContain(`"${type}"`);
    }
  });

  it('refuses `multiple: true` on a "radio" field by name at the key, as the built field does', () => {
    const result = lenientField({ type: 'radio', options: OPTIONS, multiple: true });
    expect(result.success).toBe(false);
    expect(result.error!.issues).toHaveLength(1);
    const named = issuesAt(result, MULTIPLE_PATH);
    expect(named.map((i) => i.code)).toEqual(['custom']);
    expect(named[0].message).toContain('"invoices" (radio)');
    expect(named[0].message).toContain('"checkboxes"');
    const built = FieldSchema.safeParse({ name: 'invoices', label: 'Invoices', type: 'radio', options: OPTIONS, multiple: true });
    expect(built.error?.issues.map((i) => i.path)).toEqual([['multiple']]);
  });

  it('refuses `multiple: true` on exactly the types the built field refuses it on (FieldSchema\'s own set)', () => {
    for (const type of FieldType.options) {
      const blueprint = issuesAt(lenientField({ type, ...builtExtras(type), multiple: true }), MULTIPLE_PATH).length;
      const built = FieldSchema.safeParse({ name: 'invoices', label: 'Invoices', type, ...builtExtras(type), multiple: true });
      const builtRefused = (built.error?.issues ?? []).filter((i) => JSON.stringify(i.path) === '["multiple"]').length;
      expect({ type, blueprint, built: builtRefused }).toEqual({ type, blueprint: builtRefused, built: builtRefused });
      expect({ type, refused: blueprint === 1 })
        .toEqual({ type, refused: type === 'radio' || !multiDeclarableFieldTypes().has(type) });
      // `false` is never refused, on any type.
      expect({ type, falseRefused: issuesAt(lenientField({ type, ...builtExtras(type), multiple: false }), MULTIPLE_PATH).length })
        .toEqual({ type, falseRefused: 0 });
    }
  });

  it('refuses a defaultValue on a multi-value "select", as the built field does, and keeps it on a single-value one', () => {
    const multi = lenientField({ type: 'select', options: OPTIONS, multiple: true, defaultValue: 'open' });
    expect(multi.success).toBe(false);
    expect(multi.error!.issues).toHaveLength(1);
    const named = issuesAt(multi, ['objects', 0, 'fields', 0, 'defaultValue']);
    expect(named).toHaveLength(1);
    expect(named[0].message).toContain('"invoices" (select)');
    expect(named[0].message).toContain('`multiple: true`');
    // The built field judges the default against the list contract and refuses the scalar.
    const built = FieldSchema.safeParse({ name: 'invoices', label: 'Invoices', type: 'select', options: OPTIONS, multiple: true, defaultValue: 'open' });
    expect(built.success).toBe(false);
    expect(lenientField({ type: 'select', options: OPTIONS, multiple: true }).success).toBe(true);
    expect(lenientField({ type: 'select', options: OPTIONS, multiple: false, defaultValue: 'open' }).success).toBe(true);
  });

  it('refuses an option `kind` on a multi-value "select", one issue per option at its `kind`, as the built field does', () => {
    const KINDED = [{ label: 'Open', value: 'open', kind: 'open' }, { label: 'Plain', value: 'plain' }, { label: 'Won', value: 'won', kind: 'won' }];
    const result = lenientField({ type: 'select', options: KINDED, multiple: true });
    expect(result.success).toBe(false);
    const refused = result.error!.issues.map((i) => ({ path: i.path, code: i.code }));
    expect(refused).toEqual([
      { path: ['objects', 0, 'fields', 0, 'options', 0, 'kind'], code: 'custom' },
      { path: ['objects', 0, 'fields', 0, 'options', 2, 'kind'], code: 'custom' },
    ]);
    expect(result.error!.issues[0].message).toContain('"invoices" (select)');
    expect(result.error!.issues[0].message).toContain('with `multiple: true`');
    // The built field refuses the same options at the same paths.
    const built = FieldSchema.safeParse({ name: 'invoices', label: 'Invoices', type: 'select', options: KINDED, multiple: true });
    expect((built.error?.issues ?? []).map((i) => i.path)).toEqual([['options', 0, 'kind'], ['options', 2, 'kind']]);
    // CONTROL: the same kinds on a single-value select parse on both, and so does a multi-value select without kinds.
    expect(lenientField({ type: 'select', options: KINDED }).success).toBe(true);
    expect(lenientField({ type: 'select', options: KINDED, multiple: false }).success).toBe(true);
    expect(FieldSchema.safeParse({ name: 'invoices', label: 'Invoices', type: 'select', options: KINDED }).success).toBe(true);
    expect(lenientField({ type: 'select', options: OPTIONS, multiple: true }).success).toBe(true);
    // The strict mirror's null kind is absence: no refusal.
    const nulled = strictField({ type: 'select', multiple: true, options: OPTIONS.map((o) => ({ ...o, kind: null })) });
    expect(nulled.success).toBe(true);
  });

  it('refuses an object whose stageField names a multi-value "select", at `stageField`', () => {
    const object = (multiple: boolean) => SolutionBlueprintSchema.safeParse({
      summary: 's',
      objects: [{
        name: 'claim',
        stageField: 'status',
        fields: [{ name: 'status', type: 'select', multiple, options: [{ label: 'Open', value: 'open' }, { label: 'Paid', value: 'paid' }] }],
      }],
    });
    const refused = object(true);
    expect(refused.success).toBe(false);
    expect(refused.error!.issues.map((i) => i.path)).toEqual([['objects', 0, 'stageField']]);
    // CONTROL: the single-value select is a stage field (its options still owe a kind, refused at the options).
    expect(object(false).error!.issues.map((i) => i.path).some((p) => p.at(-1) === 'stageField')).toBe(false);
  });

  it('the describes name where each key applies, pinned against the built field\'s own sets, and promise no build', () => {
    for (const shape of [lenientShape(), strictShape()]) {
      const multiple: string = shape.multiple.description;
      for (const type of multiDeclarableFieldTypes()) expect({ type, named: multiple.includes(`"${type}"`) }).toEqual({ type, named: true });
      for (const key of ['accept', 'maxSize'] as const) {
        const text: string = shape[key].description;
        for (const type of FILE_REFERENCE_TYPES) expect({ key, type, named: text.includes(`"${type}"`) }).toEqual({ key, type, named: true });
        expect(text).toContain('Read only on the media family');
      }
      for (const key of KEYS) {
        expect(shape[key].description).toContain('Carried into the built field by the applier');
        expect(shape[key].description).not.toMatch(/is built with/);
      }
    }
  });
});
