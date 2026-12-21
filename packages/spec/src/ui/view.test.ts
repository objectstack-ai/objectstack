import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  ViewSchema,
  ListViewSchema,
  ObjectListViewSchema,
  FormViewSchema,
  FormSectionSchema,
  KanbanConfigSchema,
  CalendarConfigSchema,
  GanttConfigSchema,
  TimesheetConfigSchema,
  ListColumnSchema,
  FormFieldSchema,
  SelectionConfigSchema,
  PaginationConfigSchema,
  ViewDataSchema,
  HttpRequestSchema,
  HttpMethodSubsetSchema,
  ColumnSummarySchema,
  RowHeightSchema,
  GroupingConfigSchema,
  GroupingFieldSchema,
  GalleryConfigSchema,
  ListMapConfigSchema,
  TimelineConfigSchema,
  ViewSharingSchema,
  RowColorConfigSchema,
  VisualizationTypeSchema,
  UserActionsConfigSchema,
  AppearanceConfigSchema,
  ViewTabSchema,
  UserFiltersSchema,
  ViewFilterRuleSchema,
  AddRecordConfigSchema,
  type View,
  type ListView,
  type FormView,
  type ListColumn,
  type FormField,
  type ViewData,
  type HttpRequest,
  defineView,
  defineMetadataForm,
  ViewMetadataSchema,
  VIEW_METADATA_MEMBERS,
  TreeConfigSchema,
  FormSchema,
} from './view.zod';
import { RETIRED_VIEW_FORM_DOORS, expectRetiredViewFormDoorRefuses } from './retired-view-form-doors.testkit';

import {
  exportNamesOf,
  maybeOriginOf,
  originFileOf,
  originOf,
} from '../../scripts/lib/export-origins-testkit';

// The three published entries the dual-source pins below compare. Loaded
// here, at module top, and not by an `await import()` inside a case: a clocked
// window measures behaviour, never loading, and these three loads were most
// of this file's test time.
import * as sharedEntry from '../shared/index';
import * as uiEntry from '../ui/index';
import * as apiEntry from '../api/index';

// [#16577] The door that carries the `type: '<layout>'` axis these view
// schemas deliberately leave open — imported so the two-door split is asserted
// from the side that can see both.
import { checkViewCompleteness } from '../kernel/functional-completeness';
// [#19088] The object-field `scale` site #18972 bounded — read only, to pin
// that this row's refusal text and that one's are the same platform fact.
import { FieldSchema } from '../data/field.zod';
import { RETIRED_KEY_UPGRADE_GUIDE_SENTENCE } from '../shared/protocol-upgrade-guide';
describe('HttpMethodSubsetSchema', () => {
  it('should accept valid HTTP methods', () => {
    const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
    
    methods.forEach(method => {
      expect(() => HttpMethodSubsetSchema.parse(method)).not.toThrow();
    });
  });

  it('should reject invalid HTTP methods', () => {
    expect(() => HttpMethodSubsetSchema.parse('INVALID')).toThrow();
  });
});

describe('HttpRequestSchema', () => {
  it('should accept minimal HTTP request config', () => {
    const request: HttpRequest = {
      url: '/api/data',
    };

    const result = HttpRequestSchema.parse(request);
    expect(result.method).toBe('GET');
  });

  it('should accept full HTTP request config', () => {
    const request: HttpRequest = {
      url: '/api/data',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      params: { filter: 'active' },
      body: { name: 'test' },
    };

    expect(() => HttpRequestSchema.parse(request)).not.toThrow();
  });
});

describe('ViewDataSchema', () => {
  it('should accept object provider with object name', () => {
    const data: ViewData = {
      provider: 'object',
      object: 'account',
    };

    expect(() => ViewDataSchema.parse(data)).not.toThrow();
  });

  it('should require object name for object provider', () => {
    const data = {
      provider: 'object',
    };

    expect(() => ViewDataSchema.parse(data)).toThrow();
  });

  // The two accept pins for the `api` provider that lived here were REPLACED
  // by its retirement pins (ADR-0049 enforce-or-remove, maintainer ruling
  // 2026-10-12 letter C): `view-data-api-provider-retirement.test.ts` holds
  // the refusal, its prescription, the surviving arms and the tree-scoped
  // absence scan. One refusal stays here as the control that the arm is gone
  // from THIS schema and not merely from that file's fixtures.
  it("REFUSES the retired `api` provider at `provider`, with the prescription", () => {
    const result = ViewDataSchema.safeParse({ provider: 'api', read: { url: '/api/accounts' } });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'provider');
    expect(issue, JSON.stringify(result.error!.issues)).toBeDefined();
    expect(issue!.message).toMatch(/`view\.data\.provider: 'api'` was removed/);
    expect(issue!.message).toContain('was removed in @objectstack/spec 18 (');
  });

  it('should accept value provider with static items', () => {
    const data: ViewData = {
      provider: 'value',
      items: [
        { id: 1, name: 'Item 1' },
        { id: 2, name: 'Item 2' },
      ],
    };

    expect(() => ViewDataSchema.parse(data)).not.toThrow();
  });

  it('should require items for value provider', () => {
    const data = {
      provider: 'value',
    };

    expect(() => ViewDataSchema.parse(data)).toThrow();
  });
});

describe('KanbanConfigSchema', () => {
  it('should accept minimal kanban config', () => {
    const config = {
      groupByField: 'status',
      columns: ['name', 'owner'],
    };

    expect(() => KanbanConfigSchema.parse(config)).not.toThrow();
  });

  it('should accept kanban config with summarize field', () => {
    const config = {
      groupByField: 'stage',
      summarizeField: 'amount',
      columns: ['name', 'amount', 'close_date'],
    };

    expect(() => KanbanConfigSchema.parse(config)).not.toThrow();
  });

  // [#16894] Director seat, decision batch #87 (objectstack-ai/objectui#8367,
  // maintainer 「批 #87 同意」): `titleField` joins this schema as optional
  // `z.string()`. The legs below are the card's executable acceptance
  // criterion — BOTH controls fire on the same call shape, so the PROBE's flip
  // is evidence about the NAME and not about a parser that stopped refusing.
  it('ACCEPTS `titleField` as a member, with both controls firing on the same shape', () => {
    const canonical = {
      groupByField: 'status',
      columns: ['name', 'owner'],
    };

    // CONTROL-1 — the parser CAN refuse, on the named surface.
    const control1 = KanbanConfigSchema.safeParse({ ...canonical, zzUnlikelyBogusKey__: true });
    expect(control1.success).toBe(false);
    const issues = JSON.stringify(control1.error?.issues);
    expect(issues).toContain('unrecognized_keys');
    expect(issues).toContain('zzUnlikelyBogusKey__');
    expect(issues).toContain('this kanban configuration');

    // CONTROL-2 — a refusal is about the name: the canonical block is accepted.
    expect(KanbanConfigSchema.safeParse(canonical).success).toBe(true);

    // PROBE — before this card: `ok=false unrecognized_keys=["titleField"]`.
    const probe = KanbanConfigSchema.safeParse({ ...canonical, titleField: 'subject' });
    expect(probe.success).toBe(true);
    // Accepted as a MEMBER, not merely tolerated: the value survives the parse.
    expect(KanbanConfigSchema.parse({ ...canonical, titleField: 'subject' }))
      .toMatchObject({ titleField: 'subject' });
  });

  // ⛔ NOT required. `TimelineConfigSchema` and `GanttConfigSchema` spell
  // `titleField` required and are the two siblings this declaration does not
  // copy: absence resolves through the ADR-0079 record display-name chain, so
  // requiring it would demand more than the renderer reads (#13748).
  it('leaves `titleField` OPTIONAL — a board that omits it is a complete config', () => {
    const parsed = KanbanConfigSchema.parse({ groupByField: 'status', columns: ['name'] });
    expect('titleField' in parsed).toBe(false);
  });
});

describe('CalendarConfigSchema', () => {
  // [#13817] The minimal block is `startDateField` ALONE — `titleField` is
  // optional because the renderer resolves a missing title through the
  // ADR-0079 display-name chain (measured: objectui ObjectCalendar.tsx uses an
  // explicit titleField only "when present"). The date has no such fallback,
  // so it is the one required key.
  it('should accept minimal calendar config — `startDateField` alone', () => {
    const config = {
      startDateField: 'start_date',
    };

    expect(() => CalendarConfigSchema.parse(config)).not.toThrow();
  });

  it('REFUSES a calendar config with no `startDateField`', () => {
    const r = CalendarConfigSchema.safeParse({ titleField: 'subject' });
    expect(r.success).toBe(false);
    expect(
      r.success === false
        && r.error.issues.some((i) => i.path.join('.') === 'startDateField'),
    ).toBe(true);
  });

  it('should accept full calendar config', () => {
    const config = {
      startDateField: 'start_date',
      endDateField: 'end_date',
      titleField: 'subject',
      colorField: 'priority',
    };

    expect(() => CalendarConfigSchema.parse(config)).not.toThrow();
  });
});

describe('GanttConfigSchema', () => {
  it('should accept minimal gantt config', () => {
    const config = {
      startDateField: 'start_date',
      endDateField: 'end_date',
      titleField: 'name',
    };

    expect(() => GanttConfigSchema.parse(config)).not.toThrow();
  });

  it('should accept full gantt config', () => {
    const config = {
      startDateField: 'start_date',
      endDateField: 'end_date',
      titleField: 'project_name',
      progressField: 'completion_percent',
      dependenciesField: 'depends_on',
    };

    expect(() => GanttConfigSchema.parse(config)).not.toThrow();
  });

  it('should accept extended renderer fields (hierarchy, baseline, grouping, resource, tooltip, quick filters)', () => {
    const config = {
      startDateField: 'start_date',
      endDateField: 'end_date',
      titleField: 'name',
      colorField: 'status',
      parentField: 'parent_id',
      typeField: 'row_type',
      baselineStartField: 'planned_start',
      baselineEndField: 'planned_end',
      groupByField: 'workshop',
      resourceView: true,
      assigneeField: 'owner',
      effortField: 'effort',
      capacity: 8,
      tooltipFields: ['owner', { field: 'effort', label: '工时' }],
      quickFilters: [
        { field: 'status' },
        { field: 'category', label: '类别', options: ['A', { value: 1, label: 'B' }] },
      ],
      autoZoomToFilter: false,
    };

    expect(() => GanttConfigSchema.parse(config)).not.toThrow();
    expect(GanttConfigSchema.parse(config)).toMatchObject({ parentField: 'parent_id', typeField: 'row_type' });
  });

  it('declares the members plugin-gantt used to read through `.passthrough()` — and refuses an undeclared one', () => {
    const config = {
      startDateField: 'start_date',
      endDateField: 'end_date',
      titleField: 'name',
      // Formerly renderer-ahead knobs, now declared (objectui `GanttConfigExtensionFields`).
      lockField: 'is_locked',
      defaultCollapsedDepth: 2,
    };

    expect(() => GanttConfigSchema.parse(config)).not.toThrow();
    expect(GanttConfigSchema.parse(config)).toMatchObject({ lockField: 'is_locked', defaultCollapsedDepth: 2 });
    // The window is closed: a key no renderer reads is refused BY NAME, on the
    // named surface — the same error calendar / timeline / map already give.
    const r = GanttConfigSchema.safeParse({ ...config, someRendererAheadKnob: true });
    expect(r.success).toBe(false);
    const issues = JSON.stringify(r.error?.issues);
    expect(issues).toContain('unrecognized_keys');
    expect(issues).toContain('someRendererAheadKnob');
    expect(issues).toContain('this gantt configuration');
  });

  // #9463 — `viewMode`, the spec half of objectui#5074's ruled both-branches
  // wiring. The member list is MEASURED from the renderer (objectui
  // plugin-gantt GanttView.tsx: `GanttViewMode` / the `VIEW_MODES` runtime
  // guard), not invented; if a granularity joins or leaves the renderer, this
  // pin and the schema move together.
  describe('viewMode — the granularities the gantt renderer honours, measured', () => {
    const base = {
      startDateField: 'start_date',
      endDateField: 'end_date',
      titleField: 'name',
    };

    it.each(['day', 'week', 'month', 'quarter', 'year'] as const)(
      "accepts the measured granularity '%s'",
      (viewMode) => {
        const r = GanttConfigSchema.safeParse({ ...base, viewMode });
        expect(r.success, `expected acceptance of viewMode '${viewMode}'`).toBe(true);
        expect(r.data).toMatchObject({ viewMode });
      },
    );

    it('leaves an omitted viewMode ABSENT — no materialized default', () => {
      // The renderer's absence behaviour is not a constant: an omitted
      // viewMode lets a persisted layout seed the granularity before falling
      // back to 'day' (objectui GanttView.tsx). A spec-side `.default('day')`
      // would materialize an explicit author choice and defeat that seeding.
      const parsed = GanttConfigSchema.parse(base);
      expect('viewMode' in parsed).toBe(false);
    });

    it('refuses an out-of-vocabulary granularity, naming the members', () => {
      // 'hour' is a real granularity on the TIMELINE block's `scale` but not
      // in the gantt renderer's VIEW_MODES — exactly the near-miss an author
      // would try. Declared-key values are judged by their own schema (and
      // since #15469 the parent refuses undeclared keys as well).
      const r = GanttConfigSchema.safeParse({ ...base, viewMode: 'hour' });
      expect(r.success).toBe(false);
      const issues = JSON.stringify(r.error?.issues);
      expect(issues).toContain('viewMode');
      expect(issues).toContain('invalid_value');
      // The prescription carries the full measured vocabulary.
      for (const member of ['day', 'week', 'month', 'quarter', 'year']) {
        expect(issues).toContain(member);
      }
    });
  });
});

describe('ListViewSchema', () => {
  it('should accept minimal grid view', () => {
    const listView: ListView = {
      columns: ['name', 'email', 'phone'],
    };

    const result = ListViewSchema.parse(listView);
    expect(result.type).toBe('grid');
  });

  it('should accept all list view types', () => {
    const types = ['grid', 'kanban', 'calendar', 'gantt', 'map'] as const;
    
    types.forEach(type => {
      const view: ListView = {
        type,
        columns: ['name'],
      };
      expect(() => ListViewSchema.parse(view)).not.toThrow();
    });
  });

  it('should accept list view with filter and sort', () => {
    const listView: ListView = {
      type: 'grid',
      columns: ['name', 'status', 'created_at'],
      filter: [
        { field: 'status', operator: 'equals', value: 'active' },
      ],
      sort: [
        { field: 'created_at', order: 'desc' },
        { field: 'name', order: 'asc' },
      ],
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  /**
   * [#17053] The bare string `sort` clause is RETIRED — objectui#8221's
   * decision batch #77 (2026-09-07, option B: one spelling, the array), whose
   * consumer half is objectui PR #8758 (`convertSortToQueryParams` refuses a
   * runtime string). Until this landed, `ListViewSchema` was the PRODUCER of
   * the documents that consumer refuses.
   *
   * This replaces the accept pin that used to live here. Both directions are
   * pinned, because a refusal pin alone cannot tell "the string is refused"
   * from "the whole key is broken":
   *
   *   - NEGATIVE — the string is refused AT `sort`, with the prescription that
   *     names the surviving array form (not a bare `invalid_type` report);
   *   - POSITIVE — the array form parses unchanged, value-for-value.
   *
   * The `unrecognized_keys` control on the same call is what makes the
   * negative a verdict rather than a schema reporting nothing.
   */
  describe('the legacy string `sort` clause is retired — one spelling, the array', () => {
    const withSort = (sort: unknown) => ({ columns: ['name'], sort });

    it('REFUSES the bare string clause at `sort`, prescribing the array form', () => {
      const result = ListViewSchema.safeParse(withSort('created_at desc'));
      expect(result.success).toBe(false);
      const issue = result.error!.issues.find((i) => i.path.join('.') === 'sort');
      expect(issue, JSON.stringify(result.error!.issues)).toBeDefined();
      expect(issue!.code).toBe('invalid_type');
      // The prescription, not a bare "expected array": it names what was
      // removed, and the spelling that replaces it.
      expect(issue!.message).toMatch(/bare string `sort` clause was removed.*`sort: \[\{ field: 'created_at', order: 'desc' \}\]`/s);
    });

    it("REFUSES the '-field' spelling at `sort` too — same clause, same door", () => {
      const result = ListViewSchema.safeParse(withSort('-created_at'));
      expect(result.success).toBe(false);
      expect(result.error!.issues.some((i) => i.path.join('.') === 'sort')).toBe(true);
    });

    it('still ACCEPTS the array form, value-for-value', () => {
      const sort = [
        { field: 'created_at', order: 'desc' as const },
        { field: 'name', order: 'asc' as const },
      ];
      const result = ListViewSchema.safeParse(withSort(sort));
      expect(result.success, JSON.stringify(result.success ? {} : result.error.issues)).toBe(true);
      expect(result.data!.sort).toEqual(sort);
    });

    it('keeps zod\'s default report for every OTHER invalid value', () => {
      // The prescription is keyed on `issue.input` being a string, so a number
      // is NOT told a clause it never wrote "was removed"…
      const num = ListViewSchema.safeParse(withSort(42));
      expect(num.success).toBe(false);
      expect(num.error!.issues.find((i) => i.path.join('.') === 'sort')!.message)
        .not.toMatch(/was removed/);
      // …and neither is a string reaching a DESCENDANT of the array.
      const bad = ListViewSchema.safeParse(withSort([{ field: 'a', order: 'descending' }]));
      expect(bad.success).toBe(false);
      expect(bad.error!.issues.some((i) => i.message.includes('was removed'))).toBe(false);
    });

    it('CONTROL: an undeclared key is still refused BY NAME on the same call', () => {
      const result = ListViewSchema.safeParse({ ...withSort('created_at desc'), bogusProp: 1 });
      expect(result.success).toBe(false);
      expect(result.error!.issues.some(
        (i) => i.code === 'unrecognized_keys' && JSON.stringify(i).includes('bogusProp'),
      )).toBe(true);
    });

    it('the derived `ObjectListViewSchema` inherits the refusal', () => {
      // `object.list` / `object.listViews.*` is the slot that actually feeds
      // objectui's `deriveRelatedLists`, i.e. the producer end of the seam.
      expect(ObjectListViewSchema.safeParse(withSort('created_at desc')).success).toBe(false);
      expect(ObjectListViewSchema.safeParse(
        withSort([{ field: 'created_at', order: 'desc' }]),
      ).success).toBe(true);
    });
  });

  it('should accept list view with searchable fields', () => {
    const listView: ListView = {
      type: 'grid',
      columns: ['name', 'email', 'phone'],
      searchableFields: ['name', 'email', 'phone'],
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept list view with quick-filter fields (userFilters)', () => {
    // [#24640] Re-trued from the retired `filterableFields` key to the surviving
    // `userFilters.fields` (the curated end-user filter bar); the refusal of the
    // retired key is pinned in `view-list-filterable-fields-retirement.test.ts`.
    const listView: ListView = {
      type: 'grid',
      columns: ['name', 'status'],
      userFilters: { element: 'dropdown', fields: [{ field: 'status' }, { field: 'category' }, { field: 'owner' }] },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept kanban view with config', () => {
    const kanbanView: ListView = {
      type: 'kanban',
      columns: ['name', 'owner', 'amount'],
      kanban: {
        groupByField: 'stage',
        summarizeField: 'amount',
        columns: ['name', 'owner', 'close_date'],
      },
    };

    expect(() => ListViewSchema.parse(kanbanView)).not.toThrow();
  });

  it('should accept calendar view with config', () => {
    const calendarView: ListView = {
      type: 'calendar',
      columns: ['subject', 'start_date', 'end_date'],
      calendar: {
        startDateField: 'start_date',
        endDateField: 'end_date',
        titleField: 'subject',
        colorField: 'priority',
      },
    };

    expect(() => ListViewSchema.parse(calendarView)).not.toThrow();
  });

  it('should accept gantt view with config', () => {
    const ganttView: ListView = {
      type: 'gantt',
      columns: ['name', 'start_date', 'end_date', 'progress'],
      gantt: {
        startDateField: 'start_date',
        endDateField: 'end_date',
        titleField: 'name',
        progressField: 'progress',
        dependenciesField: 'depends_on',
      },
    };

    expect(() => ListViewSchema.parse(ganttView)).not.toThrow();
  });

  it('should accept named list view', () => {
    const namedView: ListView = {
      name: 'active_accounts',
      label: 'Active Accounts',
      type: 'grid',
      columns: ['account_name', 'industry', 'annual_revenue'],
      filter: [{ field: 'status', operator: 'equals', value: 'active' }],
    };

    expect(() => ListViewSchema.parse(namedView)).not.toThrow();
  });

  it('should accept list view with object provider', () => {
    const listView: ListView = {
      type: 'grid',
      columns: ['name', 'email'],
      data: {
        provider: 'object',
        object: 'contact',
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  // `should accept list view with api provider` lived here until the view-level
  // `api` data source was retired; `view-data-api-provider-retirement.test.ts`
  // pins the refusal through `ListViewSchema.data` at its nested path.

  it('should accept list view with value provider', () => {
    const listView: ListView = {
      type: 'grid',
      columns: ['name', 'status'],
      data: {
        provider: 'value',
        items: [
          { name: 'Task 1', status: 'Open' },
          { name: 'Task 2', status: 'Closed' },
        ],
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept kanban view with a non-object (static value) data source', () => {
    // Was an `api` source until that arm was retired; the pin's point — a
    // kanban config beside a data source that is not the bound object — is
    // kept on the surviving `value` arm.
    const kanbanView: ListView = {
      type: 'kanban',
      columns: ['name', 'owner', 'amount'],
      data: {
        provider: 'value',
        items: [{ name: 'Acme renewal', owner: 'ann', amount: 1200, stage: 'proposal' }],
      },
      kanban: {
        groupByField: 'stage',
        summarizeField: 'amount',
        columns: ['name', 'owner', 'close_date'],
      },
    };

    expect(() => ListViewSchema.parse(kanbanView)).not.toThrow();
  });
});

describe('FormSectionSchema', () => {
  it('should accept minimal form section', () => {
    const section = {
      fields: ['name', 'email'],
    };

    const result = FormSectionSchema.parse(section);
    expect(result.collapsible).toBe(false);
    expect(result.collapsed).toBe(false);
    // An undeclared density is the renderer's (by available width): the parse
    // adds no `columns`, so "said nothing" stays distinguishable from `1`.
    expect('columns' in result).toBe(false);
  });

  it('keeps a declared `columns` as the author\'s ceiling — string spellings parse to the number, out-of-range is refused', () => {
    expect(FormSectionSchema.parse({ fields: ['name'], columns: 1 }).columns).toBe(1);
    expect(FormSectionSchema.parse({ fields: ['name'], columns: '2' }).columns).toBe(2);
    expect(FormSectionSchema.parse({ fields: ['name'], columns: 4 }).columns).toBe(4);
    expect(FormSectionSchema.safeParse({ fields: ['name'], columns: 5 }).success).toBe(false);
    expect(FormSectionSchema.safeParse({ fields: ['name'], columns: '0' }).success).toBe(false);
  });

  it('should accept form section with all properties', () => {
    const section = {
      label: 'Contact Information',
      collapsible: true,
      collapsed: false,
      columns: '3' as const,
      fields: ['first_name', 'last_name', 'email', 'phone'],
    };

    const result = FormSectionSchema.parse(section);
    expect(result.columns).toBe(3);
  });

  it('should transform column strings to numbers', () => {
    const columnOptions = ['1', '2', '3', '4'] as const;
    
    columnOptions.forEach(cols => {
      const section = {
        columns: cols,
        fields: ['field1'],
      };
      const result = FormSectionSchema.parse(section);
      expect(result.columns).toBe(parseInt(cols));
    });
  });
});

describe('FormViewSchema', () => {
  it('should accept minimal form view', () => {
    const formView: FormView = {};

    const result = FormViewSchema.parse(formView);
    expect(result.type).toBe('simple');
  });

  it('should accept all form view types', () => {
    // [#13704] `wizard` left this bare-type loop: a wizard with no `sections`
    // is REFUSED since the D7 tightening (it used to silently render as a
    // plain simple form) — the bare spelling is pinned red in the wizard
    // block below, and acceptance here carries the steps a wizard requires.
    const types = ['simple', 'tabbed'] as const;

    types.forEach(type => {
      const view: FormView = { type };
      expect(() => FormViewSchema.parse(view)).not.toThrow();
    });
    expect(() => FormViewSchema.parse({
      type: 'wizard',
      sections: [{ label: 'Step 1', fields: ['name'] }],
    })).not.toThrow();
  });

  it('should accept form view with sections', () => {
    const formView: FormView = {
      type: 'simple',
      sections: [
        {
          label: 'Basic Information',
          fields: ['name', 'email', 'phone'],
        },
        {
          label: 'Address',
          collapsible: true,
          fields: ['street', 'city', 'state', 'zip'],
        },
      ],
    };

    expect(() => FormViewSchema.parse(formView)).not.toThrow();
  });

  it('should accept form view with groups (legacy)', () => {
    const formView: FormView = {
      type: 'simple',
      groups: [
        {
          label: 'Account Details',
          fields: ['account_name', 'account_number'],
        },
      ],
    };

    expect(() => FormViewSchema.parse(formView)).not.toThrow();
    // #6926 — acceptance is unchanged; the OUTPUT is what changed. This pin
    // asserted acceptance only, which is exactly why it stayed green through
    // the whole life of the unfolded alias. Say what the parse now produces.
    const parsed = FormViewSchema.parse(formView) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(parsed, 'groups')).toBe(false);
    expect((parsed.sections as Array<{ label?: string }>)[0]?.label).toBe('Account Details');
  });

  it('should accept tabbed form view', () => {
    const tabbedView: FormView = {
      type: 'tabbed',
      sections: [
        {
          label: 'Details',
          fields: ['name', 'description'],
        },
        {
          label: 'Advanced',
          fields: ['settings', 'metadata'],
        },
      ],
    };

    expect(() => FormViewSchema.parse(tabbedView)).not.toThrow();
  });

  it('should accept wizard form view', () => {
    const wizardView: FormView = {
      type: 'wizard',
      sections: [
        {
          label: 'Step 1: Basic Info',
          fields: ['name', 'email'],
        },
        {
          label: 'Step 2: Preferences',
          fields: ['language', 'timezone'],
        },
        {
          label: 'Step 3: Review',
          fields: [],
        },
      ],
    };

    expect(() => FormViewSchema.parse(wizardView)).not.toThrow();
  });

  // form `data` SURVIVED the #3896 sweep: the removal attempt broke the build
  // — defineMetadataForm writes data.provider='schema' onto every metadata form — so
  // the ledger verdict was corrected instead. These pin the surviving shapes.
  it('accepts form view with object provider', () => {
    expect(() => FormViewSchema.parse({
      type: 'simple',
      data: { provider: 'object', object: 'account' },
      sections: [{ fields: ['name'] }],
    })).not.toThrow();
  });
  it('accepts the schema provider defineMetadataForm writes', () => {
    expect(() => FormViewSchema.parse({
      type: 'simple',
      data: { provider: 'schema', schemaId: 'flow' },
      sections: [{ fields: ['name'] }],
    })).not.toThrow();
  });

  // `section.pane` — RETIRED with the form view `type` `'split'` it served
  // (#27155, ADR-0050). It placed a section in one pane of a split form; with
  // `type` narrowed to the form's layout no form view draws panes, so the key
  // is a `retiredKey()` tombstone refused on every layout with its
  // prescription — never "accepted but ignored". The full retirement is pinned
  // in `form-view-type-layout-retirement.test.ts`.
  describe('section.pane (retired with split)', () => {
    it.each(['simple', 'tabbed', 'wizard'] as const)('refuses pane on a %s form with the prescription', (type) => {
      const result = FormViewSchema.safeParse({
        type,
        sections: [
          { label: 'Details', fields: ['name'] },
          { label: 'Advanced', pane: 'secondary', fields: ['settings'] },
        ],
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((i) => i.path.join('.') === 'sections.1.pane');
        expect(issue?.message).toMatch(/^`view\.form\.sections\[\]\.pane` was removed in @objectstack\/spec 18\.3\.0/);
      }
    });

    it('refuses the retired `split` type itself', () => {
      expect(FormViewSchema.safeParse({
        type: 'split',
        sections: [{ label: 'Task', fields: ['title'] }],
      }).success).toBe(false);
    });

    it('refuses pane on the legacy `groups` alias the same way', () => {
      const result = FormViewSchema.safeParse({
        type: 'simple',
        groups: [{ label: 'Account', pane: 'primary', fields: ['account_name'] }],
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.path.join('.') === 'groups.0.pane')).toBe(true);
      }
    });

    it('a defaulted `type` refuses it too', () => {
      expect(FormViewSchema.safeParse({
        sections: [{ label: 'Task', pane: 'primary', fields: ['title'] }],
      }).success).toBe(false);
    });
  });

  // [#13704] Wizard v1 — the declaration-and-refusal tightening ruled on
  // #13622 (maintainer 2026-08-31, director batch #12, 「同意」): wizard steps
  // carry no predicate slot and do not collapse (objectui#6237's ruled split,
  // upgraded from a renderer fact to a parse refusal), a wizard must declare
  // its steps, and the `steps:` spelling gets a guidance-refusal — never an
  // alias. Breadth is ruled NARROW: exactly this step-key family.
  describe('wizard tightening — sections are the steps, the inert step keys are refused, no key is added', () => {
    const STEP = { label: 'Step', fields: ['name'] };
    const issueAt = (r: ReturnType<typeof FormViewSchema.safeParse>, path: string) =>
      r.success ? undefined : r.error.issues.find((i) => i.path.join('.') === path);

    it('ACCEPT pin — the showcase author shape parses green, values preserved', () => {
      // examples/app-showcase/src/ui/views/task.view.ts `wizard:` — the one
      // real in-tree author, verbatim step shape (census of 2026-08-31: it and
      // its lint-fixture mirror are the whole authored wizard corpus).
      const parsed = FormViewSchema.parse({
        type: 'wizard',
        sections: [
          { name: 'step_basics', label: 'Basics', columns: 1, fields: ['title', 'project'] },
          { name: 'step_assign', label: 'Assignment', columns: 1, fields: ['assignee', 'priority'] },
          { name: 'step_schedule', label: 'Schedule', columns: 2, fields: ['start_date', 'end_date', 'due_date'] },
        ],
      });
      expect(parsed.type).toBe('wizard');
      expect(parsed.sections?.map((s) => s.name))
        .toEqual(['step_basics', 'step_assign', 'step_schedule']);
      expect(parsed.sections?.[2]?.columns).toBe(2);
      expect(parsed.sections?.[1]?.fields).toEqual(['assignee', 'priority']);
    });

    it('a ONE-step wizard is legal (no arbitrary step floor)', () => {
      expect(FormViewSchema.safeParse({ type: 'wizard', sections: [STEP] }).success).toBe(true);
    });

    it('refuses `visibleWhen` on a wizard step, naming the path and the remedy', () => {
      const r = FormViewSchema.safeParse({
        type: 'wizard',
        sections: [STEP, { label: 'Later', visibleWhen: 'record.stage == "won"', fields: ['amount'] }],
      });
      expect(r.success).toBe(false);
      const issue = issueAt(r, 'sections.1.visibleWhen');
      expect(issue?.message).toMatch(/no predicate slot/);
      expect(issue?.message).toMatch(/fields inside the step/);
      // Customer-facing sink text carries no internal issue ids (the
      // doc-authoring gate's rule) — the #6237 provenance lives in the
      // adjacent source comment, not in the message.
      expect(issue?.message).not.toMatch(/#\d+/);
    });

    it('refuses the retired `visibleOn` spelling at its own key, with the tombstone prescription (#23543 F4)', () => {
      const r = FormViewSchema.safeParse({
        type: 'wizard',
        sections: [{ label: 'Later', visibleOn: 'record.stage == "won"', fields: ['amount'] }, STEP],
      });
      expect(r.success).toBe(false);
      // No fold runs any more, so the section refuses the key where it was
      // written — and the wizard rule, which reads `visibleWhen`, adds nothing.
      expect(issueAt(r, 'sections.0.visibleOn')?.message)
        .toMatch(/`view\.form\.sections\[\]\.visibleOn` was removed in @objectstack\/spec 18.*Use `visibleWhen`/s);
      expect(issueAt(r, 'sections.0.visibleWhen')).toBeUndefined();
    });

    it.each(['collapsible', 'collapsed'] as const)('refuses `%s: true` on a wizard step', (key) => {
      const r = FormViewSchema.safeParse({
        type: 'wizard',
        sections: [{ label: 'Step', [key]: true, fields: ['name'] }],
      });
      expect(r.success).toBe(false);
      const issue = issueAt(r, `sections.0.${key}`);
      expect(issue?.message).toMatch(/wizard steps do not collapse/);
    });

    it('an authored `collapsible: false` stays ACCEPTED — the deliberate boundary', () => {
      // `collapsible`/`collapsed` carry `.default(false)`, so post-parse an
      // authored `false` is indistinguishable from the default — and needs no
      // refusal: it declares exactly the behavior a wizard delivers. Only
      // `true` declares behavior a wizard step does not have.
      expect(FormViewSchema.safeParse({
        type: 'wizard',
        sections: [{ label: 'Step', collapsible: false, collapsed: false, fields: ['name'] }],
      }).success).toBe(true);
    });

    it('the refusal is wizard-scoped: the SAME step keys stay accepted on tabbed/simple (the ruled split confines it to wizard steps)', () => {
      for (const type of ['simple', 'tabbed'] as const) {
        const r = FormViewSchema.safeParse({
          type,
          sections: [
            { label: 'A', collapsible: true, collapsed: true, fields: ['name'] },
            { label: 'B', visibleWhen: 'record.stage == "won"', fields: ['amount'] },
          ],
        });
        expect(r.success, `type: ${type}`).toBe(true);
      }
    });

    it('covers the legacy `groups` bucket at the authored path', () => {
      const r = FormViewSchema.safeParse({
        type: 'wizard',
        groups: [{ label: 'Step', visibleWhen: 'record.x', fields: ['name'] }],
      });
      expect(r.success).toBe(false);
      expect(issueAt(r, 'groups.0.visibleWhen')?.message).toMatch(/no predicate slot/);
    });

    // [ADR-0159 D7] This case read the flattened form overlay member until
    // protocol 19. That member left with the form arm; the door a form body is
    // judged through now is the `form` item, and the step-key refusal reaches it.
    it('covers the `form` item door for step KEYS (the pane precedent\'s reach)', () => {
      const r = FormSchema.safeParse({
        name: 'crm_lead.wiz',
        object: 'crm_lead',
        type: 'wizard',
        sections: [{ label: 'Step', collapsible: true, fields: ['name'] }],
      });
      expect(r.success).toBe(false);
      expect(r.success ? [] : r.error.issues.map((i) => i.path.join('.')))
        .toContain('sections.0.collapsible');
    });

    it('refuses the `steps:` spelling with the sections prescription — never an alias', () => {
      const r = FormViewSchema.safeParse({
        type: 'wizard',
        steps: [STEP],
        sections: [STEP],
      });
      expect(r.success).toBe(false);
      const messages = r.success ? [] : r.error.issues.map((i) => i.message);
      expect(messages.join('\n')).toMatch(/there is no `steps` key/);
      expect(messages.join('\n')).toMatch(/array order is step order/);
    });

    describe('a wizard must declare its steps (D7)', () => {
      it('refuses ABSENT sections, at `sections`', () => {
        const r = FormViewSchema.safeParse({ type: 'wizard' });
        expect(r.success).toBe(false);
        expect(issueAt(r, 'sections')?.message).toMatch(/must declare its steps/);
        expect(issueAt(r, 'sections')?.message).toMatch(/absent/);
      });

      it('refuses EMPTY sections', () => {
        const r = FormViewSchema.safeParse({ type: 'wizard', sections: [] });
        expect(r.success).toBe(false);
        expect(issueAt(r, 'sections')?.message).toMatch(/empty/);
      });

      it('a populated legacy `groups` bucket IS steps (the producer-side `groups` fold feeds the wizard)', () => {
        expect(FormViewSchema.safeParse({ type: 'wizard', groups: [STEP] }).success).toBe(true);
      });

      it('an empty `groups` bucket is refused at `groups`', () => {
        const r = FormViewSchema.safeParse({ type: 'wizard', groups: [] });
        expect(r.success).toBe(false);
        expect(issueAt(r, 'groups')?.message).toMatch(/empty/);
      });

      it('empty `sections` beside populated `groups` is refused — mirrors the fold\'s `sections`-wins rule', () => {
        const r = FormViewSchema.safeParse({ type: 'wizard', sections: [], groups: [STEP] });
        expect(r.success).toBe(false);
        expect(issueAt(r, 'sections')?.message).toMatch(/empty/);
      });

      // [ADR-0159 D7] Until protocol 19 the flattened form overlay was EXEMPT
      // here: a partial patch was its contract. The overlay is refused whole
      // since protocol 19, at `viewKind`, with the retirement prescription,
      // never with the wizard's step refusal.
      it('the flattened runtime overlay is refused whole at `viewKind`, never with the step refusal', () => {
        const door = RETIRED_VIEW_FORM_DOORS.find((d) => d.name === 'flattened form overlay')!;
        expectRetiredViewFormDoorRefuses(door, { type: 'wizard' });
        const r = door.parse({ type: 'wizard' });
        expect(JSON.stringify(r.error?.issues)).not.toMatch(/must declare its steps/);
      });

      it('…but the ViewItem record door carries a COMPLETE view, so D7 fires there', () => {
        const r = ViewMetadataSchema.safeParse({
          name: 'crm_lead.wiz',
          object: 'crm_lead',
          viewKind: 'form',
          config: { type: 'wizard' },
        });
        expect(r.success).toBe(false);
      });
    });
  });
});

/**
 * #6926 — `groups` is declared as an alias of `sections` and, until this
 * change, nothing folded it: the alias was honored one boundary downstream in
 * objectui's renderer, so the same authored form rendered in the console and
 * degraded on the framework's REST public-form routes (which read `sections`
 * only). The fold now happens at the PRODUCER.
 *
 * These cases discriminate the fold — the two pre-existing `groups` pins
 * (acceptance, and the `pane` error path) cannot, which is the measured reason
 * an unfolded alias survived this file for its whole life.
 */
describe('FormViewSchema — the `groups` legacy alias folds onto `sections`', () => {
  const S = (label: string) => ({ label, fields: [label.toLowerCase()] });
  const has = (o: unknown, k: string) => Object.prototype.hasOwnProperty.call(o as object, k);

  it('groups-only → sections, with `groups` absent from the output', () => {
    const parsed = FormViewSchema.parse({ type: 'simple', groups: [S('Account')] });
    expect(has(parsed, 'groups')).toBe(false);
    expect(parsed.sections?.map((s) => s.label)).toEqual(['Account']);
  });

  it('both present → `sections` wins (the renderer\'s own `sections ?? groups` rule)', () => {
    const parsed = FormViewSchema.parse({
      type: 'simple',
      sections: [S('Canonical')],
      groups: [S('Legacy')],
    });
    expect(has(parsed, 'groups')).toBe(false);
    expect(parsed.sections?.map((s) => s.label)).toEqual(['Canonical']);
  });

  it('an EMPTY `sections` still wins over a populated `groups` (`??`, not a merge)', () => {
    const parsed = FormViewSchema.parse({ type: 'simple', sections: [], groups: [S('Legacy')] });
    expect(has(parsed, 'groups')).toBe(false);
    expect(parsed.sections).toEqual([]);
  });

  it('an empty `groups` folds to an empty `sections` (content, not absence)', () => {
    const parsed = FormViewSchema.parse({ type: 'simple', groups: [] });
    expect(has(parsed, 'groups')).toBe(false);
    expect(parsed.sections).toEqual([]);
  });

  it('sections-only and neither-key forms are untouched', () => {
    expect(FormViewSchema.parse({ type: 'simple', sections: [S('Only')] }).sections?.[0]?.label)
      .toBe('Only');
    const bare = FormViewSchema.parse({ type: 'simple' });
    expect(has(bare, 'sections')).toBe(false);
    expect(has(bare, 'groups')).toBe(false);
  });

  it('the ACCEPTANCE face is unchanged — `groups` stays legal at input', () => {
    expect(FormViewSchema.safeParse({ type: 'simple', groups: [S('Account')] }).success).toBe(true);
    // …and the fold does not launder an invalid section past the schema.
    expect(FormViewSchema.safeParse({ type: 'simple', groups: [{ label: 'No fields' }] }).success)
      .toBe(false);
  });

  it('the `pane` tombstone still reports the key the AUTHOR wrote', () => {
    const result = FormViewSchema.safeParse({
      type: 'simple',
      groups: [{ label: 'Account', pane: 'primary', fields: ['account_name'] }],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.join('.') === 'groups.0.pane')).toBe(true);
    }
  });

  describe('every parse door inherits the fold (one declaration, not per-door)', () => {
    // [ADR-0159 D7] Until protocol 19 the fold was pinned at four view-held
    // doors (`ViewSchema.form`, `.formViews.*`, the `form` record arm and the
    // flattened form overlay) and at `defineView` and the container member.
    // A view holds lists only since protocol 19: each of those doors refuses
    // the WHOLE form at its own key, and the fold is pinned where a form body
    // is judged now, the `form` item.
    for (const door of RETIRED_VIEW_FORM_DOORS) {
      it(`${door.name} refuses the form whole (protocol 19)`, () => {
        expectRetiredViewFormDoorRefuses(door, { type: 'simple', groups: [S('Account')] });
      });
    }

    it('defineView (the authored container door) refuses `form` (protocol 19)', () => {
      expect(() => defineView({ form: { type: 'simple', groups: [S('Account')] } } as never))
        .toThrow(/`view\.form` was removed in @objectstack\/spec 19\.0\.0/);
    });

    it('ViewMetadataSchema — the container member refuses `form` (protocol 19)', () => {
      const r = ViewMetadataSchema.safeParse({ form: { type: 'simple', groups: [S('Account')] } });
      expect(r.success).toBe(false);
      expect(JSON.stringify(r.error?.issues)).toContain('`view.form` was removed in @objectstack/spec 19.0.0');
    });

    it('defineMetadataForm (the metadata-admin form door)', () => {
      const form = defineMetadataForm({ schemaId: 'report', type: 'simple', groups: [S('Account')] });
      expect(has(form, 'groups')).toBe(false);
      expect(form.sections?.map((s) => s.label)).toEqual(['Account']);
    });

    it('FormSchema — the `form` item, where a form body is judged since protocol 19', () => {
      const parsed = FormSchema.parse({
        name: 'account.edit',
        object: 'account',
        type: 'simple',
        groups: [S('Account')],
      }) as Record<string, unknown>;
      expect(has(parsed, 'groups')).toBe(false);
      expect((parsed.sections as Array<{ label?: string }>).map((s) => s.label)).toEqual(['Account']);
    });
  });
});

/**
 * [ADR-0159 D7] A container that still carries a view-held form, typed as the
 * pre-19 container was, so the rewritten cases keep their authored fixtures.
 */
type OldShapeView = Omit<View, 'form' | 'formViews'> & { form?: FormView; formViews?: Record<string, FormView> };

/**
 * [ADR-0159 D7] The major's answer to a pre-19 container: its lists parse on
 * their own, and the whole container is refused at each view-held form key,
 * with that key's D7 prescription.
 */
function expectListsParseAndFormsRefused(view: OldShapeView): void {
  const { form, formViews, ...lists } = view;
  expect(() => ViewSchema.parse(lists)).not.toThrow();
  const r = ViewSchema.safeParse(view);
  expect(r.success).toBe(false);
  for (const [key, present] of [['form', form], ['formViews', formViews]] as const) {
    if (present === undefined) continue;
    const issue = r.error?.issues.find((i) => i.path.length === 1 && i.path[0] === key);
    expect(issue?.message, JSON.stringify(r.error?.issues)).toMatch(
      new RegExp(`^\`view\\.${key}\` was removed in @objectstack/spec 19\\.0\\.0 \\(ADR-0159 D7\\)`),
    );
  }
}

describe('ViewSchema', () => {
  it('should accept minimal view schema', () => {
    const view: View = {};

    expect(() => ViewSchema.parse(view)).not.toThrow();
  });

  // [ADR-0159 D7] Accepted whole until protocol 19; a view holds lists only now.
  it('accepts the lists of view with default list and form and refuses its view-held form (protocol 19)', () => {
    const view: OldShapeView = {
      list: {
        columns: ['name', 'status'],
      },
      form: {
        sections: [
          { fields: ['name', 'status'] },
        ],
      },
    };

    expectListsParseAndFormsRefused(view);
  });

  it('should accept view with named list views', () => {
    const view: View = {
      list: {
        columns: ['name'],
      },
      listViews: {
        all: {
          label: 'All Records',
          columns: ['name', 'created_at'],
        },
        active: {
          label: 'Active Only',
          columns: ['name', 'status'],
          filter: [{ field: 'status', operator: 'equals', value: 'active' }],
        },
        my_records: {
          label: 'My Records',
          columns: ['name', 'owner'],
          filter: [{ field: 'owner_id', operator: 'equals', value: '$USER_ID' }],
        },
      },
    };

    expect(() => ViewSchema.parse(view)).not.toThrow();
  });

  // [ADR-0159 D7] Accepted whole until protocol 19; a view holds lists only now.
  it('accepts the lists of view with named form views and refuses its view-held form (protocol 19)', () => {
    const view: OldShapeView = {
      form: {
        type: 'simple',
        sections: [{ fields: ['name'] }],
      },
      formViews: {
        detailed: {
          type: 'tabbed',
          sections: [
            { label: 'Basic', fields: ['name', 'email'] },
            { label: 'Advanced', fields: ['settings'] },
          ],
        },
        quick_create: {
          type: 'simple',
          sections: [{ fields: ['name'] }],
        },
      },
    };

    expectListsParseAndFormsRefused(view);
  });

  describe('Real-World View Examples', () => {
    // [ADR-0159 D7] Accepted whole until protocol 19; a view holds lists only now.
  it('accepts the lists of CRM opportunity views and refuses its view-held form (protocol 19)', () => {
      const opportunityViews: OldShapeView = {
        list: {
          type: 'grid',
          columns: ['name', 'account_name', 'amount', 'stage', 'close_date'],
          sort: [
            { field: 'close_date', order: 'asc' },
          ],
        },
        listViews: {
          pipeline: {
            name: 'pipeline',
            label: 'Sales Pipeline',
            type: 'kanban',
            columns: ['name', 'account_name', 'amount', 'close_date'],
            kanban: {
              groupByField: 'stage',
              summarizeField: 'amount',
              columns: ['name', 'account_name', 'amount'],
            },
          },
          closing_this_quarter: {
            name: 'closing_this_quarter',
            label: 'Closing This Quarter',
            type: 'grid',
            columns: ['name', 'account_name', 'amount', 'stage', 'close_date'],
            filter: [
              { field: 'close_date', operator: 'after', value: '2024-01-01' },
            ],
            sort: [{ field: 'amount', order: 'desc' }],
          },
        },
        form: {
          type: 'tabbed',
          sections: [
            {
              label: 'Opportunity Details',
              columns: '2',
              fields: ['name', 'account_id', 'amount', 'stage', 'close_date', 'probability'],
            },
            {
              label: 'Contact Information',
              columns: '2',
              fields: ['primary_contact', 'email', 'phone'],
            },
            {
              label: 'Additional Information',
              collapsible: true,
              collapsed: true,
              columns: '2',
              fields: ['description', 'next_step', 'lead_source'],
            },
          ],
        },
      };

      expectListsParseAndFormsRefused(opportunityViews);
    });

    // [ADR-0159 D7] Accepted whole until protocol 19; a view holds lists only now.
  it('accepts the lists of project task views with calendar and gantt and refuses its view-held form (protocol 19)', () => {
      const taskViews: OldShapeView = {
        list: {
          columns: ['subject', 'status', 'priority', 'assigned_to', 'due_date'],
        },
        listViews: {
          calendar: {
            type: 'calendar',
            columns: ['subject', 'due_date'],
            calendar: {
              startDateField: 'due_date',
              titleField: 'subject',
              colorField: 'priority',
            },
          },
          timeline: {
            type: 'gantt',
            columns: ['subject', 'start_date', 'due_date', 'progress'],
            gantt: {
              startDateField: 'start_date',
              endDateField: 'due_date',
              titleField: 'subject',
              progressField: 'progress',
              dependenciesField: 'dependencies',
            },
          },
        },
        form: {
          type: 'simple',
          sections: [
            {
              label: 'Task Information',
              fields: ['subject', 'environment_id', 'status', 'priority'],
            },
            {
              label: 'Schedule',
              columns: '2',
              fields: ['start_date', 'due_date', 'estimated_hours'],
            },
            {
              label: 'Assignment',
              fields: ['assigned_to', 'team'],
            },
          ],
        },
      };

      expectListsParseAndFormsRefused(taskViews);
    });
  });
});

describe('ListColumnSchema', () => {
  it('should accept minimal column config', () => {
    const column: ListColumn = {
      field: 'account_name',
    };

    expect(() => ListColumnSchema.parse(column)).not.toThrow();
  });

  it('should accept full column config', () => {
    const column: ListColumn = {
      field: 'annual_revenue',
      label: 'Annual Revenue',
      width: 150,
      align: 'right',
      hidden: false,
      sortable: true,
      resizable: true,
      wrap: false,
      type: 'currency',
    };

    expect(() => ListColumnSchema.parse(column)).not.toThrow();
  });

  it('should accept column with alignment options', () => {
    const alignments = ['left', 'center', 'right'] as const;
    
    alignments.forEach(align => {
      const column: ListColumn = {
        field: 'test_field',
        align,
      };
      expect(() => ListColumnSchema.parse(column)).not.toThrow();
    });
  });

  it('should reject negative width', () => {
    const column = {
      field: 'test_field',
      width: -100,
    };

    expect(() => ListColumnSchema.parse(column)).toThrow();
  });

  it('should reject zero width', () => {
    const column = {
      field: 'test_field',
      width: 0,
    };

    expect(() => ListColumnSchema.parse(column)).toThrow();
  });
});

describe('SelectionConfigSchema', () => {
  it('should default to none', () => {
    const selection = {};

    const result = SelectionConfigSchema.parse(selection);
    expect(result.type).toBe('none');
  });

  it('should accept all selection types', () => {
    const types = ['none', 'single', 'multiple'] as const;
    
    types.forEach(type => {
      const selection = { type };
      expect(() => SelectionConfigSchema.parse(selection)).not.toThrow();
    });
  });
});

describe('PaginationConfigSchema', () => {
  it('should default pageSize to 50', () => {
    const pagination = {};

    const result = PaginationConfigSchema.parse(pagination);
    expect(result.pageSize).toBe(50);
  });

  it('should accept custom page size', () => {
    // 25 — the pre-#20050 default, which an author who wants it back now
    // writes explicitly. A value OTHER than the default, so this pin still
    // discriminates "the authored value survives" from "the default applied".
    const pagination = {
      pageSize: 25,
    };

    const result = PaginationConfigSchema.parse(pagination);
    expect(result.pageSize).toBe(25);
  });

  it('should accept page size options', () => {
    const pagination = {
      pageSize: 25,
      pageSizeOptions: [10, 25, 50, 100],
    };

    expect(() => PaginationConfigSchema.parse(pagination)).not.toThrow();
  });

  it('should reject negative pageSize', () => {
    const pagination = {
      pageSize: -10,
    };

    expect(() => PaginationConfigSchema.parse(pagination)).toThrow();
  });

  it('should reject zero pageSize', () => {
    const pagination = {
      pageSize: 0,
    };

    expect(() => PaginationConfigSchema.parse(pagination)).toThrow();
  });

  it('should reject non-integer pageSize', () => {
    const pagination = {
      pageSize: 25.5,
    };

    expect(() => PaginationConfigSchema.parse(pagination)).toThrow();
  });

  it('should reject negative values in pageSizeOptions', () => {
    const pagination = {
      pageSize: 25,
      pageSizeOptions: [10, -25, 50],
    };

    expect(() => PaginationConfigSchema.parse(pagination)).toThrow();
  });

  it('should reject zero values in pageSizeOptions', () => {
    const pagination = {
      pageSize: 25,
      pageSizeOptions: [10, 0, 50],
    };

    expect(() => PaginationConfigSchema.parse(pagination)).toThrow();
  });

  it('should reject non-integer values in pageSizeOptions', () => {
    const pagination = {
      pageSize: 25,
      pageSizeOptions: [10, 25.5, 50],
    };

    expect(() => PaginationConfigSchema.parse(pagination)).toThrow();
  });
});

describe('Enhanced ListViewSchema', () => {
  it('should accept legacy string array columns', () => {
    const listView: ListView = {
      columns: ['name', 'email', 'phone'],
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept enhanced column config array', () => {
    const listView: ListView = {
      columns: [
        { field: 'name', sortable: true },
        { field: 'email', width: 200 },
        { field: 'annual_revenue', align: 'right', type: 'currency' },
      ],
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept grid features', () => {
    // `striped` / `bordered` left this fixture with their #7176 retirement —
    // the surviving grid-feature keys are what this asserts now.
    const listView: ListView = {
      columns: ['name', 'status'],
      resizable: true,
      compactToolbar: true,
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept selection configuration', () => {
    const listView: ListView = {
      columns: ['name', 'status'],
      selection: {
        type: 'multiple',
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept pagination configuration', () => {
    const listView: ListView = {
      columns: ['name', 'status'],
      pagination: {
        pageSize: 50,
        pageSizeOptions: [25, 50, 100],
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept complete enhanced list view', () => {
    const listView: ListView = {
      name: 'advanced_grid',
      label: 'Advanced Data Grid',
      type: 'grid',
      columns: [
        { 
          field: 'account_name', 
          label: 'Account Name',
          sortable: true, 
          resizable: true,
          width: 200,
        },
        { 
          field: 'industry', 
          width: 150,
          sortable: true,
        },
        { 
          field: 'annual_revenue', 
          label: 'Revenue',
          align: 'right', 
          type: 'currency',
          sortable: true,
          width: 150,
        },
        { 
          field: 'status', 
          width: 100,
        },
      ],
      filter: [{ field: 'status', operator: 'equals', value: 'active' }],
      sort: [{ field: 'annual_revenue', order: 'desc' }],
      searchableFields: ['account_name', 'industry'],
      resizable: true,
      selection: {
        type: 'multiple',
      },
      pagination: {
        pageSize: 50,
        pageSizeOptions: [25, 50, 100, 200],
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });
});

describe('FormFieldSchema', () => {
  it('should accept minimal field config', () => {
    const field: FormField = {
      field: 'first_name',
    };

    expect(() => FormFieldSchema.parse(field)).not.toThrow();
  });

  it('should accept full field config', () => {
    const field: FormField = {
      field: 'email_address',
      label: 'Email Address',
      placeholder: 'Enter your email',
      helpText: 'We will never share your email',
      readonly: false,
      required: true,
      hidden: false,
      colSpan: 2,
      widget: 'email-input',
    };

    expect(() => FormFieldSchema.parse(field)).not.toThrow();
  });

  it('should accept field with conditional logic', () => {
    const field: FormField = {
      field: 'state',
      dependsOn: 'country',
      visibleWhen: 'country === "USA"',
    };

    expect(() => FormFieldSchema.parse(field)).not.toThrow();
  });

  it('should accept field with custom widget', () => {
    const field: FormField = {
      field: 'color_preference',
      widget: 'color-picker',
    };

    expect(() => FormFieldSchema.parse(field)).not.toThrow();
  });

  it('should reject colSpan less than 1', () => {
    const field = {
      field: 'test_field',
      colSpan: 0,
    };

    expect(() => FormFieldSchema.parse(field)).toThrow();
  });

  it('should reject colSpan greater than 4', () => {
    const field = {
      field: 'test_field',
      colSpan: 5,
    };

    expect(() => FormFieldSchema.parse(field)).toThrow();
  });

  it('should reject negative colSpan', () => {
    const field = {
      field: 'test_field',
      colSpan: -1,
    };

    expect(() => FormFieldSchema.parse(field)).toThrow();
  });

  it('should reject non-integer colSpan', () => {
    const field = {
      field: 'test_field',
      colSpan: 2.5,
    };

    expect(() => FormFieldSchema.parse(field)).toThrow();
  });

  it('should accept valid colSpan values (1-4)', () => {
    const validColSpans = [1, 2, 3, 4];

    validColSpans.forEach(colSpan => {
      const field: FormField = {
        field: 'test_field',
        colSpan,
      };
      expect(() => FormFieldSchema.parse(field)).not.toThrow();
    });
  });

  /**
   * #12174 — the form-field row's constraint keys converge on the value shape
   * #11566/#11949 (`maxLength`/`minLength`: positive integer) and #8321
   * (`precision`/`scale`: non-negative integer) landed on the object-field
   * surface. All six keys are LIVE on this row (objectui's spec bridge
   * `form-view.ts` mapField and plugin-form `sectionFields.ts` copy every one
   * onto the runtime field; FormPage merges `override.maxLength` onto the
   * input; the fields package builds validation rules from them), so a
   * malformed value flowed to the DOM — `maxLength: 0` rendered an input
   * that accepts nothing. Deliberately NO type-conditional gate on this
   * surface: a form row usually omits `type`, so the referenced object
   * field's type is invisible at parse time (see the schema comment).
   * `min`/`max` stay bare numbers — any numeric bound is a legal value,
   * exactly as on the object-field surface.
   */
  describe('malformed constraint values are refused at authoring', () => {
    const lengthCases: Array<[value: number, code: string]> = [
      [0, 'too_small'],     // vacuous "no minimum" / accepts-nothing maximum
      [-5, 'too_small'],
      [12.5, 'invalid_type'], // non-integer count
    ];
    for (const key of ['maxLength', 'minLength'] as const) {
      for (const [value, code] of lengthCases) {
        it(`refuses ${key}: ${value} with a ${code} issue at [${key}]`, () => {
          const result = FormFieldSchema.safeParse({ field: 'title', [key]: value });
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === key);
            expect(issue?.code).toBe(code);
            // Message substance, not just a throw: the refusal names the
            // legal shape (int / >=1), so an AI author can fix it.
            expect(issue?.message).toMatch(code === 'invalid_type' ? /expected int/ : />=1/);
          }
        });
      }
    }

    const digitCases: Array<[value: number, code: string]> = [
      [-1, 'too_small'],
      [2.5, 'invalid_type'],
    ];
    for (const key of ['precision', 'scale'] as const) {
      for (const [value, code] of digitCases) {
        it(`refuses ${key}: ${value} with a ${code} issue at [${key}]`, () => {
          const result = FormFieldSchema.safeParse({ field: 'amount', [key]: value });
          expect(result.success).toBe(false);
          if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === key);
            expect(issue?.code).toBe(code);
            expect(issue?.message).toMatch(code === 'invalid_type' ? /expected int/ : />=0/);
          }
        });
      }
    }

    it('accepts the legal shapes: positive-integer lengths, zero digit counts, any numeric min/max', () => {
      const result = FormFieldSchema.safeParse({
        field: 'amount',
        maxLength: 255,
        minLength: 1,   // the lower bound is 1, not 2
        precision: 0,   // 0 is a legal digit count (unlike the length pair)
        scale: 0,
        min: -10.5,     // min/max are VALUES, not counts — negatives and fractions are legal
        max: 99.9,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const parsed = result.data as Record<string, unknown>;
        expect(parsed.maxLength).toBe(255);
        expect(parsed.minLength).toBe(1);
        expect(parsed.precision).toBe(0);
        expect(parsed.scale).toBe(0);
        expect(parsed.min).toBe(-10.5);
        expect(parsed.max).toBe(99.9);
      }
    });

    it('absent constraint keys stay absent — no default materializes', () => {
      const parsed = FormFieldSchema.parse({ field: 'title' }) as Record<string, unknown>;
      for (const key of ['maxLength', 'minLength', 'min', 'max', 'precision', 'scale']) {
        expect(key in parsed).toBe(false);
      }
    });
  });

  /**
   * #19088 (the third site of #18972 / objectui#9808) — this row's `scale` also
   * needs an UPPER bound, and the number is the PLATFORM's, not a policy.
   *
   * The block above bounds the *bottom* of the range (#8321: a digit count is a
   * non-negative integer). The top was open: `scale: 101` parsed clean here
   * while every renderer that turns it into fraction digits throws. The route
   * from this row to those renderers: plugin-form copies the row's constraint
   * keys onto the runtime field and the number cell renderer passes that value
   * into `Intl.NumberFormat`'s `maximumFractionDigits` (the read points are
   * recorded in `packages/spec/liveness/field.json`, row `scale`). So a
   * spec-valid declaration published clean and arrived as a `RangeError` in
   * someone else's repository, with no signal to its author. ⛔ The spec-bridge
   * half of the #12174 citation above is retired; the plugin-form leg carries
   * the premise on its own.
   *
   * The refusal is pinned on its SUBSTANCE, not just its code: it has to say
   * WHY (the renderer ceiling), because "too big" alone leaves an author
   * guessing at a cap somebody chose.
   *
   * The malformed-declaration refusals in the #12174 block above are this
   * change's dark control — narrowing the top of the range must not restate the
   * bottom of it — and they are re-asserted here against the same probe so the
   * before/after reading is one test's worth of evidence.
   */
  describe('an unrenderable scale is refused at authoring', () => {
    const parseScale = (scale: number) => FormFieldSchema.safeParse({ field: 'amount', scale });

    /** Did `fn` throw a RangeError? (Probing the platform, not the schema.) */
    const throwsRangeError = (fn: () => unknown): boolean => {
      try { fn(); return false; } catch (e) { return e instanceof RangeError; }
    };

    it('accepts the ceiling itself — 100 is renderable and round-trips', () => {
      const result = parseScale(100);
      expect(result.success).toBe(true);
      if (result.success) expect((result.data as Record<string, unknown>).scale).toBe(100);
    });

    it('refuses 101 with a too_big issue at [scale]', () => {
      const result = parseScale(101);
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((i) => i.path[0] === 'scale');
        expect(issue?.code).toBe('too_big');
      }
    });

    it('the refusal says WHY — it names the renderer ceiling, not just the size', () => {
      const result = parseScale(101);
      expect(result.success).toBe(false);
      if (!result.success) {
        const message = result.error.issues.find((i) => i.path[0] === 'scale')?.message ?? '';
        // Both primitives, the failure mode, and the legal maximum: an author
        // can verify the claim without leaving the message.
        expect(message).toMatch(/toFixed/);
        expect(message).toMatch(/maximumFractionDigits/);
        expect(message).toMatch(/RangeError/);
        expect(message).toMatch(/100/);
      }
    });

    it('the bound IS the platform ceiling, measured here rather than asserted', () => {
      // If a future runtime moves either limit, this goes red and the
      // declaration is re-argued — the number is not ours to keep by habit.
      expect(throwsRangeError(() => (1.5).toFixed(100))).toBe(false);
      expect(throwsRangeError(() => (1.5).toFixed(101))).toBe(true);
      expect(throwsRangeError(() => new Intl.NumberFormat(undefined, { maximumFractionDigits: 100 }))).toBe(false);
      expect(throwsRangeError(() => new Intl.NumberFormat(undefined, { maximumFractionDigits: 101 }))).toBe(true);
      // ... and the schema's own accept/refuse boundary sits exactly there.
      expect(parseScale(100).success).toBe(true);
      expect(parseScale(101).success).toBe(false);
    });

    it('refuses with the SAME text as the object-field site — one fact, not two dialects', () => {
      // #19088's shared-constant half, pinned from the consuming end. This row
      // reads `shared/scale-ceiling.ts`; `data/field.zod.ts` still carries the
      // module-private copy #18972 minted, because that file belongs to another
      // card's declared surface. Byte-identity is what keeps the two copies one
      // platform fact: if either drifts, this goes red instead of shipping two
      // different explanations of the same limit. When that file adopts the
      // shared module the assertion simply keeps holding.
      const here = parseScale(101);
      const there = FieldSchema.safeParse({ name: 'amount', label: 'Amount', type: 'number', scale: 101 });
      expect(here.success).toBe(false);
      expect(there.success).toBe(false);
      if (!here.success && !there.success) {
        const hereMessage = here.error.issues.find((i) => i.path[0] === 'scale')?.message;
        const thereMessage = there.error.issues.find((i) => i.path[0] === 'scale')?.message;
        expect(hereMessage).toBeDefined();
        expect(hereMessage).toBe(thereMessage);
      }
    });

    it('leaves the malformed-declaration refusals (a negative or fractional scale) reading exactly as before', () => {
      // The dark control, in one place: the codes and the wording below are the
      // readings taken on this same probe BEFORE the upper bound was added.
      const negative = parseScale(-1);
      expect(negative.success).toBe(false);
      if (!negative.success) {
        const issue = negative.error.issues.find((i) => i.path[0] === 'scale');
        expect(issue?.code).toBe('too_small');
        expect(issue?.message).toBe('Too small: expected number to be >=0');
      }
      const fractional = parseScale(2.5);
      expect(fractional.success).toBe(false);
      if (!fractional.success) {
        const issue = fractional.error.issues.find((i) => i.path[0] === 'scale');
        expect(issue?.code).toBe('invalid_type');
        expect(issue?.message).toBe('Invalid input: expected int, received number');
      }
    });

    it('does NOT bound `precision` — a different key this card does not claim', () => {
      // Recorded so the next reader knows the omission was measured, not
      // missed: `precision` is a TOTAL digit count and reaches no `toFixed` /
      // `Intl` argument, so the renderer-ceiling argument does not carry to it.
      // #18972 measured the same on the object-field surface and left it alone;
      // whether the three `precision` arms should agree is its own judgement.
      const result = FormFieldSchema.safeParse({ field: 'amount', precision: 101 });
      expect(result.success).toBe(true);
    });
  });
});

describe('Enhanced FormSectionSchema', () => {
  it('should accept legacy string array fields', () => {
    const section = {
      fields: ['name', 'email', 'phone'],
    };

    expect(() => FormSectionSchema.parse(section)).not.toThrow();
  });

  it('should accept enhanced field config array', () => {
    const section = {
      label: 'Contact Information',
      fields: [
        { field: 'first_name', required: true },
        { field: 'last_name', required: true },
        { field: 'email', widget: 'email-input', colSpan: 2 },
      ],
    };

    expect(() => FormSectionSchema.parse(section)).not.toThrow();
  });

  it('should accept mixed field types (string and FormFieldSchema)', () => {
    const section = {
      label: 'User Profile',
      columns: '2',
      fields: [
        'username', // Simple string
        { field: 'email', required: true, widget: 'email-input' }, // Enhanced config
        'phone', // Simple string
        { 
          field: 'bio', 
          placeholder: 'Tell us about yourself',
          colSpan: 2,
        }, // Enhanced config
      ],
    };

    expect(() => FormSectionSchema.parse(section)).not.toThrow();
  });

  it('should accept section with conditional fields', () => {
    const section = {
      label: 'Address',
      columns: '2',
      fields: [
        { field: 'country', required: true },
        { 
          field: 'state', 
          dependsOn: 'country',
          visibleWhen: 'country === "USA"',
        },
        { 
          field: 'province', 
          dependsOn: 'country',
          visibleWhen: 'country === "Canada"',
        },
        'city',
        'postal_code',
      ],
    };

    expect(() => FormSectionSchema.parse(section)).not.toThrow();
  });
});

describe('Enhanced FormViewSchema with Complex Fields', () => {
  it('should accept form with enhanced field configurations', () => {
    const formView: FormView = {
      type: 'simple',
      sections: [
        {
          label: 'Basic Information',
          columns: '2',
          fields: [
            { field: 'first_name', required: true, placeholder: 'First name' },
            { field: 'last_name', required: true, placeholder: 'Last name' },
            { 
              field: 'email', 
              required: true, 
              widget: 'email-input',
              helpText: 'We will send confirmation to this email',
            },
            'phone',
          ],
        },
        {
          label: 'Address',
          collapsible: true,
          columns: '2',
          fields: [
            'street',
            'city',
            { 
              field: 'country', 
              required: true,
              widget: 'country-select',
            },
            { 
              field: 'state', 
              dependsOn: 'country',
              visibleWhen: 'country === "USA"',
              widget: 'state-select',
            },
          ],
        },
      ],
    };

    expect(() => FormViewSchema.parse(formView)).not.toThrow();
  });

  it('should accept tabbed form with enhanced fields', () => {
    const formView: FormView = {
      type: 'tabbed',
      sections: [
        {
          label: 'Personal',
          fields: [
            { field: 'name', required: true },
            { field: 'email', required: true, widget: 'email-input' },
          ],
        },
        {
          label: 'Preferences',
          fields: [
            { field: 'theme', widget: 'theme-selector' },
            { field: 'notifications', widget: 'toggle-group' },
          ],
        },
      ],
    };

    expect(() => FormViewSchema.parse(formView)).not.toThrow();
  });
});

describe('Real-World Enhanced View Examples', () => {
  // [ADR-0159 D7] Accepted whole until protocol 19; a view holds lists only now.
  it('accepts the lists of CRM account view with enhanced columns and refuses its view-held form (protocol 19)', () => {
    const accountViews: OldShapeView = {
      list: {
        type: 'grid',
        columns: [
          { field: 'account_name', label: 'Account Name', sortable: true, width: 200 },
          { field: 'industry', sortable: true, width: 150 },
          { field: 'annual_revenue', align: 'right', type: 'currency', sortable: true },
          { field: 'employees', align: 'right', type: 'number', sortable: true },
          { field: 'status', width: 100 },
        ],
        resizable: true,
        selection: {
          type: 'multiple',
        },
        pagination: {
          pageSize: 50,
          pageSizeOptions: [25, 50, 100],
        },
      },
      form: {
        type: 'tabbed',
        sections: [
          {
            label: 'Account Details',
            columns: '2',
            fields: [
              { field: 'account_name', required: true, colSpan: 2 },
              { field: 'industry', widget: 'industry-select' },
              { field: 'employees', widget: 'number-input' },
              { field: 'annual_revenue', widget: 'currency-input' },
              'website',
            ],
          },
          {
            label: 'Address',
            columns: '2',
            fields: [
              'billing_street',
              'billing_city',
              { field: 'billing_country', widget: 'country-select' },
              { 
                field: 'billing_state', 
                dependsOn: 'billing_country',
                visibleWhen: 'billing_country === "USA"',
              },
            ],
          },
        ],
      },
    };

    expectListsParseAndFormsRefused(accountViews);
  });

  // [ADR-0159 D7] Accepted whole until protocol 19; a view holds lists only now.
  it('accepts the lists of project management view with all enhancements and refuses its view-held form (protocol 19)', () => {
    const projectViews: OldShapeView = {
      list: {
        type: 'grid',
        columns: [
          { field: 'project_name', sortable: true, width: 250, resizable: true },
          { field: 'status', width: 120, sortable: true },
          { field: 'priority', width: 100, align: 'center' },
          { field: 'start_date', type: 'date', sortable: true, width: 120 },
          { field: 'due_date', type: 'date', sortable: true, width: 120 },
          { field: 'completion', type: 'percent', align: 'right', width: 100 },
        ],
        resizable: true,
        selection: {
          type: 'single',
        },
        pagination: {
          pageSize: 25,
          pageSizeOptions: [10, 25, 50, 100],
        },
      },
      form: {
        type: 'wizard',
        sections: [
          {
            label: 'Step 1: Project Basics',
            fields: [
              { 
                field: 'project_name', 
                required: true, 
                placeholder: 'Enter project name',
                helpText: 'Choose a descriptive name for your project',
              },
              { 
                field: 'description', 
                widget: 'rich-text-editor',
                helpText: 'Detailed project description',
              },
            ],
          },
          {
            label: 'Step 2: Timeline',
            columns: '2',
            fields: [
              { field: 'start_date', required: true, widget: 'date-picker' },
              { field: 'due_date', required: true, widget: 'date-picker' },
              { field: 'estimated_hours', widget: 'number-input' },
            ],
          },
          {
            label: 'Step 3: Team',
            fields: [
              { field: 'project_manager', required: true, widget: 'user-lookup' },
              { field: 'team_members', widget: 'multi-user-lookup' },
            ],
          },
        ],
      },
    };

    expectListsParseAndFormsRefused(projectViews);
  });
});

describe('ColumnSummarySchema', () => {
  it('should accept all summary functions', () => {
    const functions = [
      'none', 'count', 'count_empty', 'count_filled', 'count_unique',
      'percent_empty', 'percent_filled', 'count_true', 'count_false', 'sum', 'avg', 'min', 'max',
    ] as const;

    functions.forEach(fn => {
      expect(() => ColumnSummarySchema.parse(fn)).not.toThrow();
    });
  });

  it('should reject invalid summary function', () => {
    expect(() => ColumnSummarySchema.parse('median')).toThrow();
  });
});

describe('RowHeightSchema', () => {
  it('should accept all row height options', () => {
    const heights = ['compact', 'short', 'medium', 'tall', 'extra_tall'] as const;

    heights.forEach(h => {
      expect(() => RowHeightSchema.parse(h)).not.toThrow();
    });
  });

  it('should reject invalid row height', () => {
    expect(() => RowHeightSchema.parse('huge')).toThrow();
  });
});

describe('GroupingConfigSchema', () => {
  it('should accept single field grouping', () => {
    const grouping = {
      fields: [{ field: 'status' }],
    };

    const result = GroupingConfigSchema.parse(grouping);
    expect(result.fields[0].order).toBe('asc');
    expect(result.fields[0].collapsed).toBe(false);
  });

  it('should accept multi-level grouping', () => {
    const grouping = {
      fields: [
        { field: 'department', order: 'asc' as const },
        { field: 'status', order: 'desc' as const, collapsed: true },
      ],
    };

    expect(() => GroupingConfigSchema.parse(grouping)).not.toThrow();
  });

  it('should reject empty fields array', () => {
    const grouping = { fields: [] };

    expect(() => GroupingConfigSchema.parse(grouping)).toThrow();
  });

  it('fields .describe() states shape semantics without a fixed level cap', () => {
    const shape = (GroupingConfigSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
    const doc = shape.fields!.description ?? '';

    // Non-empty arm FIRST — the negative arms below pass vacuously on '',
    // so this arm is what makes them non-vacuous (the #6918 demonstration).
    expect(doc.length, 'fields .describe() must not be empty').toBeGreaterThan(0);

    // Substance, by idiom not verbatim: array order IS nesting order, and the
    // gate's real lower bound (`.min(1)`) is stated.
    expect(doc).toMatch(/nesting order/i);
    expect(doc).toMatch(/outermost/i);
    expect(doc).toMatch(/at least one/i);

    // The #7084 defect must not return under a new number: the gate is
    // `.min(1)` with NO upper bound, and nothing downstream enforces one
    // either (objectui useGroupedData's buildLevel recurses over ALL
    // configured levels — its only stop is `depth >= fields.length`). So any
    // fixed-count support envelope here is prose the acceptance face does not
    // have; house rule E17 says "up to N" is the same defect as "up to 3".
    expect(doc).not.toMatch(/\bup to \d+\b/i);
    expect(doc).not.toMatch(/\b\d+\s+levels?\b/i);
    expect(doc).not.toMatch(/\bmax(?:imum)?(?:\s+of)?\s+\d+\b/i);
  });
});

describe('GroupingFieldSchema', () => {
  it('should accept minimal grouping field', () => {
    const field = { field: 'category' };

    const result = GroupingFieldSchema.parse(field);
    expect(result.order).toBe('asc');
    expect(result.collapsed).toBe(false);
  });

  it('should accept full grouping field config', () => {
    const field = { field: 'priority', order: 'desc' as const, collapsed: true };

    expect(() => GroupingFieldSchema.parse(field)).not.toThrow();
  });

  // ==========================================================================
  // `label` / `nullLabel` — a level's heading and its empty group's heading
  // ==========================================================================

  it('accepts `label` and `nullLabel` as authorable keys, string or inline locale map, with no default', () => {
    const result = GroupingFieldSchema.safeParse({
      field: 'client_id',
      label: 'OAuth client',
      nullLabel: { en: 'No client', 'zh-CN': '无客户端' },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data!.label).toBe('OAuth client');
    expect(result.data!.nullLabel).toEqual({ en: 'No client', 'zh-CN': '无客户端' });
    // Absent means "the field label" / "the consumer's empty word" — nothing defaulted in.
    const bare = GroupingFieldSchema.parse({ field: 'client_id' });
    expect(bare).not.toHaveProperty('label');
    expect(bare).not.toHaveProperty('nullLabel');
    // …and the whole list view accepts them, one level down.
    const view = ListViewSchema.safeParse({
      columns: ['name'],
      grouping: { fields: [{ field: 'client_id', label: 'OAuth client', nullLabel: 'No client' }] },
    });
    expect(view.success, JSON.stringify(view.error?.issues)).toBe(true);
  });

  it.each([['label'], ['nullLabel']])('refuses a non-label value at `%s`', (key) => {
    const result = GroupingFieldSchema.safeParse({ field: 'client_id', [key]: 42 });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path.join('.'))).toEqual([key]);
  });

  // ==========================================================================
  // [#25786] `orderBy` — order a level's groups by another field's value
  // ==========================================================================

  it('accepts `orderBy` as an authorable key, with no `unrecognized_keys` and no default', () => {
    const result = GroupingFieldSchema.safeParse({ field: 'period_label', orderBy: 'period_start', order: 'desc' });
    expect(result.success).toBe(true);
    expect(result.data!.orderBy).toBe('period_start');
    // Absent means "order by the group key" — nothing is defaulted in.
    expect(GroupingFieldSchema.parse({ field: 'period_label' })).not.toHaveProperty('orderBy');
    // …and the whole list view accepts it, one level down.
    const view = ListViewSchema.safeParse({
      columns: ['name'],
      grouping: { fields: [{ field: 'period_label', orderBy: 'period_start' }] },
    });
    expect(view.success, JSON.stringify(view.error?.issues)).toBe(true);
  });

  it.each([
    ['an empty name', '', 'too_small'],
    ['a sort node list', [{ field: 'period_start', order: 'desc' }], 'invalid_type'],
    ['a number', 1, 'invalid_type'],
  ])('refuses %s at `orderBy`', (_label, value, code) => {
    const result = GroupingFieldSchema.safeParse({ field: 'period_label', orderBy: value });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.path.join('.'), i.code])).toEqual([['orderBy', code]]);
  });

  // The name is compiled into the `min` / `max` node verbatim, as `field` is
  // into `groupBy`, so a padded spelling is refused the same way (#17360's
  // ruling), not trimmed: it would name a column no record has.
  it.each([
    ['leading', ' period_start', 'Write "period_start".'],
    ['trailing', 'period_start ', 'Write "period_start".'],
    ['a tab', '\tperiod_start', 'Write "period_start".'],
    ['whitespace only', ' ', 'nothing but whitespace'],
  ])('refuses %s whitespace at `orderBy`, by name', (_label, spelling, remedy) => {
    const result = GroupingFieldSchema.safeParse({ field: 'period_label', orderBy: spelling });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.path.join('.'), i.code])).toEqual([['orderBy', 'invalid_format']]);
    const message = result.error!.issues[0]!.message;
    expect(message).toContain('grouping.fields[].orderBy');
    expect(message).toContain(JSON.stringify(spelling));
    expect(message).toContain(remedy);
  });

  // A native `.regex()`, not a refinement: the published JSON Schema states the
  // rule, so a validator reading packages/spec/json-schema refuses it too (#18670).
  it('publishes the padded-name rule on `orderBy` as the JSON Schema `pattern`', () => {
    const json = z.toJSONSchema(GroupingFieldSchema, { unrepresentable: 'any', io: 'input' }) as {
      properties: Record<string, { minLength?: number; pattern?: string }>;
    };
    expect(json.properties.orderBy).toMatchObject({ minLength: 1, pattern: '^(?:\\S|\\S[\\s\\S]*\\S)?$' });
    const pattern = new RegExp(json.properties.orderBy!.pattern!);
    expect([' period_start', 'period_start ', ' '].map((s) => pattern.test(s))).toEqual([false, false, false]);
    expect(pattern.test('period_start')).toBe(true);
  });

  it('refuses a padded `orderBy` through ListViewSchema at `grouping.fields[N].orderBy`', () => {
    const result = ListViewSchema.safeParse({
      columns: ['name'],
      grouping: { fields: [{ field: 'status' }, { field: 'period_label', orderBy: 'period_start ' }] },
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path.join('.'))).toEqual(['grouping.fields.1.orderBy']);
  });

  // ==========================================================================
  // [#17360] A padded `field` is REFUSED, not trimmed
  // (objectui#7347 ruling C, decision batch #110 item 5 — refuse at the producer)
  // ==========================================================================
  //
  // The defect: `field` was a bare `z.string()`, so `'  business_unit  '` was
  // valid authored metadata. objectui measured that its projection harvester
  // TRIMS the name for `$select` while three renderers bucket rows by the RAW
  // name (plugin-grid `usableGroupingFields`, plugin-list
  // `ObjectGallery.groupedItems`, plugin-kanban `effectiveSwimlaneField`), so
  // the server answers under `business_unit`, every per-row lookup reads
  // `undefined`, and the view shows ONE `(empty)` group / `Uncategorized` lane
  // holding every record — a wrong answer that reads as a true statement.

  it('refuses a padded grouping field name BY NAME at `grouping.fields[N].field`', () => {
    const result = ListViewSchema.safeParse({
      columns: ['name', 'business_unit'],
      grouping: { fields: [{ field: 'status' }, { field: '  business_unit  ' }] },
    });

    expect(result.success).toBe(false);
    const issues = result.error!.issues;

    // BY NAME: the issue is addressed to the offending element's own `field`
    // key, not to the view or to the array — index 1, the padded one.
    expect(issues.map((i) => i.path.join('.'))).toContain('grouping.fields.1.field');

    // ...and the refusal names the offending spelling, so the author can see
    // the whitespace they cannot see in their editor.
    const issue = issues.find((i) => i.path.join('.') === 'grouping.fields.1.field')!;
    expect(issue.message).toContain('"  business_unit  "');
    expect(issue.message).toContain('grouping.fields[].field');
  });

  it.each([
    ['leading', ' business_unit'],
    ['trailing', 'business_unit '],
    ['both', '  business_unit  '],
    ['a tab', '\tbusiness_unit'],
    ['a newline', 'business_unit\n'],
    ['whitespace only', ' '],
  ])('refuses %s whitespace', (_label, spelling) => {
    expect(GroupingFieldSchema.safeParse({ field: spelling }).success).toBe(false);
  });

  // ⛔ NOT a `.trim()`. A trimming schema would make `'  a  '` and `'a'`
  // silently equivalent — the consumer-tolerance direction AGENTS.md #0.1
  // refuses. This arm is what tells the two designs apart: a trimming schema
  // passes the refusal pins above only by NOT refusing, so it would fail there
  // first; this arm additionally pins that nothing normalises the value on the
  // way through for the names that ARE accepted.
  it('does not trim — an accepted name arrives byte-identical', () => {
    expect(GroupingFieldSchema.parse({ field: 'business_unit' }).field).toBe('business_unit');
    expect(GroupingFieldSchema.safeParse({ field: '  business_unit  ' }).success).toBe(false);
  });

  // ==========================================================================
  // [#17360] The narrowing reddens NO existing grouping fixture in the repo
  // ==========================================================================
  //
  // Every DISTINCT `grouping.fields[].field` spelling harvested from the repo
  // with the TypeScript parser (50 literal occurrences under a `grouping:` key
  // across 19 files; cross-checked against a deliberately over-approximating
  // second pass over 906 shape-exact `{ field, order?, collapsed? }` literals
  // in `packages/**`). Exactly one harvested spelling is refused by this
  // narrowing — `' '` at `view-grouping-query.test.ts:507` — and that one is a
  // NEGATIVE fixture handed straight to `compileListViewGroupQuery` with no
  // Zod parse anywhere on its path, pinning the consumer's own
  // `grouping_field_blank` refusal. It is therefore not a fixture that has to
  // parse, and the producer now refuses it one layer earlier for the same
  // reason. So: zero reddened fixtures, and it is recorded here rather than
  // used as a reason to widen the pattern to fit.
  //
  // `owner.name` is the load-bearing member: a grouping level is authored as a
  // field REFERENCE and a dotted relationship path is an in-tree spelling of
  // one, which is why this key does NOT take the snake_case machine-name
  // grammar (`/^[a-z_][a-z0-9_]*$/`) the rest of `packages/spec` spells inline
  // for object/field/tool NAMES.
  const IN_TREE_GROUPING_FIELD_SPELLINGS = [
    'A7_no_such_field', 'a', 'actor_id', 'b', 'business_unit', 'category',
    'count', 'count_notes', 'department', 'kind', 'namespace', 'object_name',
    'organization_id', 'owner.name', 'priority', 'provider_id', 'status',
    'sum_amount', 'topic', 'user_id',
  ] as const;

  it.each(IN_TREE_GROUPING_FIELD_SPELLINGS)('still parses the in-tree spelling %s', (spelling) => {
    expect(GroupingFieldSchema.safeParse({ field: spelling }).success).toBe(true);
  });

  it('the in-tree enumeration is non-vacuous — lit and dark controls', () => {
    // LIT: the two spellings the harvest is anchored on are actually in the
    // list, so the `it.each` above cannot be passing over an empty table.
    expect(IN_TREE_GROUPING_FIELD_SPELLINGS).toContain('business_unit');
    expect(IN_TREE_GROUPING_FIELD_SPELLINGS).toContain('owner.name');
    expect(IN_TREE_GROUPING_FIELD_SPELLINGS.length).toBeGreaterThan(15);

    // DARK: a spelling the repo does not carry is absent — the list is a
    // harvest, not a wish-list that would pass no matter what was measured.
    expect(IN_TREE_GROUPING_FIELD_SPELLINGS).not.toContain('zz_no_such_grouping_field');

    // And the discriminator: the accepting arm above would pass just as well
    // against the OLD bare `z.string()`, so pin that this schema is genuinely
    // narrower than the one it replaces.
    expect(GroupingFieldSchema.safeParse({ field: ' owner.name' }).success).toBe(false);
  });
});

describe('GalleryConfigSchema', () => {
  it('should accept minimal gallery config', () => {
    const gallery = {};

    const result = GalleryConfigSchema.parse(gallery);
    expect(result.coverFit).toBe('cover');
    expect(result.cardSize).toBe('medium');
  });

  it('should accept full gallery config', () => {
    const gallery = {
      coverField: 'photo',
      coverFit: 'contain' as const,
      cardSize: 'large' as const,
      titleField: 'name',
      visibleFields: ['status', 'category', 'owner'],
    };

    expect(() => GalleryConfigSchema.parse(gallery)).not.toThrow();
  });

  it('should accept all card sizes', () => {
    const sizes = ['small', 'medium', 'large'] as const;

    sizes.forEach(size => {
      expect(() => GalleryConfigSchema.parse({ cardSize: size })).not.toThrow();
    });
  });

  it('should accept all cover fit modes', () => {
    const fits = ['cover', 'contain'] as const;

    fits.forEach(fit => {
      expect(() => GalleryConfigSchema.parse({ coverFit: fit })).not.toThrow();
    });
  });
});

describe('ListMapConfigSchema — the eighth visualization block', () => {
  it('accepts the full documented renderer surface — every key plugin-map reads, no extras', () => {
    // Mirrors objectui's own `ObjectMapConfigSchema` (`@object-ui/types`,
    // imported by `ObjectMap.tsx`): the spec block and the renderer's read set
    // are the same EIGHT keys. `style` was the eighth and was missing here
    // until #18406 — see the pin below, which is this test's own repro.
    const map = {
      latitudeField: 'lat',
      longitudeField: 'lng',
      locationField: 'location',
      titleField: 'title',
      descriptionField: 'address',
      zoom: 12,
      center: [37.7749, -122.4194] as [number, number],
      style: 'https://tiles.example/style.json',
    };

    expect(() => ListMapConfigSchema.parse(map)).not.toThrow();
    // Every key survives the parse — a declaration that silently dropped one
    // would still satisfy `not.toThrow()`.
    expect(ListMapConfigSchema.parse(map)).toEqual(map);
  });

  it('accepts `style` — the card repro that used to fail, and the key the renderer reads', () => {
    // #18406, director decision batch #153 item 4 letter 1. The card's repro
    // verbatim: `getMapConfig` reads `schema.mapStyle || schema.map?.style`
    // (recorded in `packages/spec/liveness/view.json`, row `list.map`) and
    // objectui's `ObjectMapConfigSchema` declares `style`, so this strict block
    // refusing it meant a map style could not be declared through the spec's
    // list-view face at all.
    expect(ListMapConfigSchema.safeParse({ style: 'https://tiles.example/style.json' }).success).toBe(true);
    // A style URL alone is enough — the key is independent of the coordinate
    // binding, exactly as it is on the renderer's own schema.
    expect(ListMapConfigSchema.parse({ style: 'https://tiles.example/style.json' }))
      .toEqual({ style: 'https://tiles.example/style.json' });
    // Still a string, and still NOT the node-level inline CSS record: the
    // object form `BaseSchema.style` takes is refused here.
    expect(ListMapConfigSchema.safeParse({ style: { color: 'red' } }).success).toBe(false);
    // And the neighbouring misspelling stays loud — `style` did not open the block.
    expect(ListMapConfigSchema.safeParse({ styl: 'https://tiles.example/style.json' }).success).toBe(false);
    expect(ListMapConfigSchema.safeParse({ mapStyle: 'https://tiles.example/style.json' }).success).toBe(false);
  });

  it('accepts the showcase task shape — the exact declaration this block exists to make legal', () => {
    // showcase_task has `title`, not `name`; before this block existed the
    // renderer default left every marker title undefined and there was no
    // spec-legal way to say otherwise.
    const map = { titleField: 'title', locationField: 'location' };

    expect(() => ListMapConfigSchema.parse(map)).not.toThrow();
  });

  it('accepts an empty config — every key is optional and none carries a default', () => {
    // No defaults on purpose: objectui#5000 ruled "declared camera wins, no
    // declaration → fit the camera to the queried records". A spec-side
    // default zoom/center would read as a declared camera and defeat the fit.
    const parsed = ListMapConfigSchema.parse({});
    expect(parsed).toEqual({});
  });

  it('refuses an unknown key with the prescription — surface name, offending key, suggestion, history', () => {
    const res = ListMapConfigSchema.safeParse({ titleFeld: 'title' });
    expect(res.success).toBe(false);
    const unknown = res.error!.issues.find((i) => i.code === 'unrecognized_keys');
    expect(unknown).toBeDefined();
    const m = unknown!.message;
    expect(m.startsWith('Unrecognized key(s) on this map configuration: `titleFeld`.')).toBe(true);
    expect(m).toContain('`titleField`');
    expect(m.endsWith(
      'Until these shapes were closed an unknown key was dropped silently — the view still '
      + 'rendered, without whatever the key was meant to configure.',
    )).toBe(true);
  });

  it('refuses an out-of-range zoom — the documented renderer range is 1-20', () => {
    expect(ListMapConfigSchema.safeParse({ zoom: 0 }).success).toBe(false);
    expect(ListMapConfigSchema.safeParse({ zoom: 25 }).success).toBe(false);
    expect(ListMapConfigSchema.safeParse({ zoom: 1 }).success).toBe(true);
    expect(ListMapConfigSchema.safeParse({ zoom: 20 }).success).toBe(true);
  });

  it('refuses a center that is not a [latitude, longitude] pair', () => {
    expect(ListMapConfigSchema.safeParse({ center: [1, 2, 3] }).success).toBe(false);
    expect(ListMapConfigSchema.safeParse({ center: [1] }).success).toBe(false);
    expect(ListMapConfigSchema.safeParse({ center: '37.7,-122.4' }).success).toBe(false);
    expect(ListMapConfigSchema.safeParse({ center: [37.7749, -122.4194] }).success).toBe(true);
  });

  it('is declarable on a map list view — the gap this block closes', () => {
    const view = {
      label: 'Work Locations (Map)',
      type: 'map' as const,
      columns: ['title', 'location', 'assignee'],
      map: { titleField: 'title', locationField: 'location' },
    };

    const parsed = ListViewSchema.parse(view);
    expect(parsed.map?.titleField).toBe('title');
    expect(parsed.map?.locationField).toBe('location');
  });

  it('stays strict when nested in a list view — an unknown key inside `map` is still refused', () => {
    const res = ListViewSchema.safeParse({
      type: 'map',
      columns: ['title'],
      map: { titelField: 'title' },
    });
    expect(res.success).toBe(false);
    const unknown = res.error!.issues.find((i) => i.code === 'unrecognized_keys');
    expect(unknown).toBeDefined();
    expect(unknown!.message.startsWith('Unrecognized key(s) on this map configuration: `titelField`.')).toBe(true);
  });
});

describe('TimelineConfigSchema', () => {
  it('should accept minimal timeline config', () => {
    const timeline = {
      startDateField: 'start_date',
      titleField: 'name',
    };

    const result = TimelineConfigSchema.parse(timeline);
    expect(result.scale).toBe('week');
  });

  it('should accept full timeline config', () => {
    const timeline = {
      startDateField: 'start_date',
      endDateField: 'end_date',
      titleField: 'project_name',
      groupByField: 'team',
      colorField: 'priority',
      scale: 'month' as const,
    };

    expect(() => TimelineConfigSchema.parse(timeline)).not.toThrow();
  });

  it('should accept all scale options', () => {
    const scales = ['hour', 'day', 'week', 'month', 'quarter', 'year'] as const;

    scales.forEach(scale => {
      expect(() => TimelineConfigSchema.parse({
        startDateField: 'start_date',
        titleField: 'name',
        scale,
      })).not.toThrow();
    });
  });

  it('should require startDateField and titleField', () => {
    expect(() => TimelineConfigSchema.parse({})).toThrow();
    expect(() => TimelineConfigSchema.parse({ startDateField: 'start' })).toThrow();
    expect(() => TimelineConfigSchema.parse({ titleField: 'name' })).toThrow();
  });
});

// ============================================================================
// [#17499] `groupByField` refuses a padded field name — kanban / gantt / timeline
// ============================================================================
//
// The sibling axis of #17360 / PR #17498 (`grouping.fields[].field`, landed as
// `f8e5790593`), which scoped this one out by name. All three keys were bare
// `z.string()`, so `' stage'` was valid authored metadata handed to a consumer
// that looks the name up on every row: objectui (`dda8f3815`) resolves the
// kanban lane as `groupByField || groupField || detectStatusField(objectDef)`
// and buckets cards by `card[laneField]`; `ObjectGantt`'s `groupByAccessor`
// splits the name on `.` and walks the backing record. The server answers
// under the unpadded name, so the padded spelling reads `undefined` on every
// row and the board shows one `Uncategorized` lane / the gantt and timeline
// one ungrouped bucket holding every record — a wrong answer that reads as a
// true statement about the data.
//
// `KanbanConfigSchema.groupByField` is the site that makes this its own card:
// it is REQUIRED, so the padded value cannot be withdrawn by omitting the key.
describe('groupByField — a padded field name is refused', () => {
  /**
   * Per schema: the minimal valid block MINUS `groupByField`, and the sibling
   * `z.string()` keys on that same schema the DARK control probes.
   */
  const SCHEMAS: Array<[string, z.ZodTypeAny, Record<string, unknown>, string[]]> = [
    ['kanban', KanbanConfigSchema as unknown as z.ZodTypeAny,
      { columns: ['name'] }, ['summarizeField', 'titleField']],
    ['gantt', GanttConfigSchema as unknown as z.ZodTypeAny,
      { startDateField: 'starts_at', endDateField: 'ends_at', titleField: 'name' },
      ['startDateField', 'endDateField', 'titleField', 'progressField']],
    ['timeline', TimelineConfigSchema as unknown as z.ZodTypeAny,
      { startDateField: 'starts_at', titleField: 'name' },
      ['startDateField', 'titleField', 'endDateField', 'colorField']],
  ];

  const PADDED: Array<[string, string]> = [
    ['leading', ' stage'],
    ['trailing', 'stage '],
    ['both', '  stage  '],
    ['a tab', '\tstage'],
    ['a newline', 'stage\n'],
    ['whitespace only', ' '],
  ];

  // Every DISTINCT `groupByField` spelling this repo carries, harvested from
  // every `.ts` / `.tsx` / `.mdx` / `.json` / `.mjs` outside `node_modules`
  // (14 distinct literals; `'warning'` / `'error'` are severity-map VALUES in
  // `packages/lint` and `'<select_or_status_field>'` is prose inside a
  // completeness hint, so neither is an authored name and neither is listed).
  // `owner.name` is the load-bearing member: these keys hold a field
  // REFERENCE, and a dotted relationship path is an in-tree spelling of one —
  // which is why this is NOT the snake_case machine-name grammar
  // `/^[a-z_][a-z0-9_]*$/` (`owner.name` measured `false` against it, while
  // `packages/lint`'s `validate-list-view-field-refs.test.ts` carries
  // `kanban: { groupByField: 'owner.name' }` in a case asserting no findings).
  const IN_TREE_GROUP_BY_FIELD_SPELLINGS = [
    'status', 'stage', 'team', 'workshop', 'due_date', 'owner', 'owner.name',
    'business_unit', 'A9_no_such_field', 'statuss', 'zzzzzzzzzzzzzzzz',
  ];

  describe.each(SCHEMAS)('%s.groupByField', (view, schema, rest, siblings) => {
    it.each(PADDED)('refuses %s whitespace', (_label, spelling) => {
      expect(schema.safeParse({ ...rest, groupByField: spelling }).success).toBe(false);
    });

    it('addresses the refusal to `groupByField` BY NAME and quotes the spelling', () => {
      const result = schema.safeParse({ ...rest, groupByField: ' stage' });
      expect(result.success).toBe(false);

      const issue = result.error!.issues.find((i) => i.path.join('.') === 'groupByField');
      expect(issue).toBeDefined();
      // The whitespace an author cannot see in an editor is visible here...
      expect(issue!.message).toContain('" stage"');
      // ...next to the name to write instead, and the key that is wrong.
      expect(issue!.message).toContain('Write "stage".');
      expect(issue!.message).toContain(`\`${view}.groupByField\``);
    });

    // ⛔ NOT a `.trim()`. A trimming schema would make `' stage'` and `'stage'`
    // silently equivalent — the consumer-tolerance direction AGENTS.md #0.1
    // refuses, and on the REQUIRED kanban key the author cannot withdraw the
    // value instead. This arm is what tells the two designs apart: it pins
    // that an accepted name arrives byte-identical, so a schema that
    // normalised on the way through would fail here even though it would also
    // stop the silent miss.
    it('does not trim — an accepted name arrives byte-identical', () => {
      const parsed = schema.parse({ ...rest, groupByField: 'stage' }) as { groupByField?: string };
      expect(parsed.groupByField).toBe('stage');
    });

    // LIT — the narrowing must not over-reach: every in-tree spelling is still
    // accepted, on all three schemas.
    it.each(IN_TREE_GROUP_BY_FIELD_SPELLINGS)('still accepts the in-tree spelling %s', (spelling) => {
      expect(schema.safeParse({ ...rest, groupByField: spelling }).success).toBe(true);
    });

    // DARK — must read 0. The narrowing lands on `groupByField` and on nothing
    // else: every sibling `z.string()` key on the SAME schema still accepts a
    // padded value. A leak into a neighbour shows up here as a refusal.
    it('leaves every sibling string key on the same schema untouched', () => {
      expect(siblings.length).toBeGreaterThan(0); // non-vacuous: the table is populated

      for (const key of siblings) {
        const probe = { ...rest, groupByField: 'stage', [key]: ' padded_sibling ' };
        expect(schema.safeParse(probe).success).toBe(true);
      }
    });
  });

  // The kanban key is REQUIRED — the difference from the precedent that earns
  // this card. Omitting it is refused for absence (as before); supplying it
  // padded is refused for the padding (new). Both doors, one call shape.
  it('kanban.groupByField is required AND non-padded — both doors refuse', () => {
    expect(KanbanConfigSchema.safeParse({ columns: ['name'] }).success).toBe(false);
    expect(KanbanConfigSchema.safeParse({ columns: ['name'], groupByField: ' stage' }).success).toBe(false);
    expect(KanbanConfigSchema.safeParse({ columns: ['name'], groupByField: 'stage' }).success).toBe(true);
  });

  // The refusal survives nesting: a padded name inside a whole list view is
  // addressed to the block's own key, not to the view.
  it('refuses a padded name through ListViewSchema, addressed to `kanban.groupByField`', () => {
    const result = ListViewSchema.safeParse({
      type: 'kanban',
      columns: ['name'],
      kanban: { groupByField: ' stage', columns: ['name'] },
    });

    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path.join('.'))).toContain('kanban.groupByField');
  });

  // The empty string is deliberately NOT narrowed here — the precedent decided
  // that for the sibling axis and nothing about these three keys changes it.
  // Widening the pattern to catch `''` would be a second, undeclared narrowing
  // riding on this card.
  it('still accepts the empty string — this card narrows padding only', () => {
    expect(KanbanConfigSchema.safeParse({ columns: ['name'], groupByField: '' }).success).toBe(true);
  });

  // The whole block is a reading only if this schema is genuinely NARROWER
  // than the one it replaces: every accepting arm above would pass just as
  // well against the old bare `z.string()`.
  it('is a narrowing — the discriminator the old schema would fail', () => {
    expect(z.string().safeParse(' stage').success).toBe(true);
    expect(KanbanConfigSchema.safeParse({ columns: ['name'], groupByField: ' stage' }).success).toBe(false);
  });
});

describe('ViewSharingSchema', () => {
  // [#29037] `type` is retired (ADR-0049): the block carries `lockedBy` only,
  // and parsing an empty block no longer writes an ownership type.
  it('emits no ownership type for an empty block', () => {
    const result = ViewSharingSchema.parse({});
    expect(result).toEqual({});
  });

  it('should accept a lock', () => {
    expect(ViewSharingSchema.parse({ lockedBy: 'admin_user' })).toEqual({ lockedBy: 'admin_user' });
  });
});

describe('RowColorConfigSchema', () => {
  it('should accept minimal row color config', () => {
    const rowColor = { field: 'status' };

    expect(() => RowColorConfigSchema.parse(rowColor)).not.toThrow();
  });

  it('should accept row color config with color map', () => {
    const rowColor = {
      field: 'priority',
      colors: {
        high: '#ff0000',
        medium: '#ffaa00',
        low: '#00cc00',
      },
    };

    // ⚠️ #18791 — this ASSERTION is correct and is deliberately left alone: the
    // accept set really is `z.record(z.string(), z.string())`, and hexes really
    // do parse. What is wrong is believing a parse means a colour. None of
    // these three values resolves — objectui `useRowColor.ts`'s `colorToClass`
    // returns `undefined` for every one of them — so this map parses,
    // publishes, and paints nothing. The schema is not the enforcement point
    // for that; the author-time diagnostic
    // `view/row-color-unresolvable-value` (`kernel/functional-completeness.ts`)
    // is, and it reports exactly this fixture.
    expect(() => RowColorConfigSchema.parse(rowColor)).not.toThrow();
  });

  it('should require field', () => {
    expect(() => RowColorConfigSchema.parse({})).toThrow();
  });

  // #18791 — the describe read `Map of field value to color (hex/token)`, and a
  // hex is the one spelling the only renderer cannot resolve. The schema told
  // an author to write the value that silently does nothing; the diagnostic
  // that would have caught it checks presence only, so the hex map turned it
  // GREEN. This pins the two properties that made the old sentence a trap,
  // rather than the wording that replaced it.
  it('⛔ the `colors` describe never offers a hex — it names what actually resolves', () => {
    const description = (RowColorConfigSchema as unknown as {
      shape: { colors: { description?: string } };
    }).shape.colors.description ?? '';

    // ⛔ The trap literal, verbatim from the sentence this replaced.
    expect(description).not.toContain('hex/token');
    // ⚠️ `token` went with it. Read as the renderer's colour NAMES it was still
    // standing beside hex as an equal alternative, and putting a bad option
    // first is as harmful as offering only the bad option.
    expect(description).not.toMatch(/\btokens?\b/i);

    // ⭐ The property, not the wording: hex must still be NAMED — an author who
    // comes here asking "can I paste the option colours in?" has to find the
    // answer — but only ever in the same sentence as the consequence. Deleting
    // the word would pass a bare `not.toMatch(/hex/)` and leave that reader
    // with nothing, which is how the old sentence got written in the first
    // place.
    expect(description, 'the describe answers the hex question nowhere').toMatch(/hex/i);
    for (const sentence of description.split('. ')) {
      if (/hex/i.test(sentence)) expect(sentence).toContain('colours no row');
    }

    // And it names a spelling that DOES reach a class, plus the rule that
    // reports the ones that do not.
    expect(description).toContain('bg-red-200');
    expect(description).toContain('view/row-color-unresolvable-value');
  });
});

describe('ListColumnSchema pinned and summary', () => {
  it('should accept pinned column', () => {
    const column: ListColumn = {
      field: 'name',
      pinned: 'left',
    };

    expect(() => ListColumnSchema.parse(column)).not.toThrow();
  });

  it('should accept right-pinned column', () => {
    const column: ListColumn = {
      field: 'actions',
      pinned: 'right',
    };

    expect(() => ListColumnSchema.parse(column)).not.toThrow();
  });

  it('should accept column with summary', () => {
    const column: ListColumn = {
      field: 'amount',
      summary: 'sum',
    };

    expect(() => ListColumnSchema.parse(column)).not.toThrow();
  });

  it('should accept column with pinned and summary', () => {
    const column: ListColumn = {
      field: 'revenue',
      pinned: 'left',
      summary: 'avg',
      align: 'right',
      type: 'currency',
    };

    expect(() => ListColumnSchema.parse(column)).not.toThrow();
  });

  it('should reject invalid pinned value', () => {
    const column = {
      field: 'test_field',
      pinned: 'top',
    };

    expect(() => ListColumnSchema.parse(column)).toThrow();
  });
});

describe('ListColumnSchema summary object form and prefix — spec-owned, no longer an objectui-local extension', () => {
  it('should accept the { type, field } summary form aggregating another field', () => {
    const column: ListColumn = {
      field: 'amount',
      summary: { type: 'sum', field: 'amount_in_base_currency' },
    };

    expect(ListColumnSchema.parse(column)).toMatchObject({
      summary: { type: 'sum', field: 'amount_in_base_currency' },
    });
  });

  it('should accept the object form without a field override', () => {
    expect(() => ListColumnSchema.parse({ field: 'amount', summary: { type: 'avg' } })).not.toThrow();
  });

  it('should share one aggregation vocabulary across both summary forms', () => {
    for (const fn of ColumnSummarySchema.options) {
      expect(() => ListColumnSchema.parse({ field: 'amount', summary: fn })).not.toThrow();
      expect(() => ListColumnSchema.parse({ field: 'amount', summary: { type: fn } })).not.toThrow();
    }
  });

  it('should reject an unknown aggregation in either form', () => {
    expect(() => ListColumnSchema.parse({ field: 'amount', summary: 'median' })).toThrow();
    expect(() => ListColumnSchema.parse({ field: 'amount', summary: { type: 'median' } })).toThrow();
  });

  it('should accept a compound-cell prefix and default its render type to text', () => {
    expect(ListColumnSchema.parse({ field: 'name', prefix: { field: 'status' } })).toMatchObject({
      prefix: { field: 'status', type: 'text' },
    });
  });

  it('should accept a badge prefix', () => {
    const column: ListColumn = {
      field: 'name',
      prefix: { field: 'status', type: 'badge' },
    };

    expect(() => ListColumnSchema.parse(column)).not.toThrow();
  });

  it('should reject a prefix with no field or an unknown render type', () => {
    expect(() => ListColumnSchema.parse({ field: 'name', prefix: {} })).toThrow();
    expect(() => ListColumnSchema.parse({ field: 'name', prefix: { field: 'status', type: 'chip' } })).toThrow();
  });
});

describe('Airtable-style ListView enhancements', () => {
  it('should accept list view with row height', () => {
    const listView: ListView = {
      columns: ['name', 'status'],
      rowHeight: 'compact',
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept list view with grouping', () => {
    const listView: ListView = {
      columns: ['name', 'status', 'department'],
      grouping: {
        fields: [
          { field: 'department', order: 'asc' },
          { field: 'status', order: 'desc', collapsed: true },
        ],
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept list view with row color', () => {
    const listView: ListView = {
      columns: ['name', 'priority'],
      // #18791 — colour NAMES, not hexes. The assertion below only says the
      // shape parses, and a hex parses just as well; what changed is that a
      // fixture is read as an example, and this corpus was demonstrating the
      // one spelling `colorToClass` resolves to `undefined`. The deliberate
      // "a hex does parse" pin is kept, once, in `RowColorConfigSchema` above.
      rowColor: {
        field: 'priority',
        colors: {
          critical: 'red',
          high: 'orange',
          medium: 'amber',
          low: 'green',
        },
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept list view with hidden fields and field order', () => {
    const listView: ListView = {
      columns: ['name', 'status', 'owner'],
      hiddenFields: ['internal_notes', 'system_id'],
      fieldOrder: ['name', 'status', 'owner', 'created_at'],
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept list view with description and sharing', () => {
    const listView: ListView = {
      name: 'my_pipeline',
      label: 'My Pipeline',
      columns: ['name', 'stage'],
      description: 'Pipeline view for tracking deals',
      sharing: {
        lockedBy: 'admin',
      },
    };

    expect(() => ListViewSchema.parse(listView)).not.toThrow();
  });

  it('should accept gallery view with gallery config', () => {
    const galleryView: ListView = {
      type: 'gallery',
      columns: ['name', 'photo', 'category'],
      gallery: {
        coverField: 'photo',
        coverFit: 'cover',
        cardSize: 'large',
        titleField: 'name',
        visibleFields: ['category', 'price'],
      },
    };

    expect(() => ListViewSchema.parse(galleryView)).not.toThrow();
  });

  it('should accept timeline view with timeline config', () => {
    const timelineView: ListView = {
      type: 'timeline',
      columns: ['name', 'start_date', 'end_date', 'team'],
      timeline: {
        startDateField: 'start_date',
        endDateField: 'end_date',
        titleField: 'name',
        groupByField: 'team',
        colorField: 'status',
        scale: 'month',
      },
    };

    expect(() => ListViewSchema.parse(timelineView)).not.toThrow();
  });

  it('should accept full Airtable-style grid view', () => {
    const airtableView: ListView = {
      name: 'project_tracker',
      label: 'Project Tracker',
      description: 'Main project tracking view with all features',
      type: 'grid',
      columns: [
        { field: 'project_name', pinned: 'left', sortable: true, width: 250 },
        { field: 'status', width: 120, summary: 'count_unique' },
        { field: 'priority', width: 100 },
        { field: 'budget', align: 'right', type: 'currency', summary: 'sum' },
        { field: 'completion', align: 'right', type: 'percent', summary: 'avg' },
      ],
      filter: [{ field: 'archived', operator: 'equals', value: false }],
      sort: [{ field: 'priority', order: 'asc' }],
      grouping: {
        fields: [
          { field: 'department', order: 'asc' },
        ],
      },
      rowHeight: 'medium',
      // #18791 — colour NAMES: this is the "realistic, fully-loaded view"
      // fixture, so it is the one most likely to be copied as a template.
      rowColor: {
        field: 'status',
        colors: {
          on_track: 'emerald',
          at_risk: 'amber',
          blocked: 'red',
        },
      },
      hiddenFields: ['internal_id', 'sys_updated_at'],
      fieldOrder: ['project_name', 'status', 'priority', 'budget', 'completion', 'department'],
      sharing: {
        lockedBy: 'admin',
      },
      resizable: true,
      selection: { type: 'multiple' },
      pagination: { pageSize: 50, pageSizeOptions: [25, 50, 100] },
      inlineEdit: true,
      exportOptions: ['csv', 'xlsx'],
    };

    expect(() => ListViewSchema.parse(airtableView)).not.toThrow();
  });

  // [ADR-0159 D7] Accepted whole until protocol 19; a view holds lists only now.
  it('accepts the lists of complete Airtable-style View container with multiple view types and refuses its view-held form (protocol 19)', () => {
    const views: OldShapeView = {
      list: {
        type: 'grid',
        columns: [
          { field: 'name', pinned: 'left', sortable: true },
          { field: 'status', summary: 'count' },
          { field: 'amount', summary: 'sum', align: 'right' },
        ],
        rowHeight: 'short',
        grouping: {
          fields: [{ field: 'category' }],
        },
      },
      listViews: {
        kanban: {
          type: 'kanban',
          columns: ['name', 'amount', 'owner'],
          kanban: {
            groupByField: 'stage',
            summarizeField: 'amount',
            columns: ['name', 'owner', 'close_date'],
          },
          sharing: { lockedBy: 'admin' },
        },
        gallery: {
          type: 'gallery',
          columns: ['name', 'photo', 'price'],
          gallery: {
            coverField: 'photo',
            cardSize: 'medium',
            titleField: 'name',
            visibleFields: ['price', 'category'],
          },
          rowHeight: 'tall',
        },
        timeline: {
          type: 'timeline',
          columns: ['name', 'start_date', 'end_date'],
          timeline: {
            startDateField: 'start_date',
            endDateField: 'end_date',
            titleField: 'name',
            scale: 'week',
          },
        },
        calendar: {
          type: 'calendar',
          columns: ['subject', 'date'],
          calendar: {
            startDateField: 'date',
            titleField: 'subject',
          },
        },
      },
      form: {
        type: 'simple',
        sections: [{ fields: ['name', 'status', 'amount'] }],
      },
    };

    expectListsParseAndFormsRefused(views);
  });
});

// ============================================================================
// Protocol Improvement Tests: FormView defaultSort
// ============================================================================

describe('FormViewSchema — retired defaultSort (audit close-out: nothing read it)', () => {
  // The ≤16.x kit aged out on #25767: `defaultSort` is a strict unknown key
  // whose refusal names the upgrade guide; the audit close-out prescription
  // lives in the release that carried it.
  it('refuses the retired `defaultSort` as a strict unknown key, pointing at the upgrade guide (#25767)', () => {
    let message = '';
    try {
      FormViewSchema.parse({
        type: 'simple', sections: [{ fields: ['name'] }],
        defaultSort: [{ field: 'created_at', order: 'desc' }],
      });
    } catch (e) { message = String((e as Error).message); }
    expect(message).toMatch(/Unrecognized key\(s\) on this form view: `defaultSort`/);
    expect(message).toContain('https://objectstack.ai/docs/protocol-upgrade');
    expect(message).not.toMatch(/audit close-out/);
  });
  it('a form without it still parses', () => {
    expect(() => FormViewSchema.parse({ type: 'simple', sections: [{ fields: ['name'] }] })).not.toThrow();
  });
});

describe('FormViewSchema - buttons & defaults', () => {
  it('should accept structured button config with visibility and labels', () => {
    const result = FormViewSchema.parse({
      type: 'simple',
      sections: [{ fields: ['name'] }],
      buttons: {
        submit: { show: true, label: 'Save' },
        cancel: { show: true, label: 'Discard' },
      },
    });
    expect(result.buttons?.submit).toEqual({ show: true, label: 'Save' });
    expect(result.buttons?.cancel).toEqual({ show: true, label: 'Discard' });
  });

  it('refuses `buttons.reset` — a retiredKey() tombstone (#27153): no form drew a reset button', () => {
    const r = FormViewSchema.safeParse({
      type: 'simple',
      sections: [{ fields: ['name'] }],
      buttons: { submit: { show: true }, reset: { show: false } },
    });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join('.'))).toEqual(['buttons.reset']);
    expect(r.error!.issues[0]!.message).toMatch(/buttons\.reset.*was removed.*Delete the key/s);
  });

  it('should accept a partial buttons block (each button optional)', () => {
    const result = FormViewSchema.parse({
      type: 'simple',
      sections: [{ fields: ['name'] }],
      buttons: { submit: { label: 'Create' } },
    });
    expect(result.buttons?.submit?.label).toBe('Create');
    expect(result.buttons?.cancel).toBeUndefined();
  });

  it('should reject unknown keys inside buttons (strict leaf, ADR-0089 D3a)', () => {
    expect(() => FormViewSchema.parse({
      type: 'simple',
      buttons: { submit: { text: 'Save' } }, // legacy `submitText`-style key
    })).toThrow();
    expect(() => FormViewSchema.parse({
      type: 'simple',
      buttons: { showSubmit: true }, // flat renderer-invented key
    })).toThrow();
  });

  it('should accept defaults as a field-name → value record', () => {
    const result = FormViewSchema.parse({
      type: 'simple',
      sections: [{ fields: ['name', 'status', 'priority'] }],
      defaults: { status: 'open', priority: 3, tags: ['a', 'b'] },
    });
    expect(result.defaults).toEqual({ status: 'open', priority: 3, tags: ['a', 'b'] });
  });

  it('should accept form view without buttons/defaults (optional)', () => {
    const result = FormViewSchema.parse({ type: 'simple' });
    expect(result.buttons).toBeUndefined();
    expect(result.defaults).toBeUndefined();
  });

  it('marks both keys live now the ObjectForm renderer folds them', () => {
    const shape = (FormViewSchema as unknown as z.ZodObject<z.ZodRawShape>).shape;
    for (const key of ['buttons', 'defaults'] as const) {
      // The renderer wiring landed (objectui ObjectForm foldFormButtons), so the
      // ADR-0078 escape-hatch marker must be gone — the spec liveness gate keys
      // `experimental` off this exact substring.
      expect(shape[key].description, `${key} .describe()`).not.toMatch(/EXPERIMENTAL — NOT ENFORCED/);
    }
  });
});

describe('defineView', () => {
  it('should return a parsed view with list config', () => {
    const result = defineView({
      list: {
        type: 'grid',
        columns: ['name', 'status'],
      },
    });
    expect(result.list).toBeDefined();
    expect(result.list?.type).toBe('grid');
    expect(result.list?.columns).toEqual(['name', 'status']);
  });

  // [ADR-0159 D7] defineView returned a parsed `form` until protocol 19; it
  // refuses the key now, with the D7 prescription naming `forms:`.
  it('refuses a view with form config (protocol 19)', () => {
    expect(() => defineView({
      form: {
        type: 'simple',
        sections: [{ fields: ['name', 'email'] }],
      },
    } as never)).toThrow(/`view\.form` was removed in @objectstack\/spec 19\.0\.0 \(ADR-0159 D7\)/);
  });

  it('refuses a view with list and form, and returns the list alone (protocol 19)', () => {
    expect(() => defineView({
      list: { type: 'kanban', columns: ['name'] },
      form: { type: 'tabbed', sections: [{ fields: ['name'] }] },
    } as never)).toThrow(/`view\.form` was removed/);
    const result = defineView({ list: { type: 'kanban', columns: ['name'] } });
    expect(result.list?.type).toBe('kanban');
  });

  it('should accept named list views', () => {
    const result = defineView({
      list: { type: 'grid', columns: ['name'] },
      listViews: {
        active: { type: 'grid', columns: ['name', 'status'] },
      },
    });
    expect(result.listViews?.active).toBeDefined();
  });

  it('should throw on invalid view config', () => {
    expect(() => defineView({
      list: { type: 'invalid_type' as 'grid', columns: ['name'] },
    })).toThrow();
  });

  it('should throw on an empty container (zero views)', () => {
    expect(() => defineView({})).toThrow(/defines no views/);
  });

  it('should throw on a flat list view, now at the PARSE and so at both doors', () => {
    // The `defineView` guard was written because `ViewSchema` stripped unknown
    // top-level keys, so a flat view parsed to an empty container. Like every
    // other bespoke guard this campaign has found, it covered ONE door —
    // `defineView` — while the metadata door (Studio, the API, an agent) got the
    // empty container in silence.
    //
    // Closing the shape (#4001) moves the rejection into the parse, so it reaches
    // both, and it carries the wrap instruction rather than only the symptom.
    // Assert the prescription, not which layer produced it.
    expect(() => defineView({
      name: 'all_tasks',
      label: 'All Tasks',
      type: 'grid',
      columns: ['name', 'status'],
    } as never)).toThrow(/belongs to a single VIEW, not to the container/);
  });

  it('still throws on an EMPTY container — the case strict cannot see', () => {
    // `defineView({})` has no unknown keys, so the parse is happy and zero views
    // register. That is why the guard stays rather than retiring with the
    // stripping it was written to work around.
    expect(() => defineView({} as never)).toThrow(/defines no views/);
  });
});

// ---------------------------------------------------------------------------
// Phase C: FormViewSchema public sharing
// ---------------------------------------------------------------------------
describe('FormViewSchema sharing', () => {
  it('should accept form with sharing config', () => {
    const form = FormViewSchema.parse({
      type: 'simple',
      sections: [{ fields: ['name', 'email'] }],
      sharing: {
        enabled: true,
        publicLink: 'https://app.example.com/form/contact',
        allowAnonymous: true,
      },
    });

    expect(form.sharing?.enabled).toBe(true);
    expect(form.sharing?.allowAnonymous).toBe(true);
  });

  it('should accept form with sharing expiration', () => {
    const form = FormViewSchema.parse({
      type: 'simple',
      sections: [{ fields: ['name'] }],
      sharing: {
        enabled: true,
        expiresAt: '2027-12-31T23:59:59Z',
      },
    });

    expect(form.sharing?.expiresAt).toBe('2027-12-31T23:59:59Z');
  });

  it('refuses a form sharing password at the form view door (ADR-0049 retirement)', () => {
    const result = FormViewSchema.safeParse({
      type: 'simple',
      sections: [{ fields: ['name'] }],
      sharing: { enabled: true, password: 'formpass' },
    });
    expect(result.success).toBe(false);
    expect(result.success ? '' : result.error.issues.map((i) => i.message).join('\n')).toMatch(
      /`sharing\.password` was removed/,
    );
  });

  it('should accept form without sharing (backward compatibility)', () => {
    const form = FormViewSchema.parse({
      type: 'simple',
      sections: [{ fields: ['name'] }],
    });

    expect(form.sharing).toBeUndefined();
  });
});

// ============================================================================
// Airtable Interface Parity — New schemas
// ============================================================================

describe('VisualizationTypeSchema', () => {
  it('should accept all visualization types', () => {
    const types = ['grid', 'kanban', 'gallery', 'calendar', 'timeline', 'gantt', 'map'] as const;

    types.forEach(type => {
      expect(() => VisualizationTypeSchema.parse(type)).not.toThrow();
    });
  });

  it('should reject invalid visualization type', () => {
    expect(() => VisualizationTypeSchema.parse('spreadsheet')).toThrow();
  });
});

describe('UserActionsConfigSchema', () => {
  it('should apply default values', () => {
    const config = UserActionsConfigSchema.parse({});
    expect(config.sort).toBe(true);
    expect(config.search).toBe(true);
    expect(config.filter).toBe(true);
    expect(config.refresh).toBe(true);
    expect(config.rowHeight).toBe(true);
    expect(config.group).toBe(true);
    expect(config.addRecordForm).toBe(false);
    expect(config.editInline).toBe(true);
    expect(config.hideFields).toBe(true);
    expect(config.rowColor).toBe(false);
    expect(config.buttons).toBeUndefined();
  });

  // Maintainer ruling 2026-10-10 (the v18 line): 「乙 v18 把 spec 默认翻成 true,
  // editInline: false 变成关法。」 A list view is editable in place by default,
  // under the permission gate that already exists; `editInline: false` is the
  // opt-out. The rule of objectui#5144 (one vocabulary, the `inlineEdit` fold,
  // declared = enforced) stands — only the default's value moves.
  describe('editInline defaults ON (maintainer ruling, protocol 18)', () => {
    it('an absent key parses to true', () => {
      expect(UserActionsConfigSchema.parse({}).editInline).toBe(true);
      const view = ListViewSchema.parse({
        name: 'audit_log',
        label: 'Audit Log',
        columns: [{ field: 'name' }],
        userActions: {},
      });
      expect(view.userActions?.editInline).toBe(true);
    });

    it('an explicit false stays false — the opt-out the ruling names', () => {
      expect(UserActionsConfigSchema.parse({ editInline: false }).editInline).toBe(false);
      const view = ListViewSchema.parse({
        name: 'audit_log',
        label: 'Audit Log',
        columns: [{ field: 'name' }],
        userActions: { editInline: false },
      });
      expect(view.userActions?.editInline).toBe(false);
    });

    it('an explicit true still parses to true', () => {
      expect(UserActionsConfigSchema.parse({ editInline: true }).editInline).toBe(true);
    });

    // The fold (`inlineEdit` → `userActions.editInline`, an explicit `editInline`
    // winning) lives in the renderer, not here: the spec keeps both spellings
    // as declared, so this pins the inputs the fold reads are unchanged — the
    // view-level `inlineEdit` is still optional with no default of its own, and
    // it does not materialise a `userActions` block.
    it('the view-level `inlineEdit: true` still parses as before, beside the new default', () => {
      const view = ListViewSchema.parse({
        name: 'tasks',
        label: 'Tasks',
        columns: [{ field: 'name' }],
        inlineEdit: true,
      });
      expect(view.inlineEdit).toBe(true);
      expect(view.userActions).toBeUndefined();
      const silent = ListViewSchema.parse({
        name: 'tasks',
        label: 'Tasks',
        columns: [{ field: 'name' }],
      });
      expect(silent.inlineEdit).toBeUndefined();
    });
  });

  // Maintainer ruling on #28912: 「Fable 评估（核对后） 同意立卡」, confirmed on
  // the card 「#28911 和 #28912 都保留，按卡上写的做。」 A reader can hide and
  // show the view's columns by default; `hideFields: false` is the opt-out.
  // The old OFF default was copied from the renderer's legacy `=== true` read;
  // the renderer now reads `ua?.hideFields !== false`, so the two agree again.
  describe('hideFields defaults ON (maintainer ruling)', () => {
    it('an absent key parses to true', () => {
      expect(UserActionsConfigSchema.parse({}).hideFields).toBe(true);
      const view = ListViewSchema.parse({
        name: 'accounts',
        label: 'Accounts',
        columns: [{ field: 'name' }],
        userActions: {},
      });
      expect(view.userActions?.hideFields).toBe(true);
    });

    it('an explicit false stays false — the opt-out', () => {
      expect(UserActionsConfigSchema.parse({ hideFields: false }).hideFields).toBe(false);
      const view = ListViewSchema.parse({
        name: 'accounts',
        label: 'Accounts',
        columns: [{ field: 'name' }],
        userActions: { hideFields: false },
      });
      expect(view.userActions?.hideFields).toBe(false);
    });

    it('a view with no `userActions` block still materialises none', () => {
      const view = ListViewSchema.parse({
        name: 'accounts',
        label: 'Accounts',
        columns: [{ field: 'name' }],
      });
      expect(view.userActions).toBeUndefined();
    });
  });

  // `group` is ON unless turned off (`ua?.group !== false`), `rowColor` is OFF
  // unless turned on (`ua?.rowColor === true`) — the renderer's reads, ruled A
  // on objectui#5435. `hideFields` left this pair by the ruling above.
  it('pins the group-ON / hideFields-ON / rowColor-OFF defaults, matching what the renderer reads', () => {
    const config = UserActionsConfigSchema.parse({});
    expect(config.group).toBe(true);
    expect(config.hideFields).toBe(true);
    expect(config.rowColor).toBe(false);
  });

  // objectui's normalize-list-view fold maps legacy `showGroup` /
  // `showHideFields` / `showColor` onto exactly these keys, so this document is
  // the fold's own OUTPUT — before adoption the save gate rejected it by name.
  it('accepts the legacy-fold output through ListViewSchema (the acceptance criterion for adopting the three keys)', () => {
    const result = ListViewSchema.safeParse({
      name: 'my_view',
      label: 'My View',
      columns: [{ field: 'name' }],
      userActions: { group: false, hideFields: true, rowColor: true },
    });
    expect(result.success).toBe(true);
  });

  it('should accept full configuration', () => {
    const config = UserActionsConfigSchema.parse({
      sort: false,
      search: true,
      filter: false,
      rowHeight: true,
      group: false,
      addRecordForm: true,
      editInline: true,
      hideFields: true,
      rowColor: true,
      buttons: ['btn_export', 'btn_archive'],
    });
    expect(config.sort).toBe(false);
    expect(config.filter).toBe(false);
    expect(config.group).toBe(false);
    expect(config.addRecordForm).toBe(true);
    expect(config.editInline).toBe(true);
    expect(config.hideFields).toBe(true);
    expect(config.rowColor).toBe(true);
    expect(config.buttons).toEqual(['btn_export', 'btn_archive']);
  });

  it('should accept partial configuration', () => {
    const config = UserActionsConfigSchema.parse({
      sort: false,
      search: false,
    });
    expect(config.sort).toBe(false);
    expect(config.search).toBe(false);
    expect(config.filter).toBe(true);
  });
});

describe('AppearanceConfigSchema', () => {
  it('should apply default values', () => {
    const config = AppearanceConfigSchema.parse({});
    expect(config.showDescription).toBe(true);
    expect(config.allowedVisualizations).toBeUndefined();
  });

  it('should accept full configuration', () => {
    const config = AppearanceConfigSchema.parse({
      showDescription: false,
      allowedVisualizations: ['grid', 'gallery', 'kanban'],
    });
    expect(config.showDescription).toBe(false);
    expect(config.allowedVisualizations).toEqual(['grid', 'gallery', 'kanban']);
  });

  it('should reject invalid visualization in whitelist', () => {
    expect(() => AppearanceConfigSchema.parse({
      allowedVisualizations: ['grid', 'invalid_type'],
    })).toThrow();
  });
});

describe('ViewTabSchema', () => {
  it('should accept minimal tab', () => {
    const tab = ViewTabSchema.parse({
      name: 'my_customers',
    });
    expect(tab.name).toBe('my_customers');
    expect(tab.pinned).toBe(false);
    expect(tab.isDefault).toBe(false);
    expect(tab.visible).toBe(true);
  });

  it('should accept full tab configuration', () => {
    const tab = ViewTabSchema.parse({
      name: 'all_records',
      label: 'All Records',
      icon: 'list',
      view: 'all_contacts',
      filter: [{ field: 'status', operator: 'equals', value: 'active' }],
      order: 1,
      pinned: true,
      isDefault: true,
      visible: true,
    });
    expect(tab.label).toBe('All Records');
    expect(tab.icon).toBe('list');
    expect(tab.pinned).toBe(true);
    expect(tab.isDefault).toBe(true);
    expect(tab.order).toBe(1);
  });

  it('should reject non-snake_case tab name', () => {
    expect(() => ViewTabSchema.parse({
      name: 'My Tab',
    })).toThrow();
  });
});

describe('UserFiltersSchema (ADR-0047)', () => {
  it('should default element to dropdown', () => {
    const uf = UserFiltersSchema.parse({});
    expect(uf.element).toBe('dropdown');
  });

  it('should accept dropdown fields with inference defaults', () => {
    const uf = UserFiltersSchema.parse({
      element: 'dropdown',
      fields: [
        { field: 'industry' },
        { field: 'rating', label: '评级', showCount: true },
      ],
    });
    expect(uf.fields).toHaveLength(2);
    expect(uf.fields?.[0].type).toBeUndefined(); // inferred by renderer
  });

  it('should accept tabs element reusing ViewTabSchema presets', () => {
    const uf = UserFiltersSchema.parse({
      element: 'tabs',
      showAllRecords: true,
      tabs: [
        { name: 'tech_companies', label: '科技公司', filter: [{ field: 'industry', operator: 'equals', value: 'technology' }] },
        { name: 'finance_companies', label: '金融公司', filter: [{ field: 'industry', operator: 'equals', value: 'finance' }], isDefault: true },
      ],
    });
    expect(uf.tabs).toHaveLength(2);
    expect(uf.tabs?.[1].isDefault).toBe(true);
  });

  it('should accept static options with values and colors', () => {
    const uf = UserFiltersSchema.parse({
      fields: [{
        field: 'status',
        type: 'select',
        options: [
          { value: 'active', label: 'Active', color: '#22c55e' },
          { value: 1, label: 'One' },
          { value: true, label: 'Yes' },
        ],
        defaultValues: ['active'],
      }],
    });
    expect(uf.fields?.[0].options).toHaveLength(3);
    expect(uf.fields?.[0].defaultValues).toEqual(['active']);
  });

  it('should reject unknown element style', () => {
    expect(() => UserFiltersSchema.parse({ element: 'sidebar' })).toThrow();
  });

  it('should accept allowAddTab on the tabs element (promoted from objectui)', () => {
    const uf = UserFiltersSchema.parse({
      element: 'tabs',
      allowAddTab: true,
      tabs: [{ name: 'mine', label: 'Mine', filter: [] }],
    });
    expect(uf.allowAddTab).toBe(true);
  });

  it('should reject an unknown key (this shape is closed)', () => {
    expect(() => UserFiltersSchema.parse({ element: 'dropdown', allowAddTabb: true })).toThrow();
  });

  it('should attach to ListViewSchema.userFilters', () => {
    const view = ListViewSchema.parse({
      type: 'grid',
      columns: ['name', 'industry'],
      userFilters: {
        element: 'dropdown',
        fields: [{ field: 'industry' }],
      },
    });
    expect(view.userFilters?.element).toBe('dropdown');
    expect(view.userFilters?.fields?.[0].field).toBe('industry');
  });
});

describe('AddRecordConfigSchema', () => {
  // The #24692 retirement (`enabled` required, `position` default `top`,
  // `mode` / `formView` tombstoned) is pinned in
  // `add-record-config-retirement.test.ts`; these are the live-shape basics.
  it('defaults `position` to `top` and materializes nothing else', () => {
    expect(AddRecordConfigSchema.parse({ enabled: true })).toEqual({ enabled: true, position: 'top' });
  });

  it('should accept all position values', () => {
    const positions = ['top', 'bottom', 'both'] as const;
    positions.forEach(position => {
      expect(AddRecordConfigSchema.parse({ enabled: true, position })).toEqual({ enabled: true, position });
    });
  });

  it('should accept disabled add record', () => {
    const config = AddRecordConfigSchema.parse({ enabled: false });
    expect(config.enabled).toBe(false);
  });
});

describe('ListViewSchema — Airtable Interface parity fields', () => {
  it('should accept list view with userActions', () => {
    const listView = ListViewSchema.parse({
      columns: ['name', 'status'],
      userActions: {
        sort: true,
        search: true,
        filter: false,
        refresh: false,
        rowHeight: false,
      },
    });
    expect(listView.userActions?.sort).toBe(true);
    expect(listView.userActions?.filter).toBe(false);
    expect(listView.userActions?.refresh).toBe(false);
  });

  it('should accept list view with appearance', () => {
    const listView = ListViewSchema.parse({
      columns: ['name', 'status'],
      appearance: {
        showDescription: true,
        allowedVisualizations: ['grid', 'gallery', 'kanban'],
      },
    });
    expect(listView.appearance?.showDescription).toBe(true);
    expect(listView.appearance?.allowedVisualizations).toHaveLength(3);
  });

  // [#20301] "should accept list view with tabs" was REMOVED: the list view's
  // own `tabs` is retired (no renderer ever drew it — the tab strip above an
  // object's records lists its `listViews`). The refusal at every list-view
  // door, the D2 conversion and the tree-scoped absence pin live in
  // `view-list-tabs-retirement.test.ts`, the one place that authors the key on
  // purpose.

  it('should accept list view with addRecord', () => {
    const listView = ListViewSchema.parse({
      columns: ['name', 'status'],
      addRecord: {
        enabled: true,
        position: 'bottom',
      },
    });
    expect(listView.addRecord).toEqual({ enabled: true, position: 'bottom' });
  });

  it('should accept list view with showRecordCount', () => {
    const listView = ListViewSchema.parse({
      columns: ['name', 'status'],
      showRecordCount: true,
    });
    expect(listView.showRecordCount).toBe(true);
  });

  it('should accept list view with allowPrinting', () => {
    const listView = ListViewSchema.parse({
      columns: ['name', 'status'],
      allowPrinting: true,
    });
    expect(listView.allowPrinting).toBe(true);
  });

  it('should accept full Airtable Interface-style list view', () => {
    const listView = ListViewSchema.parse({
      name: 'customer_list',
      label: '客户列表页面',
      description: '浏览并筛选所有客户信息',
      type: 'grid',
      columns: [
        { field: 'customer_name', pinned: 'left', sortable: true },
        { field: 'industry', width: 150 },
        { field: 'region', width: 120 },
        { field: 'account_owner', width: 120 },
      ],
      sort: [{ field: 'customer_name', order: 'asc' }],
      rowHeight: 'medium',
      userActions: {
        sort: true,
        search: true,
        filter: true,
        rowHeight: true,
        addRecordForm: false,
        buttons: [],
      },
      appearance: {
        showDescription: true,
        allowedVisualizations: ['grid', 'gallery', 'kanban'],
      },
      addRecord: {
        enabled: true,
        position: 'bottom',
      },
      showRecordCount: true,
      allowPrinting: true,
    });
    expect(listView.name).toBe('customer_list');
    expect(listView.userActions?.sort).toBe(true);
    expect(listView.appearance?.allowedVisualizations).toHaveLength(3);
    expect(listView.showRecordCount).toBe(true);
    expect(listView.allowPrinting).toBe(true);
  });

  it('should maintain backward compatibility with existing list view config', () => {
    const listView = ListViewSchema.parse({
      columns: ['name', 'status'],
      filter: [{ field: 'status', operator: 'equals', value: 'active' }],
    });
    expect(listView.userActions).toBeUndefined();
    expect(listView.appearance).toBeUndefined();
    expect(listView.tabs).toBeUndefined();
    expect(listView.addRecord).toBeUndefined();
    expect(listView.showRecordCount).toBeUndefined();
    expect(listView.allowPrinting).toBeUndefined();
  });
});

// ============================================================================
// ViewFilterRuleSchema Tests
// ============================================================================

describe('ViewFilterRuleSchema', () => {
  it('should accept a filter rule with field, operator, and value', () => {
    const rule = ViewFilterRuleSchema.parse({
      field: 'status',
      operator: 'equals',
      value: 'active',
    });
    expect(rule.field).toBe('status');
    expect(rule.operator).toBe('equals');
    expect(rule.value).toBe('active');
  });

  it('should accept a unary filter rule without value', () => {
    const rule = ViewFilterRuleSchema.parse({
      field: 'archived_at',
      operator: 'is_empty',
    });
    expect(rule.value).toBeUndefined();
  });

  it('should accept boolean and number filter values', () => {
    expect(() => ViewFilterRuleSchema.parse({ field: 'archived', operator: 'equals', value: false })).not.toThrow();
    expect(() => ViewFilterRuleSchema.parse({ field: 'amount', operator: 'greater_than_or_equal', value: 1000 })).not.toThrow();
  });

  it('should normalize legacy operator aliases to canonical', () => {
    expect(ViewFilterRuleSchema.parse({ field: 'amount', operator: 'gte', value: 1 }).operator).toBe('greater_than_or_equal');
    expect(ViewFilterRuleSchema.parse({ field: 'amount', operator: 'gt', value: 1 }).operator).toBe('greater_than');
    expect(ViewFilterRuleSchema.parse({ field: 'name', operator: 'eq', value: 'x' }).operator).toBe('equals');
    expect(ViewFilterRuleSchema.parse({ field: 'name', operator: 'notEquals', value: 'x' }).operator).toBe('not_equals');
    expect(ViewFilterRuleSchema.parse({ field: 'revoked_at', operator: 'isNull' }).operator).toBe('is_null');
    expect(ViewFilterRuleSchema.parse({ field: 'tags', operator: 'nin', value: ['a'] }).operator).toBe('not_in');
  });

  it('should reject a genuinely unknown operator', () => {
    expect(() => ViewFilterRuleSchema.parse({ field: 'close_date', operator: 'this_quarter' })).toThrow();
    expect(() => ViewFilterRuleSchema.parse({ field: 'x', operator: 'totally_bogus' })).toThrow();
  });

  it('should accept array filter values (for IN operator)', () => {
    expect(() => ViewFilterRuleSchema.parse({
      field: 'status',
      operator: 'in',
      value: ['active', 'pending'],
    })).not.toThrow();
  });

  it('should reject filter rule without field', () => {
    expect(() => ViewFilterRuleSchema.parse({ operator: 'equals', value: 'x' })).toThrow();
  });

  it('should reject filter rule without operator', () => {
    expect(() => ViewFilterRuleSchema.parse({ field: 'status', value: 'x' })).toThrow();
  });
});

describe('ListViewSchema filter field', () => {
  it('should accept typed filter array', () => {
    const view = ListViewSchema.parse({
      type: 'grid',
      columns: ['name', 'status'],
      filter: [
        { field: 'status', operator: 'equals', value: 'active' },
        { field: 'archived', operator: 'equals', value: false },
      ],
    });
    expect(view.filter).toHaveLength(2);
  });

  it('should reject filter with non-object entries', () => {
    expect(() => ListViewSchema.parse({
      type: 'grid',
      columns: ['name'],
      filter: ['invalid_string'],
    })).toThrow();
  });
});

// ============================================================================
// Issue #7: ListView responsive and performance config
// ============================================================================
describe('ListViewSchema — retired responsive/performance (audit close-out: no renderer read them)', () => {
  // The ≤16.x kits aged out on #25767: both keys are strict unknown keys whose
  // refusal names the upgrade guide, not the audit close-out prescription.
  it.each([
    ['responsive', { hiddenOn: ['xs'] }],
    ['performance', { lazyLoad: true }],
  ] as const)('refuses the retired `%s` as a strict unknown key, pointing at the upgrade guide (#25767)', (key, value) => {
    let message = '';
    try {
      ListViewSchema.parse({ type: 'grid', columns: ['name'], [key]: value });
    } catch (e) { message = String((e as Error).message); }
    expect(message).toMatch(new RegExp(`Unrecognized key\\(s\\) on this list view: \`${key}\``));
    expect(message).toContain('https://objectstack.ai/docs/protocol-upgrade');
    expect(message).not.toMatch(/audit close-out|was removed/);
  });
});

// ============================================================================
// #7176: ListView striped / bordered / virtualScroll — pass-through-only,
// retired under ADR-0049 enforce-or-remove (maintainer ruling 2026-08-10).
// Every measured reader copied the key forward; ObjectGrid, where the chains
// end, never spells any of the three.
// ============================================================================
describe('ListViewSchema — retired striped/bordered/virtualScroll (every reader only passed them through)', () => {
  // The #7176 kit rode the protocol-17 conversion and aged out on #25767: the
  // three keys are strict unknown keys whose refusal names the upgrade guide.
  // The prescriptions (and the `--from 16` sentence) live in the release that
  // carried them.
  it.each(['striped', 'bordered', 'virtualScroll'] as const)(
    'refuses the retired `%s` as a strict unknown key, pointing at the upgrade guide (#25767)',
    (key) => {
      let message = '';
      try {
        ListViewSchema.parse({ type: 'grid', columns: ['name'], [key]: true });
      } catch (e) { message = String((e as Error).message); }
      expect(message).toMatch(new RegExp(`Unrecognized key\\(s\\) on this list view: \`${key}\``));
      expect(message).toContain('https://objectstack.ai/docs/protocol-upgrade');
      expect(message).not.toMatch(/was removed|os migrate meta/);
    },
  );
  it('accepts the live grid siblings byte-identically (rowHeight/selection/pagination/resizable)', () => {
    const siblings = {
      resizable: true,
      rowHeight: 'compact',
      selection: { type: 'multiple' },
      pagination: { pageSize: 50, pageSizeOptions: [25, 50, 100] },
    };
    const parsed = ListViewSchema.parse({ type: 'grid', columns: ['name'], ...siblings });
    expect(parsed.resizable).toStrictEqual(siblings.resizable);
    expect(parsed.rowHeight).toStrictEqual(siblings.rowHeight);
    expect(parsed.selection).toStrictEqual(siblings.selection);
    expect(parsed.pagination).toStrictEqual(siblings.pagination);
  });
  it('a clean parse output does not resurrect the keys', () => {
    const parsed = ListViewSchema.parse({ type: 'grid', columns: ['name'] });
    expect(parsed).not.toHaveProperty('striped');
    expect(parsed).not.toHaveProperty('bordered');
    expect(parsed).not.toHaveProperty('virtualScroll');
  });
  it('ObjectListViewSchema (the .extend copy) refuses the keys the same way', () => {
    expect(() => ObjectListViewSchema.parse({
      type: 'grid', columns: ['name'], striped: true,
    })).toThrow(/Unrecognized key\(s\) on [^:]+: `striped`[\s\S]*https:\/\/objectstack\.ai\/docs\/protocol-upgrade/);
    expect(() => ObjectListViewSchema.parse({
      type: 'grid', columns: ['name'], virtualScroll: true,
    })).toThrow(/Unrecognized key\(s\) on [^:]+: `virtualScroll`[\s\S]*https:\/\/objectstack\.ai\/docs\/protocol-upgrade/);
  });
});

// ============================================================================
// #8010: ListView.exportOptions — object form adopted (maintainer ruling
// 2026-08-12, option A). The spec published a bare format array while the only
// renderer read `exportOptions.formats`, so no declaration was both type-legal
// and functional. The object form declares exactly the five renderer-read keys
// (read points recorded in `liveness/view.json`, row `list.exportOptions`); the
// legacy bare array stays accepted and lifts to `{ formats }` at parse.
// `'pdf'` left the enum in the same change (#1301 NOT_PLANNED). The removal
// stands under the 2026-10-08 ruling on #8346 (B′), which re-planned PDF
// documents as print PAGES; the prescription stopped saying "declined as NOT
// PLANNED" and points at the print page instead (#22158).
// ============================================================================
describe('ListViewSchema.exportOptions — object form + array lift + pdf retirement', () => {
  it('accepts the object form with all five renderer-read keys, byte-preserved (no unrecognized_keys)', () => {
    const exportOptions = {
      formats: ['csv', 'xlsx', 'json'] as const,
      maxRecords: 5000,
      includeHeaders: false,
      fileNamePrefix: 'contracts',
      streaming: false,
    };
    const parsed = ListViewSchema.parse({ type: 'grid', columns: ['name'], exportOptions });
    expect(parsed.exportOptions).toStrictEqual(exportOptions);
  });

  it('LIFTS the legacy bare array to `{ formats }` at parse (the back-compat normalization)', () => {
    const parsed = ListViewSchema.parse({
      type: 'grid', columns: ['name'], exportOptions: ['csv', 'xlsx'],
    });
    expect(parsed.exportOptions).toStrictEqual({ formats: ['csv', 'xlsx'] });
  });

  it("REJECTS 'pdf' in the legacy array form with the prescription naming the survivors", () => {
    let message = '';
    try {
      ListViewSchema.parse({ type: 'grid', columns: ['name'], exportOptions: ['xlsx', 'pdf'] });
    } catch (e) { message = String((e as Error).message); }
    expect(message).toMatch(/'pdf' was removed from `view\.exportOptions` formats/);
    // [#22158] The sentence that stopped being true is gone, and the
    // prescription points at the two live answers instead: the view's own
    // print control, and a page that declares `print` for a document.
    expect(message).not.toMatch(/NOT PLANNED|declined/);
    expect(message).toMatch(/set the view's `allowPrinting`/);
    expect(message).toMatch(/a printable document \(an invoice, a delivery order, a letter\) is a page that declares\s+`print`/);
    expect(message).not.toMatch(/#\d{3,5}\b/);
    expect(message).toMatch(/'csv', 'xlsx' and 'json'/);
    // [#25767] The protocol-16.x conversion aged out with its kit: the sentence
    // says so instead of naming a `--from 16` run that no longer lists the edit.
    expect(message).toMatch(/left `os migrate meta` with the protocol-16\.x conversions/);
    expect(message).not.toMatch(/--from 16/);
  });

  it("REJECTS 'pdf' in the object form's `formats` with the same prescription", () => {
    expect(() => ListViewSchema.parse({
      type: 'grid', columns: ['name'], exportOptions: { formats: ['csv', 'pdf'] },
    })).toThrow(/'pdf' was removed from `view\.exportOptions` formats.*a page that declares\s+`print`/s);
  });

  it('a wrong format that was NEVER legal keeps the plain enum message, not the retirement text', () => {
    let message = '';
    try {
      ListViewSchema.parse({ type: 'grid', columns: ['name'], exportOptions: ['docx'] });
    } catch (e) { message = String((e as Error).message); }
    expect(message).not.toMatch(/was removed/);
  });

  it('an unknown key on the object form is refused with the strict-surface suggestion', () => {
    let message = '';
    try {
      ListViewSchema.parse({
        type: 'grid', columns: ['name'], exportOptions: { formats: ['csv'], maxRecord: 10 },
      });
    } catch (e) { message = String((e as Error).message); }
    expect(message).toMatch(/maxRecord/);
    expect(message).toMatch(/maxRecords/);
  });

  it('ObjectListViewSchema (the .extend copy) lifts the array and rejects pdf identically', () => {
    const parsed = ObjectListViewSchema.parse({
      type: 'grid', columns: ['name'], exportOptions: ['json'],
    });
    expect(parsed.exportOptions).toStrictEqual({ formats: ['json'] });
    expect(() => ObjectListViewSchema.parse({
      type: 'grid', columns: ['name'], exportOptions: { formats: ['pdf'] },
    })).toThrow(/'pdf' was removed from `view\.exportOptions` formats/s);
  });
});

describe('HttpMethodSubsetSchema/HttpRequestSchema backward compat', () => {
  it('should still be importable from view.zod', () => {
    expect(HttpMethodSubsetSchema).toBeDefined();
    expect(HttpRequestSchema).toBeDefined();
  });

  it('should still parse correctly when imported from view.zod', () => {
    expect(HttpMethodSubsetSchema.parse('GET')).toBe('GET');
    const result = HttpRequestSchema.parse({ url: '/api/test' });
    expect(result.method).toBe('GET');
  });
});

// ─── [#4688] Dual-source regression pin ──────────────────────────────
//
// RUNTIME assertions, deliberately. #4642 established that a compile-time pin in
// `packages/spec` was a no-op until #5286: `tsconfig.json` excluded `**/*.test.ts` and
// `vitest.config.ts` never enables `typecheck`, so neither path type-checked a
// test file. A conditional-type `Assert< Equal< … > >` here was dead text until
// #5286. One half of that argument survives #5286 untouched and is why these
// stay runtime assertions: the bare `type HttpRequest` import at the top of this
// file proves nothing about the export still existing, because vitest's
// transform erases it. The third test below is what actually proves that.
//
// What these defend: `HttpRequest` naming ONE declaration across both published
// entries. `HttpRequestSchema` was never duplicated — `./ui` imports and
// re-exports `./shared`'s const — so the only thing that ever split was the type
// alias, which is exactly the part runtime cannot see. Hence two layers.
describe('HttpRequest is single-source across ./shared and ./ui', () => {
  it('both entry points expose the very same schema declaration at runtime', () => {
    // Identity, not shape: `lazySchema` returns one Proxy per declaration site,
    // so two declarations could never be `toBe`-equal however alike they look.
    // A re-introduced local `HttpRequestSchema` in view.zod.ts fails here.
    expect(uiEntry.HttpRequestSchema).toBe(sharedEntry.HttpRequestSchema);
  });

  it('the shared declaration validates identically on both entries', () => {
    for (const [entry, schema] of [
      ['./shared', sharedEntry.HttpRequestSchema],
      ['./ui', uiEntry.HttpRequestSchema],
    ] as const) {
      expect(schema.parse({ url: '/api/data' }), `${entry} defaults method to GET`)
        .toEqual({ url: '/api/data', method: 'GET' });
      expect(() => schema.parse({}), `${entry} requires url`).toThrow();
    }
  });

  // The load-bearing one. `HttpRequest` is a TYPE — erased before any runtime
  // assertion can see it — so the two tests above would stay green if the
  // re-export were deleted or replaced by a second local `z.infer` alias, which
  // is the entire defect #4688 fixed. This resolves the export through its alias
  // chain to the ORIGINAL declaration: the same symbol-identity measurement
  // `check:dual-source-exports` makes, but over `src/` so it runs in `pnpm test`
  // without a build. It also pins that `./ui` still EXPORTS the name at all —
  // the compatibility promise this file's own `type HttpRequest` import rests on.
  it('both entry points resolve the TYPE to the one declaration in shared/http.zod.ts', () => {
    for (const sub of ['./shared', './ui'] as const) {
      expect(
        maybeOriginOf(sub, 'HttpRequest'),
        `${sub} must still export the name \`HttpRequest\``,
      ).toBeDefined();
    }

    // ONE declaration reached by two import paths. The identity is the
    // declaration itself — the baseline records `<file>#<declared name> (<kind>)`
    // after unwinding the alias chain, so this is the same symbol-identity
    // measurement the retired in-test `ts.createProgram` made, and no coarser
    // than the `<file>:<line>` pair it used to compare (#4796).
    expect(originOf('./ui', 'HttpRequest')).toBe(originOf('./shared', 'HttpRequest'));
    expect(originFileOf('./shared', 'HttpRequest')).toBe('src/shared/http.zod.ts');
  });
});

// ─── [#4691] `HttpMethod` is gone from ./ui — the LAST dual-source row ───────
//
// The sibling of the #4688 pin above, and deliberately NOT the same fix. There,
// `./shared` and `./ui` named two declarations of the *same* shape and the cure
// was a re-export. Here the two declarations are genuinely different types:
//
//   shared/http.zod.ts  `export const/type HttpMethod`  → 7 values (+HEAD/OPTIONS)
//   shared/http.zod.ts  `HttpMethodSubsetSchema`/`HttpMethodSubset` → 5 (UI subset)
//   ui/view.zod.ts      `export type HttpMethod` (removed) → the 5-value one
//
// So re-exporting `./shared`'s into `./ui` would have widened the UI type to 7
// while `HttpRequestSchema.method` still accepts only 5 — a type that lies about
// its own runtime. The name was removed from `./ui` instead.
//
// [#5832] The 5-value side was spelled `HttpMethodSchema`/`HttpMethodType` until
// #5832. That const still collided with the 7-value enum one layer down — after
// `schemaNameFromExportKey` strips the `Schema` suffix both published as
// `shared/HttpMethod`, and the subset overwrote the routing contract in
// `json-schema/`, in the bundled `$defs` and on the reference page. Renaming the
// trio to `HttpMethodSubsetSchema` / `HttpMethodSubset` / `<cat>/HttpMethodSubset`
// is what freed `shared/HttpMethod` to publish the 7 values it always declared;
// the assertions below are unchanged in substance, only in spelling.
//
// Same reasoning as #4688 on the mechanism: `HttpMethod` is a TYPE, erased
// before any runtime assertion can see it, and #4642 established that a
// compile-time pin in this package was a no-op until #5286 (`tsconfig.json` excluded
// `**/*.test.ts`; vitest never enables `typecheck`). The compiler-API test is
// therefore the load-bearing one; the runtime tests below it guard the value
// ranges the whole argument rests on.
describe('`HttpMethod` is not exported from ./ui', () => {
  it('resolves the export surface: ./ui has no `HttpMethod`, ./shared and ./api share one', () => {
    // A sanity anchor: if this entry resolved to nothing, the absence
    // assertions below would prove nothing at all.
    const uiNames = exportNamesOf('./ui');
    expect(uiNames.length, './ui must export a non-trivial surface').toBeGreaterThan(50);

    // 1. The row this change removes: `./ui` no longer names `HttpMethod`.
    expect(uiNames).not.toContain('HttpMethod');

    // 2. …but it still offers the 5-value type under its own name, so the
    //    migration stays inside this entry point.
    expect(uiNames, '`HttpMethodType` was renamed to `HttpMethodSubset`').not.toContain('HttpMethodType');
    expect(maybeOriginOf('./ui', 'HttpMethodSubset'), './ui must export `HttpMethodSubset`').toBeDefined();
    expect(originFileOf('./ui', 'HttpMethodSubset')).toBe('src/shared/http.zod.ts');

    // 3. `./shared` and `./api` keep naming ONE declaration `HttpMethod` — the
    //    7-value one. This change must not have disturbed that side.
    for (const sub of ['./shared', './api'] as const) {
      expect(maybeOriginOf(sub, 'HttpMethod'), `${sub} must still export \`HttpMethod\``).toBeDefined();
    }
    expect(originOf('./api', 'HttpMethod')).toBe(originOf('./shared', 'HttpMethod'));
    expect(originFileOf('./shared', 'HttpMethod')).toBe('src/shared/http.zod.ts');
  });

  it('keeps the two value ranges distinct: 7 for `HttpMethod`, 5 for `HttpMethodSubsetSchema`', () => {
    // `./api` re-exports the const, so this is one object seen twice.
    expect(apiEntry.HttpMethod).toBe(sharedEntry.HttpMethod);

    expect([...sharedEntry.HttpMethod.options].sort()).toEqual(
      ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT'],
    );
    expect([...sharedEntry.HttpMethodSubsetSchema.options].sort()).toEqual(
      ['DELETE', 'GET', 'PATCH', 'POST', 'PUT'],
    );

    // The subset relation is the whole reason the two names cannot merge.
    expect(sharedEntry.HttpMethod.options).toContain('HEAD');
    expect(sharedEntry.HttpMethodSubsetSchema.options).not.toContain('HEAD');
  });

  it('rejects `HEAD` at the parse layer — the runtime the ./ui type must not out-promise', () => {
    expect(() => uiEntry.HttpMethodSubsetSchema.parse('HEAD')).toThrow();
    expect(() => uiEntry.HttpMethodSubsetSchema.parse('OPTIONS')).toThrow();
    expect(() => uiEntry.HttpRequestSchema.parse({ url: '/api/data', method: 'HEAD' })).toThrow();
    // …while the 5 it does accept still round-trip, so the guard above is not
    // passing because the schema rejects everything.
    expect(uiEntry.HttpRequestSchema.parse({ url: '/api/data', method: 'PATCH' }).method)
      .toBe('PATCH');
  });
});

// #23543 F4 — `visibleOn` retired at 18: a tombstone on both shapes, the
// fold onto `visibleWhen` gone with it.
describe('ADR-0089 — `visibleOn` is retired on the view form (#23543 F4)', () => {
  const refusedAt = (res: { success: boolean; error?: { issues: { code: string; path: PropertyKey[]; message: string }[] } }) => {
    expect(res.success).toBe(false);
    const issues = res.error!.issues;
    expect(issues.map((i) => i.path.join('.'))).toEqual(['visibleOn']);
    // The tombstone's own prescription, not a bare unrecognized-key report.
    expect(issues[0]!.code).not.toBe('unrecognized_keys');
    return issues[0]!.message;
  };

  it('refuses `visibleOn` on a form field at the key, naming `visibleWhen`', () => {
    const m = refusedAt(FormFieldSchema.safeParse({ field: 'state', visibleOn: "record.country == 'US'" }));
    expect(m).toMatch(/`view\.form\.sections\[\]\.fields\[\]\.visibleOn` was removed in @objectstack\/spec 18.*Use `visibleWhen`\. Rename the key/s);
  });

  it('refuses `visibleOn` on a form section at the key, naming `visibleWhen`', () => {
    const m = refusedAt(FormSectionSchema.safeParse({
      label: 'Shipping',
      visibleOn: 'record.needs_shipping == true',
      fields: ['address'],
    }));
    expect(m).toMatch(/`view\.form\.sections\[\]\.visibleOn` was removed in @objectstack\/spec 18.*Use `visibleWhen`\. Rename the key/s);
  });

  it('refuses it beside `visibleWhen` too — no canonical-wins fold remains', () => {
    const m = refusedAt(FormFieldSchema.safeParse({
      field: 'state',
      visibleWhen: 'record.a == 1',
      visibleOn: 'record.b == 2',
    }));
    expect(m).toContain('delete `visibleOn`');
  });

  it('CONTROL — the canonical `visibleWhen` parses on both shapes, and no output carries `visibleOn`', () => {
    const field = FormFieldSchema.parse({ field: 'state', visibleWhen: "record.country == 'US'" });
    expect(field.visibleWhen).toBeDefined();
    expect(field).not.toHaveProperty('visibleOn');
    const section = FormSectionSchema.parse({ label: 'Shipping', visibleWhen: 'record.needs_shipping == true', fields: ['address'] });
    expect(section.visibleWhen).toBeDefined();
    expect(section).not.toHaveProperty('visibleOn');
  });
});

describe('ADR-0089 D3a — strict view form schemas (loud mis-layered keys)', () => {
  it('rejects an unknown key on a form field instead of silently stripping it', () => {
    const res = FormFieldSchema.safeParse({ field: 'state', notARealKey: 1 });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0].code).toBe('unrecognized_keys');
    }
  });

  it('a visibility-ish typo is rejected AND the message points at `visibleWhen`', () => {
    const res = FormFieldSchema.safeParse({ field: 'state', visibleWhenn: "record.a == 1" });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0].message).toContain('visibleWhen');
    }
  });

  it('rejects a stale `visibility` key on a form field (that is the page-component alias, not a view one)', () => {
    const res = FormFieldSchema.safeParse({ field: 'state', visibility: "record.a == 1" });
    expect(res.success).toBe(false);
  });

  it('a non-visibility unknown key is rejected without the visibleWhen hint', () => {
    const res = FormSectionSchema.safeParse({ label: 'S', fields: [], bogusKey: true });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0].message).not.toContain('visibleWhen');
      expect(res.error.issues[0].message).toContain('bogusKey');
    }
  });

  it('a strict form section still accepts the canonical key', () => {
    expect(() => FormSectionSchema.parse({ label: 'S', visibleWhen: 'record.a == 1', fields: [] })).not.toThrow();
  });
});

/**
 * Message ORDER on the ADR-0089 visibility rejection (#6416, applying #5955's
 * ruling; #6619 folded the map into the shared template).
 *
 * This block was written against `strictVisibilityError`, the hand-written
 * `$ZodErrorMap` that #5955 and #5593 could not reach; #6416 direction 1
 * reordered it in place, and these pins were that reorder's acceptance
 * criteria. #6619 then folded the map into `strictObject`'s set-keyed
 * `guidance` channel (`VISIBILITY_STRICT_OPTIONS`), and the pins migrated with
 * the code — the emission ORDER they encode (front matter → fix channels →
 * explanatory sentence last) is the template's own contract. One byte-level
 * change rode the fold and is pinned below as such: the prescription is now
 * rendered as the template's `\n  • ` bullet instead of joined inline with a
 * space, the same channel every other closed surface's prescriptions use.
 *
 * These are ORDER pins, not presence checks. The fold deletes nothing, so
 * every existing `toContain` in the block above stays green either way; a
 * future edit that folds the sentence back into the middle passes all of them
 * and fails here.
 */
describe('visibility unknown-key message order — fix before history', () => {
  const HISTORY =
    'Before ADR-0089 D3a these were dropped silently, shipping inert metadata; ' +
    'a mis-layered or stale key is now a loud parse error.';
  const PRESCRIPTION = 'the canonical key is `visibleWhen` (ADR-0089)';

  const messageFor = (body: Record<string, unknown>) => {
    const res = FormFieldSchema.safeParse({ field: 'state', ...body });
    expect(res.success).toBe(false);
    const unknown = res.error!.issues.find((i) => i.code === 'unrecognized_keys');
    expect(unknown).toBeDefined();
    return unknown!.message;
  };

  it('names the wrong key first, then the alias pointer, then the history', () => {
    const m = messageFor({ visibleWhenn: 'record.a == 1' });
    // 1. which key is wrong — and nothing before it.
    //    The surface NAME moved with #8202 and the ORDER pin did not: this probe
    //    is `FormFieldSchema`, which since #8202 names itself instead of
    //    sharing `'this view/page schema'` with the section and the page
    //    component. What is asserted here is unchanged — the key statement
    //    comes first and nothing precedes it.
    expect(m.startsWith('Unrecognized key(s) on this form field: `visibleWhenn`.')).toBe(true);
    // 2. the fix, immediately after it — this is the whole point of the reorder.
    //    Since #6619 the prescription arrives as the shared template's `  • `
    //    bullet (it rides the set-keyed guidance channel); the position is
    //    unchanged — directly after the key statement, before the history.
    expect(m).toContain('`visibleWhenn`.\n  • If this is the conditional-visibility predicate');
    // 3. the history sentence, verbatim, last — moved, never dropped
    expect(m).toContain(PRESCRIPTION);
    expect(m.indexOf(PRESCRIPTION)).toBeLessThan(m.indexOf(HISTORY));
    expect(m.endsWith(` ${HISTORY}`)).toBe(true);
  });

  it('names the canonical key and no longer offers a retired alias as accepted (#23543 F4)', () => {
    // Until 18 the prescription also named `visibleOn` (view form) and
    // `visibility` (page component) as accepted deprecated aliases; both
    // retired, so the sentence that promised them is gone.
    const m = messageFor({ visibleWhenn: 'record.a == 1' });
    expect(m).toContain('the canonical key is `visibleWhen` (ADR-0089).');
    expect(m).not.toMatch(/still accepted|deprecated alias/);
  });

  it('is unchanged in SHAPE when there is no visibility hint to offer', () => {
    // No prescription branch — the sentence follows the key statement directly,
    // exactly as it always did. Full-message pin, so a stray separator or a
    // duplicated clause fails here.
    //
    // The surface reads `this form section` since #8202: this probe is a
    // SECTION, and the three shapes that shared one string now each name
    // themselves. Note that the pin above, on a form FIELD, reads a different
    // string — the two literals disagreeing is #8202's whole content, and if a
    // future edit makes them agree again, one of these two is now wrong.
    const res = FormSectionSchema.safeParse({ label: 'S', fields: [], bogusKey: true });
    expect(res.success).toBe(false);
    const m = res.error!.issues.find((i) => i.code === 'unrecognized_keys')!.message;
    expect(m).toBe(`Unrecognized key(s) on this form section: \`bogusKey\`. ${RETIRED_KEY_UPGRADE_GUIDE_SENTENCE} ${HISTORY}`);
  });

  it('emits the history exactly once, whatever the key count', () => {
    // One `unrecognized_keys` issue names every offending key, so "last" is a
    // well-defined position: the sentence is appended to that one message once.
    const m = messageFor({ visibleWhenn: 'record.a == 1', alsoWrong: 2, andThis: 3 });
    expect(m.split(HISTORY)).toHaveLength(2);
    expect(m.endsWith(` ${HISTORY}`)).toBe(true);
  });
});

/**
 * ObjectUI Studio derives the View inspector's authoring JSONSchema from
 * ViewSchema via `z.toJSONSchema` (objectui#2561). FormFieldSchema is a
 * self-recursive `.strict().transform(…)` pipe reached through
 * `z.lazy(() => FormFieldSchema)` — the exact lazySchema-proxy identity shape
 * that crashed zod's converter before the `_zod` facade fix.
 */
describe('ViewSchema → JSON Schema derivation (Studio inspector path)', () => {
  const TO_JSON = { io: 'input', unrepresentable: 'any' } as const;

  it('derives the input-io JSONSchema for the whole View document', () => {
    expect(() => z.toJSONSchema(ViewSchema, TO_JSON)).not.toThrow();
  });

  it('derives the input-io JSONSchema for the recursive FormFieldSchema', () => {
    expect(() => z.toJSONSchema(FormFieldSchema, TO_JSON)).not.toThrow();
  });
});

// ============================================================================
// [#17063] The RETIRED `type: 'page'` mount — `'page'` and `pageName` are gone
// ============================================================================

/**
 * The three doors a list view is judged by. Named ONE place because the
 * object-level binding check is attached at three separate points (zod 4
 * refuses `.omit()` and key-overwriting `.extend()` on a refined object, so the
 * overlay and object-scoped shapes are built from the unrefined shape and
 * re-attach it) — and a missing re-attachment is invisible: the door keeps
 * accepting, which reads as "no rule violated" rather than "no rule ran".
 *
 * The overlay entry is the one that matters most and is the easiest to lose:
 * it is `PUT /api/v1/meta/view`, the only door a Studio tenant or an MCP/AI
 * author has.
 *
 * [#17063] Renamed from `viewDoorsCarryingPageMountCheck`: the page-mount check
 * that named it was retired with its mount, and the list is now used by the
 * calendar-binding block below AND by the retirement pins directly under it —
 * a retired VALUE and a retired KEY have to be refused at every door too, or a
 * door that kept accepting them would be the same invisible hole one level up.
 */
const viewDoorsCarryingObjectLevelChecks = [
  ['ListViewSchema', (body: Record<string, unknown>) => ListViewSchema.safeParse(body)],
  ['ObjectListViewSchema', (body: Record<string, unknown>) => ObjectListViewSchema.safeParse(body)],
  [
    'flattened overlay (PUT /api/v1/meta/view)',
    (body: Record<string, unknown>) =>
      ViewMetadataSchema.safeParse({ name: 'crm_lead.dash', object: 'crm_lead', viewKind: 'list', ...body }),
  ],
] as const;

/**
 * The retirement's whole value is that the old spelling now FAILS, carrying the
 * prescription — so these pins assert the refusal at every door, and assert the
 * message rather than only the boolean. A bare `.success === false` would stay
 * green if the value were refused with zod's default "invalid option" text,
 * which teaches nothing.
 *
 * `'page'` was an enum VALUE and `pageName` a KEY, and the two refusals travel
 * on different mechanisms (an `error` map keyed on `issue.input` vs a
 * `retiredKey()` tombstone), so each is pinned on its own.
 */
describe("ListViewSchema — the RETIRED `page` view type", () => {
  /**
   * Walk `invalid_union` wrappers and return every issue, nested arms included
   * — the same helper the calendar block below needs, for the same reason.
   *
   * ⚠️ The flatten still reaches the ISSUE wherever it is raised, which is why
   * it stays: on `ViewMetadataSchema` a shape-level refusal is raised inside a
   * union BRANCH, so the tombstone issue itself is one level down and a pin
   * that walks only `issues[]` would miss it. What has changed since #17299 is
   * the top-level MESSAGE, which used to be zod's bare "Invalid input" for
   * every tombstone on this shape (`virtualScroll`, `striped`, `bordered` all
   * read identically) and is now the prescription itself. That question — per
   * case, as `exportOptionsPdfUnionError` answered it for one retired enum
   * VALUE, or family-wide for the whole tombstone class — was opened here and
   * is settled in `view-union-retirement-prescription.test.ts`, family-wide,
   * with the catchall control that permitted it.
   */
  const flatten = (issues: z.ZodIssue[]): z.ZodIssue[] =>
    issues.flatMap((i) => {
      const nested = (i as unknown as { errors?: z.ZodIssue[][] }).errors;
      return i.code === 'invalid_union' && Array.isArray(nested)
        ? [i, ...flatten(nested.flat())]
        : [i];
    });

  it('keeps every surviving view type accepting exactly as before', () => {
    const types = ['grid', 'kanban', 'gallery', 'calendar', 'timeline', 'gantt', 'map', 'tree'] as const;
    for (const type of types) {
      expect(ListViewSchema.safeParse({ type, columns: ['name'] }).success, type).toBe(true);
    }
    // [#22491] `chart` survives too, but a chart view binds a dataset: the
    // block-less body is refused (`view-chart-binding.test.ts`), so the type
    // is pinned here with the binding it now requires.
    const chart = { dataset: 'lead_metrics', values: ['amount_sum'] };
    expect(ListViewSchema.safeParse({ type: 'chart', columns: ['name'], chart }).success, 'chart').toBe(true);
  });

  describe.each(viewDoorsCarryingObjectLevelChecks)('%s', (_label, parse) => {
    it("REFUSES `type: 'page'` by name, with the removal prescription", () => {
      const r = parse({ type: 'page', columns: [] });
      expect(r.success).toBe(false);
      const issue = flatten((r as { error: z.ZodError }).error.issues)
        .find((i) => i.message.includes("'page' was removed from the list-view `type` enum"));
      expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
      // The prescription names the surviving mount, not just the removal.
      expect(issue!.message).toContain("`{ type: 'page', pageName: '<page_name>' }`");
    });

    it('REFUSES `pageName` with the tombstone prescription, not a bare unknown-key report', () => {
      const r = parse({ type: 'grid', pageName: 'sales_dashboard', columns: ['name'] });
      expect(r.success).toBe(false);
      // Select the TOMBSTONE issue by the shape `retiredKey()` raises rather
      // than by its text. Since #17299 the overlay door also carries that text
      // on the union WRAPPER (path `[]`), lifted verbatim from the issue below,
      // so a text-only find is satisfied by either and this pin's subject —
      // that the refusal is raised at the key the author wrote — needs the one
      // that has a path. The two are asserted equal in
      // `view-union-retirement-prescription.test.ts`.
      const issue = flatten((r as { error: z.ZodError }).error.issues)
        .find((i) => (i as { expected?: string }).expected === 'never');
      expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
      expect(issue!.message).toContain('`view.pageName` was removed');
      expect(issue!.path.join('.')).toBe('pageName');
    });

    it('an ordinary grid view still parses — the lit control for the two refusals above', () => {
      expect(parse({ type: 'grid', columns: ['name'] }).success).toBe(true);
    });
  });

  // An UNRELATED bad value must keep zod's own message: the error map is keyed
  // on `issue.input` precisely so only the value that used to be legal gets the
  // "was removed" text. Without this, a map that returned the prescription
  // unconditionally would pass every pin above and mislead every other typo.
  it('does not hand the removal prescription to an unrelated invalid `type`', () => {
    const r = ListViewSchema.safeParse({ type: 'gridd', columns: ['name'] });
    expect(r.success).toBe(false);
    const messages = (r as { error: z.ZodError }).error.issues.map((i) => i.message).join('\n');
    expect(messages).not.toContain('was removed from the list-view `type` enum');
  });

  // The prescription is the migration doc for whoever hits it, so it closes
  // with the house `os migrate meta` sentence — pinned class-wide for the
  // tombstone by `retired-key-migrate-sentence.test.ts`, and pinned here for
  // the enum-value half, which that scanner also judges.
  it('both prescriptions carry the pinned migrate sentence', () => {
    const collect = (body: Record<string, unknown>): string => {
      const r = ListViewSchema.safeParse(body);
      return r.success ? '' : r.error.issues.map((i) => i.message).join('\n');
    };
    for (const body of [{ type: 'page', columns: [] }, { type: 'grid', pageName: 'p', columns: [] }]) {
      expect(collect(body)).toContain(
        'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
      );
    }
  });

  // `columns` stays REQUIRED on the list arm. The union tells its list and form
  // overlay members apart by "no required `columns`, disjoint `type` enum" with
  // the list arm tried first, so relaxing it would let a flattened FORM overlay
  // match the list arm and have its `sections` stripped. The page mount was the
  // one view type that made `columns: []` look like a wart worth relaxing; it
  // is gone, and the property it would have broken is pinned here regardless.
  //
  // [ADR-0159 D7] Since protocol 19 the form overlay member is gone, so the
  // property is: a flattened FORM body never matches the list arm with its
  // `sections` stripped. It is refused whole, at `viewKind`.
  it('still never lets a flattened FORM overlay pass as a list overlay', () => {
    const form = ViewMetadataSchema.safeParse({
      name: 'crm_lead.edit',
      object: 'crm_lead',
      viewKind: 'form',
      type: 'simple',
      sections: [{ label: 'Basics', fields: [{ field: 'name' }] }],
    });
    expect(form.success).toBe(false);
    expect(JSON.stringify(form.error?.issues)).toContain("`view.viewKind: 'form'` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)");
  });

  // `page` was never a visualization users could switch to, and it must not
  // become one on the way out either.
  it('does NOT add `page` to the visualization switcher whitelist', () => {
    expect(VisualizationTypeSchema.safeParse('page').success).toBe(false);
  });
});

// ============================================================================
// [#13817] `allowedVisualizations` ⇄ `calendar` — calendar in the switcher
// requires `calendar.startDateField` (ruled on #13748, option A; spec half)
// ============================================================================

/**
 * Walk `invalid_union` wrappers and return every issue, nested arms included.
 *
 * Module-scoped (#16577) because two blocks need it: the #13817 refusals below
 * and the `type: 'calendar'` scope pins further down. At the overlay door the
 * union wraps a SHAPE failure in `invalid_union` with the per-arm truth nested
 * one level down, so a search that reads only the top level finds nothing and
 * reports it as "no such issue" rather than "issue is one level down".
 */
const flattenUnionIssues = (issues: z.ZodIssue[]): z.ZodIssue[] =>
  issues.flatMap((i) => {
    const nested = (i as unknown as { errors?: z.ZodIssue[][] }).errors;
    return i.code === 'invalid_union' && Array.isArray(nested)
      ? [i, ...flattenUnionIssues(nested.flat())]
      : [i];
  });

// ============================================================================
// [#16885] The RETIRED `navigation.view` binding — declared, consumed, wrong
// ============================================================================

/**
 * `navigation.view` promised "the form view to use for details", and nothing
 * from spec to console ever resolved a view BY NAME: its one read in the
 * shipped console put the value in the SECOND argument of `onNavigate` — the
 * slot that otherwise carries the navigation-MODE token — so an authored name
 * substituted for the mode instead of selecting a view. Retired under ADR-0049
 * enforce-or-remove by maintainer ruling 2026-09-13 (director decision batch
 * #126 item 4, option B).
 *
 * The refusal is pinned at all three doors, and the five surviving keys of the
 * same block are pinned ACCEPTING beside it — separately and together. That
 * second half is not ceremony: a tombstone that also broke its live siblings
 * would satisfy every refusal assertion above while being a different and
 * larger bug, and `navigation` is one `strictObject`, so the blast radius of a
 * mistake here is the whole block.
 */
describe('ListViewSchema — the RETIRED `navigation.view` binding', () => {
  describe.each(viewDoorsCarryingObjectLevelChecks)('%s', (_label, parse) => {
    it('REFUSES `navigation.view` with the tombstone prescription, not a bare unknown-key report', () => {
      const r = parse({ type: 'grid', columns: ['name'], navigation: { view: 'summary_view' } });
      expect(r.success).toBe(false);
      // Select the TOMBSTONE issue by the SHAPE `retiredKey()` raises rather
      // than by its text — the overlay door also carries that text on the union
      // WRAPPER (path `[]`), so a text-only find is satisfied by either, and
      // this pin's subject is that the refusal is raised AT THE KEY the author
      // wrote, which needs the issue that has a path.
      const issue = flattenUnionIssues((r as { error: z.ZodError }).error.issues)
        .find((i) => (i as { expected?: string }).expected === 'never');
      expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
      expect(issue!.message).toContain('`view.list.navigation.view` was removed');
      // The prescription must name the ROUTE, not merely the removal: a bare
      // "this key is gone" leaves the author with the want that made them write
      // it. Page assignment is where a chosen detail layout belongs.
      expect(issue!.message).toContain('`record` page');
      expect(issue!.message).toContain('`isDefault`');
      expect(issue!.path.join('.')).toBe('navigation.view');
    });

    it("still ACCEPTS `navigation: { mode: 'page' }` — the lit control for the refusal above", () => {
      expect(parse({ type: 'grid', columns: ['name'], navigation: { mode: 'page' } }).success).toBe(true);
    });

    it('still ACCEPTS every surviving key of the same block, one at a time and all together', () => {
      const survivors = {
        mode: 'drawer',
        preventNavigation: false,
        openNewTab: false,
        size: 'lg',
        width: '600px',
      } as const;
      for (const [key, value] of Object.entries(survivors)) {
        const r = parse({ type: 'grid', columns: ['name'], navigation: { [key]: value } });
        expect(r.success, `${key}: ${JSON.stringify(r.success ? null : (r as { error: z.ZodError }).error.issues)}`)
          .toBe(true);
      }
      expect(parse({ type: 'grid', columns: ['name'], navigation: { ...survivors } }).success).toBe(true);
    });
  });

  // The tombstone must not become the answer for every navigation typo. An
  // unrelated unknown key keeps the ordinary closed-shape report, which is what
  // tells the author it is unrecognised rather than retired — the failure mode
  // `acceptsNothing()` exists for, one message over.
  it('does not hand the removal prescription to an unrelated unknown navigation key', () => {
    const r = ListViewSchema.safeParse({ type: 'grid', columns: ['name'], navigation: { placement: 'right' } });
    expect(r.success).toBe(false);
    const messages = flattenUnionIssues((r as { error: z.ZodError }).error.issues)
      .map((i) => i.message).join('\n');
    expect(messages).not.toContain('`view.list.navigation.view` was removed');
    // ...and it must not SUGGEST the tombstoned key either: `view` is still in
    // `Object.keys(shape)` and is 4 edits from `placement`, so the guard that
    // keeps a dead key out of the suggester is load-bearing here.
    expect(messages).not.toMatch(/Did you mean[^\n]*`view`/);
  });

  // A `navigation` block that carries only live keys parses byte-for-byte as it
  // did before the retirement — the property the semantic TODO promises.
  it('leaves a live-only navigation block byte-identical after parse', () => {
    const r = ListViewSchema.safeParse({
      type: 'grid',
      columns: ['name'],
      navigation: { mode: 'drawer', size: 'lg' },
    });
    expect(r.success).toBe(true);
    expect((r as { data: { navigation?: Record<string, unknown> } }).data.navigation)
      .toMatchObject({ mode: 'drawer', size: 'lg' });
    expect((r as { data: { navigation?: Record<string, unknown> } }).data.navigation)
      .not.toHaveProperty('view');
  });
});

describe("ListViewSchema — calendar in `appearance.allowedVisualizations` requires the `calendar:` block", () => {
  // The same three doors, and since #17063 this is the ONLY object-level check
  // they carry — it is attached at three separate points for the zod-4 reason,
  // and a missing re-attachment is invisible (the door keeps accepting, which
  // reads as "no rule violated" rather than "no rule ran"). The overlay door is
  // `PUT /api/v1/meta/view`, the one a Studio tenant or an MCP/AI author has.
  describe.each(viewDoorsCarryingObjectLevelChecks)('%s', (_label, parse) => {
    it("REFUSES 'calendar' in allowedVisualizations with no `calendar:` block, naming `calendar.startDateField`", () => {
      const r = parse({
        type: 'grid',
        columns: ['name'],
        appearance: { allowedVisualizations: ['grid', 'calendar'] },
      });
      expect(r.success).toBe(false);
      const issue = (r as { error: z.ZodError }).error.issues
        .find((i) => i.path.join('.').endsWith('calendar'));
      expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
      expect(issue!.message).toContain('calendar: { startDateField:');
      expect(issue!.message).toContain('allowedVisualizations');
    });

    it('REFUSES a `calendar:` block that lacks `startDateField` when calendar is allowed', () => {
      const r = parse({
        type: 'grid',
        columns: ['name'],
        appearance: { allowedVisualizations: ['grid', 'calendar'] },
        calendar: { titleField: 'subject' },
      });
      expect(r.success).toBe(false);
      // The block schema itself owns this refusal (`startDateField` is its one
      // required key), so the issue lands inside the block. At the overlay
      // door the union wraps a shape failure in `invalid_union` with the
      // per-arm truth nested one level down (a refinement-only failure
      // surfaces flat, a shape failure does not — the documented behavior
      // `diagnoseViewMetadata` exists to unwrap), so search nested arms too.
      const flat = flattenUnionIssues((r as { error: z.ZodError }).error.issues);
      const issue = flat.find((i) => i.path.join('.').endsWith('calendar.startDateField'));
      expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
    });

    it('accepts calendar-in-switcher with `calendar: { startDateField }` — nothing more required', () => {
      const r = parse({
        type: 'grid',
        columns: ['name'],
        appearance: { allowedVisualizations: ['grid', 'calendar'] },
        calendar: { startDateField: 'due_date' },
      });
      expect(r.success, r.success === false ? JSON.stringify((r as unknown as { error: z.ZodError }).error.issues) : '').toBe(true);
    });

    it("accepts a switcher WITHOUT 'calendar' and no block — unchanged", () => {
      const r = parse({
        type: 'grid',
        columns: ['name'],
        appearance: { allowedVisualizations: ['grid', 'kanban'] },
      });
      expect(r.success).toBe(true);
    });

    it('accepts a view with no `appearance` at all — unchanged', () => {
      const r = parse({ type: 'grid', columns: ['name'] });
      expect(r.success).toBe(true);
    });
  });

  // ⚠️ Scope pin: `calendar` only — the measured defect (#13748). A timeline
  // switcher entry with no `timeline:` block still parses; whether it has the
  // same shape is a separate finding to measure first, not a rider here.
  it("does NOT extend the requirement to 'timeline' — unmeasured, out of scope", () => {
    const r = ListViewSchema.safeParse({
      type: 'grid',
      columns: ['name'],
      appearance: { allowedVisualizations: ['grid', 'timeline'] },
    });
    expect(r.success).toBe(true);
  });
});

// ============================================================================
// [#16577] The OTHER route to a calendar — `type: 'calendar'`. SCOPE PIN.
//
// #13817 gates ONE axis: `appearance.allowedVisualizations` includes
// `'calendar'`. A view can also ask for a calendar by BEING one —
// `type: 'calendar'` — and that axis is deliberately NOT gated here. The
// disposition was undocumented and therefore unreadable as a decision; these
// pins make it one, exactly as the `timeline` scope pin above does for the
// other visualizations.
//
// ## Measured, at every door, before this block was written
//
// | body                                         | 3 schema doors | `checkViewCompleteness` |
// |----------------------------------------------|----------------|-------------------------|
// | `allowedVisualizations: ['calendar']`, no blk | REFUSED        | no finding              |
// | `type: 'calendar'`, no `calendar:` block      | CLEAN          | **warning**             |
//
// So the axis is not unwatched — the two axes are carried by two doors with
// complementary coverage, at two severities. The door that decides
// `type: 'calendar'` is `checkViewCompleteness`'s `VIEW_BINDING_BLOCKS`
// (`packages/spec/src/kernel/functional-completeness.ts`), which warns rather
// than refuses under the ADR-0078 §1 rubric this file's `page` note already
// cites: refuse what renders NOTHING, warn what degrades.
//
// ⛔ Whether that severity should be escalated for `calendar` is NOT ruled
// here. #13748's own ruling says extensions of this guard are separate
// findings to measure first, not riders — the same sentence the `timeline`
// scope pin above records. Escalating would REFUSE a shape 17.3.0 accepts, so
// it is a published-surface narrowing and belongs to a ruling, not to a pin.
// ============================================================================

describe("ListViewSchema — the `type: 'calendar'` axis is NOT gated by the `allowedVisualizations` check (ruled: a completeness warning)", () => {
  describe.each(viewDoorsCarryingObjectLevelChecks)('%s', (_label, parse) => {
    it("ACCEPTS `type: 'calendar'` with no `calendar:` block — the axis the `allowedVisualizations` check does not gate", () => {
      const r = parse({ type: 'calendar', columns: ['name'] });
      expect(r.success, r.success === false ? JSON.stringify((r as unknown as { error: z.ZodError }).error.issues) : '').toBe(true);
    });

    // The asymmetry is the BLOCK schema's, not the guard's: writing the block
    // is what makes `startDateField` required. Omitting the block skips that
    // schema entirely, which is why the two rows above differ.
    it("REFUSES `type: 'calendar'` + `calendar: {}` at `calendar.startDateField` — CalendarConfigSchema's own required key", () => {
      const r = parse({ type: 'calendar', columns: ['name'], calendar: {} });
      expect(r.success).toBe(false);
      const flat = flattenUnionIssues((r as { error: z.ZodError }).error.issues);
      const issue = flat.find((i) => i.path.join('.').endsWith('calendar.startDateField'));
      expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
    });
  });

  // The door that DOES carry this axis, named here so the split above is
  // readable from either side. A change of severity there fails this pin.
  it('is carried by `checkViewCompleteness` instead — at WARNING severity', () => {
    const findings = checkViewCompleteness({ type: 'calendar', columns: ['name'] });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('warning');
    expect(findings[0]!.path).toBe('calendar');
  });

  // The complement, and the reason neither door is redundant: the completeness
  // check reads `type` only, so the axis #13817 gates is invisible to it.
  it('and `checkViewCompleteness` does NOT see the allowedVisualizations axis', () => {
    expect(checkViewCompleteness({
      type: 'grid',
      columns: ['name'],
      appearance: { allowedVisualizations: ['grid', 'calendar'] },
    })).toEqual([]);
  });
});

// ============================================================================
// [#16577] `viewType` is NOT a second spelling of `type` — measured, pinned.
//
// The finding that opened #16577 cited `viewType: 'calendar'` as a second way
// in. At the spec's doors it is not one, and the two authoring doors and the
// runtime write door disagree about HOW it fails — which is the part worth
// pinning, because one of the two is a silent downgrade.
// ============================================================================

describe('ListViewSchema — `viewType` is not a spelling of `type`', () => {
  it('is an UNKNOWN key at the two authoring doors — refused, not aliased', () => {
    for (const [label, parse] of [
      ['ListViewSchema', (b: Record<string, unknown>) => ListViewSchema.safeParse(b)],
      ['ObjectListViewSchema', (b: Record<string, unknown>) => ObjectListViewSchema.safeParse(b)],
    ] as const) {
      const r = parse({ viewType: 'calendar', columns: ['name'] });
      expect(r.success, label).toBe(false);
      const issue = (r as { error: z.ZodError }).error.issues.find((i) => i.code === 'unrecognized_keys');
      expect(issue, `${label}: ${JSON.stringify((r as { error: z.ZodError }).error.issues)}`).toBeDefined();
    }
  });

  // The overlay door is `PUT /api/v1/meta/view` — the only door a Studio
  // tenant or an MCP/AI author has. It used to be `.strip()`ed, so `viewType`
  // was DROPPED there and the view parsed as the defaulted `type: 'grid'`: an
  // author who spelled the retired alias got a 200 and a grid, never a
  // calendar. [#26711] The door is closed now and refuses it by name, like the
  // two authoring doors — accepted-and-ignored was the failure mode this
  // file's `VIEW_HISTORY` exists to record.
  it('is an UNKNOWN key at the overlay write door too — refused, not dropped', () => {
    const r = VIEW_METADATA_MEMBERS.listOverlay.safeParse({
      object: 'crm_lead', viewKind: 'list', viewType: 'calendar', columns: ['name'],
    });
    expect(r.success).toBe(false);
    const issue = (r as { error: z.ZodError }).error.issues.find((i) => i.code === 'unrecognized_keys');
    expect((issue as { keys?: string[] } | undefined)?.keys).toEqual(['viewType']);
  });
});


// ============================================================================
// [#19228] One row bound per view: `pagination.pageSize`. No per-kind view
// config declares a `limit` of its own, so a view never carries two row bounds
// with no declared precedence between them.
// ============================================================================

describe('view row bound — `pagination.pageSize` is the one bound; no per-kind `limit` on the view configs', () => {
  it('refuses `limit` BY NAME on each per-kind view config', () => {
    const PER_KIND = [
      ['gallery', GalleryConfigSchema as unknown as z.ZodTypeAny],
      ['kanban', KanbanConfigSchema as unknown as z.ZodTypeAny],
      ['timeline', TimelineConfigSchema as unknown as z.ZodTypeAny],
      ['gantt', GanttConfigSchema as unknown as z.ZodTypeAny],
      ['calendar', CalendarConfigSchema as unknown as z.ZodTypeAny],
      ['map', ListMapConfigSchema as unknown as z.ZodTypeAny],
      ['tree', TreeConfigSchema as unknown as z.ZodTypeAny],
    ] as const;

    for (const [label, schema] of PER_KIND) {
      const result = schema.safeParse({ limit: 10 });
      expect(result.success, label).toBe(false);
      // Asserted on the REFUSED KEY LIST rather than on a stringified issue:
      // when the key is accepted there is no issue to stringify, and the red
      // then reads as an argument-type complaint instead of as a statement
      // about this view type.
      const refused = ((result as { error?: z.ZodError }).error?.issues ?? [])
        .filter((issue) => issue.code === 'unrecognized_keys')
        .flatMap((issue) => (issue as unknown as { keys?: string[] }).keys ?? []);
      expect(refused, `${label} accepts a per-kind row ceiling it should not declare`)
        .toContain('limit');
    }
  });
});

/**
 * [#34382] The timesheet list view: its binding block's bounds, and the door
 * check that a `type: 'timesheet'` view declares one.
 *
 * `TimesheetConfigSchema` is strict and requires all three keys; `rowFields`
 * names 1 to 3 fields. A `type: 'timesheet'` view with no block renders only
 * the "configuration required" screen, so `checkListViewTimesheetBinding`
 * refuses it at `timesheet` at every list-view door, beside the chart-binding
 * check. Both halves are pinned here so neither can be quietly relaxed
 * (ADR-0078 §6).
 */
describe('TimesheetConfigSchema and the timesheet binding (#34382)', () => {
  const BLOCK = { rowFields: ['project'], dateField: 'work_date', valueField: 'hours' } as const;
  const paths = (r: { success: boolean; error?: z.ZodError }) =>
    r.success ? [] : flattenUnionIssues(r.error!.issues).map((i) => i.path.join('.'));

  it('accepts a block of one to three row fields with a date field and a value field', () => {
    expect(TimesheetConfigSchema.safeParse(BLOCK).success).toBe(true);
    expect(TimesheetConfigSchema.safeParse({ ...BLOCK, rowFields: ['project', 'task', 'phase'] }).success).toBe(true);
  });

  it('refuses no row fields and four row fields', () => {
    expect(paths(TimesheetConfigSchema.safeParse({ ...BLOCK, rowFields: [] }))).toContain('rowFields');
    expect(paths(TimesheetConfigSchema.safeParse({ ...BLOCK, rowFields: ['a', 'b', 'c', 'd'] }))).toContain('rowFields');
  });

  it.each(['rowFields', 'dateField', 'valueField'] as const)('refuses a block missing `%s`', (key) => {
    const { [key]: _dropped, ...rest } = BLOCK;
    expect(paths(TimesheetConfigSchema.safeParse(rest))).toContain(key);
  });

  it('refuses an unknown key in the block', () => {
    const r = TimesheetConfigSchema.safeParse({ ...BLOCK, weekStart: 'monday' });
    expect(r.success).toBe(false);
  });

  describe.each(viewDoorsCarryingObjectLevelChecks)('%s', (_label, parse) => {
    it("REFUSES `type: 'timesheet'` with no `timesheet` block, at `timesheet`", () => {
      const r = parse({ type: 'timesheet', columns: ['project'] });
      expect(r.success).toBe(false);
      const issue = flattenUnionIssues((r as { error: z.ZodError }).error.issues)
        .find((i) => i.path.join('.') === 'timesheet');
      expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
      expect(issue!.message).toContain("`type: 'timesheet'` but declares no `timesheet` block");
    });

    it('ACCEPTS the same view once it binds a block — the lit control', () => {
      const r = parse({ type: 'timesheet', columns: ['project'], timesheet: BLOCK });
      expect(r.success, JSON.stringify(r.success ? null : (r as { error: z.ZodError }).error.issues)).toBe(true);
    });

    it('does not judge a block-less view of another type', () => {
      expect(parse({ type: 'grid', columns: ['project'] }).success).toBe(true);
    });
  });
});
