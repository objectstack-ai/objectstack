/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import {
  buildDefaultPageSchema,
  buildDefaultHeader,
  buildDefaultActions,
  buildDefaultHighlights,
  buildDefaultTabs,
  buildDefaultDiscussion,
  buildDefaultAttachments,
  detectStatusField,
  deriveStages,
  declaredStageKinds,
  deriveHighlightFields,
  deriveFieldGroupDetailSections,
  resolveDetailSections,
  type ObjectDefLike,
} from '../buildDefaultPageSchema';

/**
 * A page component's props live in the node's `properties` bag — the spec's
 * canonical carrier, and since **ADR-0089 D3a** closed `PageComponentSchema`
 * with `.strict()`, the only spelling the server accepts on a page write
 * (objectui#4232: the flat spelling made Studio's page-create PUT fail, so no
 * page row was ever stored).
 *
 * Deliberately NOT tolerant — no `?? node` fallback to a top-level read. A
 * regression to the flat spelling turns every assertion reached through these
 * two helpers red, instead of quietly passing on the shape the server refuses.
 * The payload is pinned against the real spec schema in
 * `buildDefaultPageSchema.strictPayload.test.ts`.
 */
const props = (node: any): Record<string, any> => node?.properties ?? {};
/** A `page:tabs` node's tab items, out of that same bag. */
const tabItems = (node: any): any[] => props(node).items ?? [];

const leadDef: ObjectDefLike = {
  name: 'lead',
  label: 'Lead',
  fields: {
    first_name: { name: 'first_name', label: 'First Name', type: 'text' },
    last_name: { name: 'last_name', label: 'Last Name', type: 'text' },
    email: { name: 'email', label: 'Email', type: 'email' },
    phone: { name: 'phone', label: 'Phone', type: 'phone' },
    rating: { name: 'rating', label: 'Rating', type: 'text' },
    source: { name: 'source', label: 'Source', type: 'text' },
    owner_id: { name: 'owner_id', label: 'Owner', type: 'lookup' },
    status: {
      name: 'status',
      label: 'Status',
      type: 'picklist',
      options: [
        { value: 'new', label: 'New' },
        { value: 'contacted', label: 'Contacted' },
        { value: 'qualified', label: 'Qualified' },
      ],
    },
    created_at: { name: 'created_at', label: 'Created', type: 'datetime' },
  },
};

describe('detectStatusField', () => {
  it('returns null for undefined def', () => {
    expect(detectStatusField(undefined)).toBeNull();
  });

  it('honours explicit stageField', () => {
    expect(detectStatusField({ stageField: 'pipeline', fields: { pipeline: {} } }))
      .toBe('pipeline');
  });

  it('picks status by name', () => {
    expect(detectStatusField(leadDef)).toBe('status');
  });

  it('falls back to stage / state / phase', () => {
    expect(detectStatusField({ fields: { stage: {} } })).toBe('stage');
    expect(detectStatusField({ fields: { state: {} } })).toBe('state');
    expect(detectStatusField({ fields: { phase: {} } })).toBe('phase');
  });

  it('detects by type=status when no canonical name present', () => {
    expect(
      detectStatusField({ fields: { lifecycle: { type: 'status' } } }),
    ).toBe('lifecycle');
  });

  it('returns null when nothing matches', () => {
    expect(detectStatusField({ fields: { foo: {} } })).toBeNull();
  });
});

describe('deriveStages', () => {
  it('returns null when statusField missing', () => {
    expect(deriveStages(leadDef, null)).toBeNull();
  });

  it('returns null when field has no options', () => {
    expect(deriveStages({ fields: { status: {} } }, 'status')).toBeNull();
  });

  it('maps picklist options to {value,label}', () => {
    expect(deriveStages(leadDef, 'status')).toEqual([
      { value: 'new', label: 'New' },
      { value: 'contacted', label: 'Contacted' },
      { value: 'qualified', label: 'Qualified' },
    ]);
  });

  // objectui#12907: the option's declared lifecycle `kind` rides onto the stage.
  const loanDef = {
    fields: {
      status: {
        options: [
          { value: 'borrowed', label: 'Borrowed', kind: 'open' as const },
          { value: 'returned', label: 'Returned', kind: 'won' as const },
          { value: 'overdue', label: 'Overdue', kind: 'lost' as const },
          { value: 'lost_card', label: 'Lost card' },
        ],
      },
    },
  };

  it('carries a declared won / lost kind as terminal; open and undeclared get none', () => {
    expect(deriveStages(loanDef, 'status')).toEqual([
      { value: 'borrowed', label: 'Borrowed' },
      { value: 'returned', label: 'Returned', terminal: 'won' },
      { value: 'overdue', label: 'Overdue', terminal: 'lost' },
      { value: 'lost_card', label: 'Lost card' },
    ]);
  });

  it('declaredStageKinds lists only the options that declare a kind', () => {
    expect(declaredStageKinds(loanDef, 'status')).toEqual(
      new Map([
        ['borrowed', 'open'],
        ['returned', 'won'],
        ['overdue', 'lost'],
      ]),
    );
    expect(declaredStageKinds(leadDef, 'status')).toBeNull();
    expect(declaredStageKinds(loanDef, null)).toBeNull();
  });
});

describe('deriveHighlightFields', () => {
  it('honours explicit objectDef.highlightFields', () => {
    expect(deriveHighlightFields({ ...leadDef, highlightFields: ['email', 'phone'] }, 'status'))
      .toEqual(['email', 'phone']);
  });

  it('caps explicit list at max', () => {
    expect(
      deriveHighlightFields(
        { ...leadDef, highlightFields: ['a', 'b', 'c', 'd', 'e', 'f'] },
        null,
        3,
      ),
    ).toEqual(['a', 'b', 'c']);
  });

  it('an object that declares no highlightFields gets none: nothing is guessed (objectstack#28868)', () => {
    // leadDef has owner_id, rating, source, phone and email, the names the
    // retired preferred-name walk picked first.
    expect(deriveHighlightFields(leadDef, 'status')).toEqual([]);
    expect(deriveHighlightFields({ fields: { foo: {}, bar: {}, baz: {} } }, null)).toEqual([]);
  });

  it('skips the record title field to avoid duplicating the page H1', () => {
    const def = {
      // The DECLARED role, ADR-0079's canonical pointer. This fixture used to
      // spell it `primaryField` — a `DetailViewSchema` key that no object
      // payload can carry, and whose read this module dropped in
      // objectui#7287.
      nameField: 'subject',
      highlightFields: ['subject', 'priority', 'status', 'due_date'],
      fields: {
        subject: {},
        priority: {},
        status: {},
        due_date: {},
        notes: {},
      },
    } as unknown as ObjectDefLike;
    // The declared list is the author's: only the title leaves it, the stage
    // field included in it stays.
    expect(deriveHighlightFields(def, 'status')).toEqual(['priority', 'status', 'due_date']);
  });
});

/**
 * `leadDef` with a declared strip. The strip is the declared list only
 * (objectstack#28868), so a case about the strip's node declares one.
 */
const declaredLeadDef: ObjectDefLike = { ...leadDef, highlightFields: ['email', 'phone', 'owner_id'] };

describe('buildDefaultPageSchema', () => {
  it('emits a record Page with the default template + main region', () => {
    const page = buildDefaultPageSchema(leadDef);
    expect(page.type).toBe('record');
    expect(page.pageType).toBe('record');
    expect(page.object).toBe('lead');
    // The spec retires `full-width` by name; a seed carrying it is refused at save.
    expect(page.template).toBe('default');
    expect(page.regions).toHaveLength(1);
    expect(page.regions[0].name).toBe('main');
  });

  it('emits page:header, page:tabs — no strip, no discussion footer (objectstack#35891, objectstack#27055)', () => {
    // A stage field and declared highlights: the default page still draws no
    // stage bar and no highlight strip (the maintainer, 2026-11-20:
    // 「把阶段条和关键字段条去掉」). The stage is the header's status tag.
    const types = buildDefaultPageSchema(declaredLeadDef).regions[0].components.map(
      (c: any) => c.type,
    );
    // The discussion is part of the timeline stream, the Timeline tab.
    expect(types).toEqual(['page:header', 'page:tabs']);
  });

  it('control: buildDefaultHighlights, for a page that places the strip itself, still emits both blocks', () => {
    const types = buildDefaultHighlights(declaredLeadDef).map((c: any) => c.type);
    expect(types).toEqual(['record:highlights', 'record:path']);
  });

  it('hideDiscussion drops the timeline stream (objectstack#27055)', () => {
    const page = buildDefaultPageSchema(leadDef, { hideDiscussion: true });
    const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
    expect(tabItems(tabs).map((t: any) => t.value)).toEqual(['details']);
  });

  it('options override auto-derivation (the strip sub-builder)', () => {
    const strip = buildDefaultHighlights(leadDef, {
      highlightFields: ['email'],
      statusField: 'rating',
      stages: [{ value: 'hot', label: 'Hot' }],
    });
    const hl = strip.find((c: any) => c.type === 'record:highlights');
    const path = strip.find((c: any) => c.type === 'record:path');
    expect(props(hl).fields).toEqual(['email']);
    expect(props(path).statusField).toBe('rating');
    expect(props(path).stages).toEqual([{ value: 'hot', label: 'Hot' }]);
  });

  it('page:header.recordChrome is always true on the synthesized page', () => {
    const header = buildDefaultPageSchema(leadDef).regions[0].components[0];
    expect(props(header).recordChrome).toBe(true);
  });

  it('page:tabs always carries the Overview tab (value details) containing record:details, then the Timeline (objectstack#35595)', () => {
    const tabs = buildDefaultPageSchema(leadDef).regions[0].components.find(
      (c: any) => c.type === 'page:tabs',
    );
    expect(tabItems(tabs).map((t: any) => t.value)).toEqual(['details', 'timeline']);
    expect(tabItems(tabs)[0].label).toBe('Overview');
    expect(tabItems(tabs)[0].children[0].type).toBe('record:details');
    // The Timeline tab is the one stream: a record:activity (objectstack#27055).
    expect(tabItems(tabs)[1].children.map((c: any) => c.type)).toEqual(['record:activity']);
  });

  it('handles undefined def gracefully', () => {
    const page = buildDefaultPageSchema(undefined);
    expect(page.type).toBe('record');
    expect(page.object).toBeUndefined();
    const types = page.regions[0].components.map((c: any) => c.type);
    // page:header + page:tabs; no highlights / path because the def is empty.
    expect(types).toEqual(['page:header', 'page:tabs']);
  });

  describe('slice 4 — headerActions / related / activity / history', () => {
    it('embeds headerActions into page:header.actions instead of a separate quick_actions node', () => {
      const page = buildDefaultPageSchema(leadDef, {
        headerActions: [
          { name: 'edit', label: 'Edit', locations: ['record_page'] },
        ],
      });
      const types = page.regions[0].components.map((c: any) => c.type);
      expect(types[0]).toBe('page:header');
      // No separate record:quick_actions sibling — actions live on the header.
      expect(types).not.toContain('record:quick_actions');
      const header = page.regions[0].components[0];
      expect(Array.isArray(props(header).actions)).toBe(true);
      expect(props(header).actions).toHaveLength(1);
      expect(props(header).actions[0].name).toBe('edit');
    });

    it('omits header.actions when headerActions empty or absent', () => {
      const noOpt = buildDefaultPageSchema(leadDef);
      const emptyOpt = buildDefaultPageSchema(leadDef, { headerActions: [] });
      const header1 = noOpt.regions[0].components[0];
      const header2 = emptyOpt.regions[0].components[0];
      expect(props(header1).actions).toBeUndefined();
      expect(props(header2).actions).toBeUndefined();
    });

    it('emits Related tab with one record:related_list per entry', () => {
      const page = buildDefaultPageSchema(leadDef, {
        // The Related tab is the default home for related lists; the
        // synthesized page emits no reference rail (objectstack#27055).
        related: [
          {
            objectName: 'task',
            relationshipField: 'lead_id',
            title: 'Tasks',
            limit: 10,
          },
          {
            objectName: 'note',
            relationshipField: 'parent_id',
          },
        ],
      });
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      // Overview, one tab per related list (objectstack#35595), then the
      // Timeline — 动态 is last for every object (objectstack#34590).
      expect(tabItems(tabs).map((t: any) => t.value)).toEqual([
        'details',
        'related:task.lead_id',
        'related:note.parent_id',
        'timeline',
      ]);
      expect(tabItems(tabs)[1].label).toBe('Tasks');
      // A list without a title is labelled with its object name.
      expect(tabItems(tabs)[2].label).toBe('note');
      expect(tabItems(tabs)[1].children).toHaveLength(1);
      expect(tabItems(tabs)[1].children[0].type).toBe('record:related_list');
      expect(props(tabItems(tabs)[1].children[0]).objectName).toBe('task');
      expect(props(tabItems(tabs)[1].children[0]).relationshipField).toBe('lead_id');
      expect(props(tabItems(tabs)[1].children[0]).limit).toBe(10);
      // A tab holds ONE table: no tab merges two lists, so each can carry its count.
      expect(tabItems(tabs).filter((t: any) => t.children.filter((c: any) => c.type === 'record:related_list').length > 1)).toEqual([]);
    });

    it('draws an isPrimary related list as a body table of the Details tab (objectstack#27055)', () => {
      const tabs = buildDefaultTabs(leadDef, {
        related: [
          { objectName: 'opportunity', relationshipField: 'lead_id', title: 'Opportunities', isPrimary: true },
        ],
      });
      const labels = tabItems(tabs).map((t: any) => t.label);
      expect(labels).toEqual(['Overview', 'Activity stream']);
      expect(tabItems(tabs)[0].children.map((c: any) => c.type)).toContain('record:related_list');
    });

    it('draws primary lists in the body and gives each other list a tab of its own (objectstack#35595)', () => {
      const tabs = buildDefaultTabs(leadDef, {
        related: [
          { objectName: 'opportunity', relationshipField: 'lead_id', title: 'Opportunities', isPrimary: true },
          { objectName: 'task', relationshipField: 'lead_id', title: 'Tasks' },
          { objectName: 'note', relationshipField: 'parent_id', title: 'Notes' },
        ],
      });
      const labels = tabItems(tabs).map((t: any) => t.label);
      expect(labels).toEqual(['Overview', 'Tasks', 'Notes', 'Activity stream']);
      expect(tabItems(tabs).slice(1, 3).map((t: any) => t.children.map((c: any) => props(c).objectName))).toEqual([
        ['task'],
        ['note'],
      ]);
    });

    it('emits no reference rail and no aside region, keeping the lists as tabs', () => {
      const page = buildDefaultPageSchema(leadDef, {
        related: [
          { objectName: 'task', relationshipField: 'lead_id' },
          { objectName: 'note', relationshipField: 'parent_id' },
        ],
      });
      // One region: the opt-in rail and the `rightRail` slot are gone
      // (objectstack#27055, ADR-0085).
      expect(page.regions.map((r: any) => r.name)).toEqual(['main']);
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      const values = tabItems(tabs).map((t: any) => t.value);
      expect(values).toContain('related:task.lead_id');
      expect(values).toContain('related:note.parent_id');
    });

    it('the timeline is ONE stream: no Activity or History tab (objectstack#27055)', () => {
      const page = buildDefaultPageSchema(leadDef);
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      const values = tabItems(tabs).map((t: any) => t.value);
      expect(values).not.toContain('activity');
      expect(values).not.toContain('history');
      const timeline = tabItems(tabs).find((t: any) => t.value === 'timeline');
      expect(timeline.label).toBe('Activity stream');
      expect(timeline.children[0]).toEqual({
        type: 'record:activity',
        properties: { showCompleted: true, enableThreading: true, enableReactions: true },
      });
    });

    it('every object puts its Timeline last — a worked one and any other (objectstack#34590, superseding objectstack#27524 Target 5)', () => {
      const related = [{ objectName: 'task', relationshipField: 'lead_id' }];
      const worked = { ...leadDef, stageField: 'status' } as ObjectDefLike;
      const workedTabs = buildDefaultPageSchema(worked, { related }).regions[0].components.find((c: any) => c.type === 'page:tabs');
      expect(tabItems(workedTabs).map((t: any) => t.value)).toEqual(['details', 'related:task.lead_id', 'timeline']);
      const plainTabs = buildDefaultPageSchema(leadDef, { related }).regions[0].components.find((c: any) => c.type === 'page:tabs');
      expect(tabItems(plainTabs).map((t: any) => t.value)).toEqual(['details', 'related:task.lead_id', 'timeline']);
    });

    it('Overview / the lists / Approvals / Timeline tab order is stable (objectstack#34590, objectstack#35595)', () => {
      const page = buildDefaultPageSchema(leadDef, {
        related: [{ objectName: 'task', relationshipField: 'lead_id' }],
        approvals: { count: 1 },
      });
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      // (objectstack#34590 supersedes objectstack#27524 Targets 5 and 8: 「「动态」在最后」)
      expect(tabItems(tabs).map((t: any) => t.label)).toEqual([
        'Overview',
        'task',
        'Approvals',
        'Activity stream',
      ]);
    });

  });

  describe('slice I — slot overrides', () => {
    it('replaces the page:header node when slots.header is provided', () => {
      const page = buildDefaultPageSchema(leadDef, {
        slots: { header: { type: 'div', children: 'Custom Header' } },
      });
      const first = page.regions[0].components[0];
      expect(first.type).toBe('div');
      expect(first.children).toBe('Custom Header');
      // header slot should suppress the default page:header
      const hasDefaultHeader = page.regions[0].components.some(
        (c: any) => c.type === 'page:header',
      );
      expect(hasDefaultHeader).toBe(false);
    });

    it('accepts an array slot and flattens it in place', () => {
      const page = buildDefaultPageSchema(leadDef, {
        slots: {
          header: [
            { type: 'div', id: 'banner' },
            { type: 'page:header' },
          ],
        },
      });
      const types = page.regions[0].components.slice(0, 2).map((c: any) => c.type);
      expect(types).toEqual(['div', 'page:header']);
    });

    it('actions slot overrides even when headerActions is empty', () => {
      const page = buildDefaultPageSchema(leadDef, {
        slots: { actions: { type: 'div', id: 'custom-bar' } },
      });
      const hasCustom = page.regions[0].components.some(
        (c: any) => c.type === 'div' && c.id === 'custom-bar',
      );
      expect(hasCustom).toBe(true);
    });

    it('highlights slot places the strip the page draws (the default page draws none, objectstack#35891)', () => {
      const page = buildDefaultPageSchema(leadDef, {
        slots: { highlights: { type: 'div', id: 'custom-strip' } },
      });
      const has = (t: string, id?: string) =>
        page.regions[0].components.some(
          (c: any) => c.type === t && (id == null || c.id === id),
        );
      expect(has('div', 'custom-strip')).toBe(true);
      expect(has('record:highlights')).toBe(false);
      expect(has('record:path')).toBe(false);
    });

    it('details slot replaces only the Overview tab body, keeps other tabs', () => {
      const page = buildDefaultPageSchema(leadDef, {
        related: [{ objectName: 'task', relationshipField: 'lead_id' }],
        slots: { details: { type: 'div', id: 'custom-details' } },
      });
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      // (objectstack#34590 supersedes objectstack#27524 Targets 5 and 8: 「「动态」在最后」)
      expect(tabItems(tabs).map((t: any) => t.label)).toEqual([
        'Overview',
        'task',
        'Activity stream',
      ]);
      expect(tabItems(tabs)[0].children).toEqual([{ type: 'div', id: 'custom-details' }]);
      // record:details default body must be gone
      const firstBodyType = tabItems(tabs)[0].children[0].type;
      expect(firstBodyType).toBe('div');
    });

    it('reads no `tabs` slot: a stray one is ignored and the details slot applies (objectstack#27053)', () => {
      // The spec retired `slots.tabs` (a tombstone refuses it at parse), so the
      // synthesizer composes from the six live slots only. A slot map that
      // still carries one, unparsed, keeps the synthesized strip.
      const slotNode = { type: 'page:tabs', items: [{ label: 'Only', children: [] }] };
      const page = buildDefaultPageSchema(leadDef, {
        slots: {
          tabs: slotNode,
          details: { type: 'div', id: 'used' },
        } as any,
      });
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      expect(tabs).not.toBe(slotNode);
      expect(tabItems(tabs).map((t: any) => t.label)).not.toEqual(['Only']);
      expect(tabItems(tabs)[0].children).toEqual([{ type: 'div', id: 'used' }]);
    });

    it('discussion slot overrides even when hideDiscussion is true — as the Timeline tab (objectstack#27055)', () => {
      const page = buildDefaultPageSchema(leadDef, {
        hideDiscussion: true,
        slots: { discussion: { type: 'div', id: 'custom-discussion' } },
      });
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      const timeline = tabItems(tabs).find((t: any) => t.value === 'timeline');
      expect(timeline.children).toEqual([{ type: 'div', id: 'custom-discussion' }]);
    });

    it('omitted slots fall through to synth defaults', () => {
      const page = buildDefaultPageSchema(declaredLeadDef, {
        slots: { header: { type: 'div', id: 'h' } },
      });
      // header replaced, tabs (with the timeline stream) still default; no
      // strip is the default too (objectstack#35891)
      const types = page.regions[0].components.map((c: any) => c.type);
      expect(types).toEqual(['div', 'page:tabs']);
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      expect(tabItems(tabs).some((t: any) => t.value === 'timeline')).toBe(true);
    });
  });

  describe('slice I — sub-builders', () => {
    it('buildDefaultHeader returns a page:header node with recordChrome default true', () => {
      const node = buildDefaultHeader(leadDef);
      expect(node).toEqual({ type: 'page:header', properties: { recordChrome: true } });
    });

    it('buildDefaultActions returns null for empty actions list', () => {
      expect(buildDefaultActions(leadDef, [])).toBeNull();
      expect(buildDefaultActions(leadDef, undefined)).toBeNull();
    });

    it('buildDefaultActions returns a quick_actions node when actions are provided', () => {
      const node = buildDefaultActions(leadDef, [{ id: 'edit', label: 'Edit' }]);
      expect(node?.type).toBe('record:quick_actions');
      expect(props(node).location).toBe('record_page');
      expect(props(node).actions).toHaveLength(1);
    });

    it('buildDefaultHighlights returns [chips, path] when status field is present', () => {
      const nodes = buildDefaultHighlights(declaredLeadDef);
      const types = nodes.map((n) => n.type);
      expect(types).toContain('record:highlights');
      expect(types).toContain('record:path');
    });

    it('buildDefaultTabs emits Overview / the lists / Timeline in order (objectstack#34590, objectstack#35595)', () => {
      const tabs = buildDefaultTabs(leadDef, {
        related: [{ objectName: 'task', relationshipField: 'lead_id' }],
      });
      expect(tabs.type).toBe('page:tabs');
      expect(tabItems(tabs).map((t: any) => t.label)).toEqual([
        'Overview',
        'task',
        'Activity stream',
      ]);
    });

    it('buildDefaultDiscussion returns the record:discussion node', () => {
      expect(buildDefaultDiscussion()).toEqual({ type: 'record:discussion' });
    });

    it('buildDefaultAttachments returns the record:attachments node', () => {
      expect(buildDefaultAttachments()).toEqual({ type: 'record:attachments' });
    });
  });

  // objectstack#4358 — `enable.files` objects get a peer Attachments tab
  // (with a count badge derived by PageTabsRenderer) instead of the legacy
  // below-the-feed append that a growing timeline buried.
  describe('attachments tab (enable.files, objectstack#4358)', () => {
    const filesDef: ObjectDefLike = { ...leadDef, enable: { files: true } };

    it('no enable.files → no record:attachments anywhere', () => {
      const page = buildDefaultPageSchema(leadDef);
      expect(JSON.stringify(page)).not.toContain('record:attachments');
    });

    it('enable.files → an Attachments tab of its own holding record:attachments (objectstack#35595)', () => {
      const page = buildDefaultPageSchema(filesDef);
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      const attachments = tabItems(tabs).find((t: any) => t.value === 'attachments');
      expect(attachments.label).toBe('Attachments');
      expect(attachments.children).toEqual([{ type: 'record:attachments' }]);
      // CONTROL: no merged Related tab carries them any more.
      expect(tabItems(tabs).some((t: any) => t.value === 'related')).toBe(false);
    });

    it('the Attachments tab follows the lists\' tabs and precedes the Timeline (objectstack#35595)', () => {
      const tabs = buildDefaultTabs(filesDef, {
        related: [{ objectName: 'task', relationshipField: 'lead_id' }],
      });
      expect(tabItems(tabs).map((t: any) => t.value)).toEqual(['details', 'related:task.lead_id', 'attachments', 'timeline']);
      const task = tabItems(tabs).find((t: any) => t.value === 'related:task.lead_id');
      expect(task.children.map((c: any) => c.type)).toEqual(['record:related_list']);
    });

    it('hideAttachments suppresses the tab', () => {
      const page = buildDefaultPageSchema(filesDef, { hideAttachments: true });
      expect(JSON.stringify(page)).not.toContain('record:attachments');
    });

    it('a details slot override keeps the attachments', () => {
      const page = buildDefaultPageSchema(filesDef, {
        slots: { details: { type: 'div', id: 'custom-details' } },
      });
      expect(JSON.stringify(page)).toContain('record:attachments');
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      expect(tabItems(tabs)[0].children[0].id).toBe('custom-details');
    });
  });

  // objectui#3461 — records with approval requests get a peer Approvals tab
  // wrapping `record:approvals`, fed the host's LIVE approvals read through
  // the node payload so the tab and the header decision buttons can never
  // disagree. No requests → no option passed → no dead tab.
  describe('approvals tab (objectui#3461)', () => {
    const nodePayload = {
      approvals: { available: true, requests: [{ id: 'req_1' }], pendingRequest: null },
      currentUserId: 'u_1',
    };

    it('no approvals option → no record:approvals anywhere', () => {
      const page = buildDefaultPageSchema(leadDef);
      expect(JSON.stringify(page)).not.toContain('record:approvals');
    });

    it('approvals option → tabs carry an Approvals tab wrapping record:approvals with the payload', () => {
      const page = buildDefaultPageSchema(leadDef, {
        approvals: { count: 2, node: nodePayload },
      });
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      const tab = tabItems(tabs).find((t: any) => t.value === 'approvals');
      expect(tab).toBeDefined();
      expect(tab.label).toBe('Approvals');
      expect(tab.count).toBe(2);
      expect(tab.children).toEqual([{ type: 'record:approvals', properties: { ...nodePayload } }]);
    });

    it('the Approvals tab sits after the lists and Attachments and before the Timeline, for every object (objectstack#34590, objectstack#35595)', () => {
      const plain = buildDefaultTabs(leadDef, {
        related: [{ objectName: 'task', relationshipField: 'lead_id' }],
        approvals: { node: nodePayload },
      });
      expect(tabItems(plain).map((t: any) => t.value)).toEqual(['details', 'related:task.lead_id', 'approvals', 'timeline']);
      const worked = buildDefaultTabs({ ...leadDef, enable: { files: true } }, {
        related: [{ objectName: 'task', relationshipField: 'lead_id' }],
        approvals: { node: nodePayload },
      });
      expect(tabItems(worked).map((t: any) => t.value)).toEqual([
        'details',
        'related:task.lead_id',
        'attachments',
        'approvals',
        'timeline',
      ]);
    });

    it('a details slot override keeps the Approvals tab', () => {
      const page = buildDefaultPageSchema(leadDef, {
        approvals: { node: nodePayload },
        slots: { details: { type: 'div', id: 'custom-details' } },
      });
      const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
      expect(tabItems(tabs).some((t: any) => t.value === 'approvals')).toBe(true);
      expect(tabItems(tabs)[0].children[0].id).toBe('custom-details');
    });
  });

  // objectstack#36693 — the activity stream tab follows the object's switches
  // for its three sources, as Attachments follows `enable.files`: with the
  // discussion (`feeds`), the activity (`activities`) and the field changes
  // (`trackHistory`) all off there is nothing to draw, so no tab.
  describe('activity stream tab follows its sources (objectstack#36693)', () => {
    const allOff = { feeds: false, activities: false };
    const values = (page: any) =>
      tabItems(page.regions[0].components.find((c: any) => c.type === 'page:tabs')).map((t: any) => t.value);
    const nodePayload = {
      approvals: { available: true, requests: [{ id: 'req_1' }], pendingRequest: null },
      currentUserId: 'u_1',
    };

    it('all three sources off → no stream tab and no record:activity anywhere', () => {
      const page = buildDefaultPageSchema({ ...leadDef, enable: allOff });
      expect(values(page)).toEqual(['details']);
      expect(JSON.stringify(page)).not.toContain('record:activity');
      // `trackHistory: false` written out reads the same as absent.
      expect(values(buildDefaultPageSchema({ ...leadDef, enable: { ...allOff, trackHistory: false } }))).toEqual(['details']);
      const tabs = buildDefaultTabs({ ...leadDef, enable: allOff }, {
        related: [{ objectName: 'task', relationshipField: 'lead_id' }],
      });
      expect(tabItems(tabs).map((t: any) => t.value)).toEqual(['details', 'related:task.lead_id']);
    });

    it('any one source on → the stream tab is drawn as before (control, one key each)', () => {
      expect(values(buildDefaultPageSchema({ ...leadDef, enable: { ...allOff, feeds: true } }))).toEqual(['details', 'timeline']);
      expect(values(buildDefaultPageSchema({ ...leadDef, enable: { ...allOff, activities: true } }))).toEqual(['details', 'timeline']);
      expect(values(buildDefaultPageSchema({ ...leadDef, enable: { ...allOff, trackHistory: true } }))).toEqual(['details', 'timeline']);
      // `feeds` / `activities` are opt-out: absent is on.
      expect(values(buildDefaultPageSchema({ ...leadDef, enable: { feeds: false } }))).toEqual(['details', 'timeline']);
      expect(values(buildDefaultPageSchema({ ...leadDef, enable: { activities: false } }))).toEqual(['details', 'timeline']);
    });

    it("a 'sys_activity' entry in relatedLists does not bring back an empty stream tab", () => {
      const page = buildDefaultPageSchema({ ...leadDef, enable: allOff, relatedLists: ['sys_activity'] });
      expect(values(page)).toEqual(['details']);
      // CONTROL: with a source on, the same entry places the tab.
      const live = buildDefaultPageSchema({ ...leadDef, enable: { ...allOff, feeds: true }, relatedLists: ['sys_activity'] });
      expect(values(live)).toEqual(['details', 'timeline']);
    });

    it('an authored discussion slot still draws, whatever the switches say', () => {
      const page = buildDefaultPageSchema({ ...leadDef, enable: allOff }, {
        slots: { discussion: { type: 'div', id: 'custom-discussion' } },
      });
      const timeline = tabItems(page.regions[0].components.find((c: any) => c.type === 'page:tabs'))
        .find((t: any) => t.value === 'timeline');
      expect(timeline.children).toEqual([{ type: 'div', id: 'custom-discussion' }]);
    });

    it('CONTROL: Approvals is unchanged, drawn only when the record has requests', () => {
      const def = { ...leadDef, enable: allOff };
      expect(values(buildDefaultPageSchema(def))).toEqual(['details']);
      expect(values(buildDefaultPageSchema(def, { approvals: { count: 1, node: nodePayload } }))).toEqual(['details', 'approvals']);
    });

    it('a details slot override keeps the gate', () => {
      const page = buildDefaultPageSchema({ ...leadDef, enable: allOff }, {
        slots: { details: { type: 'div', id: 'custom-details' } },
      });
      expect(values(page)).toEqual(['details']);
    });
  });
});

// ADR-0085 — top-level semantic roles (stageField / highlightFields).
describe('semantic-role hints (ADR-0085 / #2065)', () => {
  describe('detectStatusField', () => {
    it('an explicit stageField wins over heuristics', () => {
      expect(
        detectStatusField({
          stageField: 'pipeline',
          fields: { pipeline: {}, status: {} },
        }),
      ).toBe('pipeline');
    });

    it('stageField: false suppresses detection entirely', () => {
      expect(
        detectStatusField({
          stageField: false,
          fields: { status: { type: 'status' } },
        }),
      ).toBeNull();
    });

    it('falls back to the heuristic when no role is declared', () => {
      expect(detectStatusField({ fields: { status: {} } })).toBe('status');
    });
  });

  describe('deriveHighlightFields', () => {
    it('reads the highlightFields semantic role', () => {
      expect(
        deriveHighlightFields({ ...leadDef, highlightFields: ['phone', 'rating'] }, 'status'),
      ).toEqual(['phone', 'rating']);
    });

    it('ignores the retired compactLayout spelling (framework#2536) — no strip instead', () => {
      // The cast is the case, not a workaround for it: `compactLayout` was
      // RETIRED, so `ObjectDefLike` rejecting it is the type doing its job, and
      // spelling it here in a typed position would only be asserting that the
      // retirement happened. What this case is about is the other half — an
      // object definition arriving as untyped runtime metadata (a stored record,
      // a hand-written JSON file) that still carries the old key. Widening the
      // type to admit it would un-retire it; asserting through `Record` models
      // the untyped source exactly and leaves the verdict below untouched.
      const retiredSpelling = { ...leadDef, compactLayout: ['email', 'phone'] } as Record<
        string,
        unknown
      > as ObjectDefLike;
      // Nothing is declared under the live key, so there is no strip at all
      // (objectstack#28868): the retired key is not read back as a list.
      expect(deriveHighlightFields(retiredSpelling, 'status')).toEqual([]);
    });

    it('drops non-string entries and caps the declared list at max', () => {
      expect(
        deriveHighlightFields(
          { highlightFields: ['a', '', { name: 'x' } as any, 'b', 'c', 'd'], fields: {} },
          null,
          3,
        ),
      ).toEqual(['a', 'b', 'c']);
    });

    it('drops the record title field from a declared list — it is already the H1 (#2548)', () => {
      const def: ObjectDefLike = {
        fields: { name: {}, status: {}, amount: {} },
        highlightFields: ['name', 'status', 'amount'],
      };
      expect(deriveHighlightFields(def, null)).toEqual(['status', 'amount']);
      // Filtering happens BEFORE the cap, so the title never wastes a slot.
      const wide: ObjectDefLike = {
        fields: { name: {}, a: {}, b: {}, c: {}, d: {} },
        highlightFields: ['name', 'a', 'b', 'c', 'd'],
      };
      expect(deriveHighlightFields(wide, null)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('title resolution honours declared roles over conventional names', () => {
      const def = {
        // ADR-0079's canonical pointer, which outranks the conventional
        // `name`. (`primaryField` stood here until objectui#7287 — a
        // `DetailViewSchema` key read off an object def.)
        nameField: 'subject',
        fields: { subject: {}, name: {}, status: {} },
        highlightFields: ['subject', 'name', 'status'],
      } as unknown as ObjectDefLike;
      // The declared role wins → `subject` is the H1 and drops; the literal
      // `name` field is NOT the title here and stays a chip.
      expect(deriveHighlightFields(def, null)).toEqual(['name', 'status']);
    });
  });
});

describe('deriveFieldGroupDetailSections (#2148)', () => {
  const groupedDef: ObjectDefLike = {
    name: 'account',
    fieldGroups: [
      { key: 'basic', label: '基本信息' },
      { key: 'finance', label: '财务', collapsible: true, collapsed: true },
      { key: 'unused', label: 'Empty group' },
    ],
    fields: {
      name: { label: 'Name', type: 'text', group: 'basic' },
      industry: { label: 'Industry', type: 'select', group: 'basic' },
      revenue: { label: 'Revenue', type: 'currency', group: 'finance' },
      website: { label: 'Website', type: 'url' },
      secret: { label: 'Secret', type: 'text', group: 'basic', hidden: true },
      created_at: { label: 'Created', type: 'datetime' },
      organization_id: { label: 'Org', type: 'text' },
    },
  };

  it('passes group icon/description through to the section descriptors (#2548)', () => {
    const def: ObjectDefLike = {
      name: 'zoo',
      fieldGroups: [
        {
          key: 'money',
          label: 'Money',
          icon: 'banknote',
          description: 'Financial fields.',
          collapse: 'collapsed',
        },
      ],
      fields: { budget: { label: 'Budget', type: 'currency', group: 'money' } },
    };
    const sections = deriveFieldGroupDetailSections(def)!;
    expect(sections[0]).toMatchObject({
      name: 'money',
      icon: 'banknote',
      description: 'Financial fields.',
      collapsible: true,
      defaultCollapsed: true,
    });
  });

  it('returns sections in declared order with collapse passthrough, dropping empty groups', () => {
    const sections = deriveFieldGroupDetailSections(groupedDef)!;
    expect(sections.map((s: any) => s.name)).toEqual(['basic', 'finance', undefined]);
    expect(sections[0].label).toBe('基本信息');
    expect(sections[0].fields.map((f: any) => f.name)).toEqual(['name', 'industry']);
    expect(sections[1]).toMatchObject({
      name: 'finance',
      label: '财务',
      collapsible: true,
      defaultCollapsed: true,
    });
    // 'unused' group has no fields → dropped.
    expect(sections.some((s: any) => s.name === 'unused')).toBe(false);
  });

  it('collects ungrouped fields into a trailing untitled section, skipping audit/system fields', () => {
    const sections = deriveFieldGroupDetailSections(groupedDef)!;
    const trailing = sections[sections.length - 1];
    expect(trailing.name).toBeUndefined();
    expect(trailing.label).toBeUndefined();
    expect(trailing.fields.map((f: any) => f.name)).toEqual(['website']);
  });

  it('honours the canonical collapse enum (ADR-0085)', () => {
    const sections = deriveFieldGroupDetailSections({
      fieldGroups: [
        { key: 'a', label: 'A', collapse: 'collapsed' },
        { key: 'b', label: 'B', collapse: 'expanded' },
      ],
      fields: { x: { group: 'a' }, y: { group: 'b' } },
    })!;
    expect(sections[0]).toMatchObject({ name: 'a', collapsible: true, defaultCollapsed: true });
    expect(sections[1]).toMatchObject({ name: 'b', collapsible: true });
    expect(sections[1].defaultCollapsed).toBeUndefined();
  });

  it('keeps audit fields an author EXPLICITLY grouped', () => {
    const def: ObjectDefLike = {
      fieldGroups: [{ key: 'meta', label: 'Meta' }],
      fields: {
        title: { type: 'text' },
        created_at: { type: 'datetime', group: 'meta' },
      },
    };
    const sections = deriveFieldGroupDetailSections(def)!;
    expect(sections[0].fields.map((f: any) => f.name)).toEqual(['created_at']);
  });

  it('skips hidden fields even when grouped', () => {
    const sections = deriveFieldGroupDetailSections(groupedDef)!;
    const basic = sections.find((s: any) => s.name === 'basic')!;
    expect(basic.fields.map((f: any) => f.name)).not.toContain('secret');
  });

  it('emits rich field descriptors (label / type / options)', () => {
    const sections = deriveFieldGroupDetailSections(groupedDef)!;
    expect(sections[0].fields[1]).toMatchObject({
      name: 'industry',
      label: 'Industry',
      type: 'select',
    });
  });

  it('returns null when grouping does not apply', () => {
    // No fieldGroups at all.
    expect(deriveFieldGroupDetailSections(leadDef)).toBeNull();
    // Declared groups but no field references one.
    expect(
      deriveFieldGroupDetailSections({
        fieldGroups: [{ key: 'g1' }],
        fields: { a: {}, b: {} },
      }),
    ).toBeNull();
    // Undefined def.
    expect(deriveFieldGroupDetailSections(undefined)).toBeNull();
  });

  it('ignores keyless / malformed group entries', () => {
    expect(
      deriveFieldGroupDetailSections({
        fieldGroups: [{ label: 'No key' } as any, null as any],
        fields: { a: { group: 'x' } },
      }),
    ).toBeNull();
  });
});

describe('resolveDetailSections priority (ADR-0085)', () => {
  const groupedDef: ObjectDefLike = {
    fieldGroups: [{ key: 'g', label: 'G' }],
    fields: { a: { group: 'g' }, b: {} },
  };

  it('explicit options.sections wins', () => {
    const explicit = [{ label: 'Explicit', fields: ['a'] }];
    expect(resolveDetailSections(groupedDef, explicit)).toBe(explicit);
  });

  it('derives from fieldGroups last, else undefined', () => {
    // A declared group is emitted as the spec's `{ group }` reference
    // (objectui#11630) — `record:details` resolves its heading and members.
    const derived = resolveDetailSections(groupedDef)!;
    expect(derived[0]).toEqual({ group: 'g', columns: expect.any(Number) });
    expect(resolveDetailSections(leadDef)).toBeUndefined();
    expect(resolveDetailSections(undefined)).toBeUndefined();
  });

  it('empty options.sections array does not shadow the fallbacks', () => {
    const derived = resolveDetailSections(groupedDef, [])!;
    expect(derived[0]).toMatchObject({ group: 'g' });
  });
});

describe('buildDefaultPageSchema integration (#2148)', () => {
  it('record:details picks up fieldGroups-derived sections when no options.sections', () => {
    const def: ObjectDefLike = {
      name: 'account',
      fieldGroups: [{ key: 'basic', label: 'Basic' }],
      fields: {
        name: { type: 'text', group: 'basic' },
        website: { type: 'url' },
      },
    };
    const page = buildDefaultPageSchema(def);
    const tabs = page.regions[0].components.find((c: any) => c.type === 'page:tabs');
    const details = tabItems(tabs)[0].children[0];
    expect(details.type).toBe('record:details');
    expect(props(details).sections[0]).toMatchObject({ group: 'basic' });
  });

  it('stageField: false drops record:path', () => {
    const def: ObjectDefLike = {
      ...leadDef,
      stageField: false,
    };
    const types = buildDefaultPageSchema(def).regions[0].components.map((c: any) => c.type);
    expect(types).not.toContain('record:path');
  });
});

describe('buildDefaultTabs — stable tab values (objectui#2257)', () => {
  const relA = { title: 'Invoices', objectName: 'invoice', relationshipField: 'account', isPrimary: true };
  const relB = { title: 'Notes', objectName: 'note', relationshipField: 'account' };

  it('emits semantic values: details (primary in its body) / related:<object>.<field> (each other list) / timeline', () => {
    const tabs = buildDefaultTabs(undefined, {
      related: [relA, relB],
    });
    // objectstack#35595 — each list its own tab; 动态 last (objectstack#34590).
    expect(tabItems(tabs).map((i: any) => i.value)).toEqual([
      'details', 'related:note.account', 'timeline',
    ]);
  });

  it('values stay stable when the related list shrinks (URL tokens must not shift)', () => {
    const both = buildDefaultTabs(undefined, { related: [relA, relB] });
    const onlyB = buildDefaultTabs(undefined, { related: [relB] });
    // The value names the relationship, not a position: the Notes tab keeps
    // its token whether or not Invoices is passed.
    expect(tabItems(both).some((i: any) => i.value === 'related:note.account')).toBe(true);
    expect(tabItems(onlyB).some((i: any) => i.value === 'related:note.account')).toBe(true);
  });

  it('two lists over one child object stay two tabs (objectstack#35595)', () => {
    const tabs = buildDefaultTabs(undefined, {
      related: [
        { objectName: 'lead', relationshipField: 'converted_contact', title: 'Leads (converted)' },
        { objectName: 'lead', relationshipField: 'duplicate_contact', title: 'Leads (duplicate)' },
      ],
    });
    expect(tabItems(tabs).map((i: any) => i.value)).toEqual([
      'details', 'related:lead.converted_contact', 'related:lead.duplicate_contact', 'timeline',
    ]);
  });
});

/**
 * objectstack#35897 — a declared `relatedLists` arranges the tabs after the
 * overview, the three built-in tabs placed by object name. The host's
 * `related` is what exists (`deriveRelatedLists` drops unlisted side lists);
 * this pins the arrangement. Each row's control differs by one entry.
 */
describe('declared relatedLists arranges the tabs (objectstack#35897)', () => {
  const def = (relatedLists?: unknown[], files = true): ObjectDefLike => ({
    name: 'account',
    label: 'Account',
    fields: { name: { type: 'text', label: 'Name' } },
    ...(files ? { enable: { files: true } } : {}),
    ...(relatedLists ? { relatedLists } : {}),
  });
  const related = [
    { objectName: 'task', relationshipField: 'account_id' },
    { objectName: 'contact', relationshipField: 'account_id' },
  ];
  const values = (d: ObjectDefLike, approvals = true) =>
    tabItems(buildDefaultTabs(d, { related, ...(approvals ? { approvals: { count: 1 } } : {}) })).map((t: any) => t.value);

  it('undeclared or empty: the lists, then attachments, approvals and the stream, as before (control)', () => {
    const before = ['details', 'related:task.account_id', 'related:contact.account_id', 'attachments', 'approvals', 'timeline'];
    expect(values(def())).toEqual(before);
    expect(values(def([]))).toEqual(before);
  });

  it("['task', 'sys_attachment', 'contact']: task, attachments, contact, then the unlisted approvals and the stream last", () => {
    expect(values(def(['task', 'sys_attachment', 'contact']))).toEqual([
      'details', 'related:task.account_id', 'attachments', 'related:contact.account_id', 'approvals', 'timeline',
    ]);
  });

  it("leaving 'sys_attachment' out removes the attachments tab", () => {
    expect(values(def(['task', 'contact']))).toEqual([
      'details', 'related:task.account_id', 'related:contact.account_id', 'approvals', 'timeline',
    ]);
  });

  it("'sys_attachment' listed on an object without files draws no attachments tab", () => {
    expect(values(def(['sys_attachment', 'task', 'contact'], false))).not.toContain('attachments');
  });

  it('places the approvals and stream tabs where they are listed; approvals still need requests', () => {
    expect(values(def(['sys_activity', 'contact', 'sys_approval_request', 'task']))).toEqual([
      'details', 'timeline', 'related:contact.account_id', 'approvals', 'related:task.account_id',
    ]);
    expect(values(def(['sys_activity', 'contact', 'sys_approval_request', 'task']), false)).toEqual([
      'details', 'timeline', 'related:contact.account_id', 'related:task.account_id',
    ]);
  });

  it('reads the object form by its list, object.field by its one FK, and the attachments tab stays the file-rows node', () => {
    const tabs = buildDefaultTabs(def([{ list: 'contact.account_id', label: 'People' }, 'sys_attachment', 'task']), { related });
    expect(tabItems(tabs).map((t: any) => t.value)).toEqual([
      'details', 'related:contact.account_id', 'attachments', 'related:task.account_id', 'timeline',
    ]);
    expect(tabItems(tabs).find((t: any) => t.value === 'attachments').children).toEqual([{ type: 'record:attachments' }]);
  });

  it('a related tab the host passed but no entry names follows the listed tabs, in the order passed', () => {
    expect(values(def(['contact']))).toEqual(['details', 'related:contact.account_id', 'related:task.account_id', 'approvals', 'timeline']);
  });

  // objectstack#35901 — an unplaced list another package brings sits at the end of the tabs.
  it('…and before a trailing run of listed approvals / stream tabs, which close the strip', () => {
    expect(values(def(['contact', 'sys_approval_request', 'sys_activity']))).toEqual([
      'details', 'related:contact.account_id', 'related:task.account_id', 'approvals', 'timeline',
    ]);
    // Control: a stream listed before a related entry is no trailing run.
    expect(values(def(['sys_activity', 'contact']))).toEqual([
      'details', 'timeline', 'related:contact.account_id', 'related:task.account_id', 'approvals',
    ]);
  });
  // objectstack#41112 — a child `call` holding both a lookup here and a record
  // pointer: the bare `call` names the FK list alone (the host flags the
  // pointer list `byFieldOnly`), so the pointer tab sits at `call.record_id`.
  it("['call', 'x', 'call.record_id'] with a flagged pointer list: call.project, x, then call.record_id", () => {
    const pointerRelated = [
      { objectName: 'call', relationshipField: 'project' },
      { objectName: 'x', relationshipField: 'account_id' },
      { objectName: 'call', relationshipField: 'record_id', byFieldOnly: true },
    ];
    const order = (rel: typeof pointerRelated) =>
      tabItems(buildDefaultTabs(def(['call', 'x', 'call.record_id'], false), { related: rel })).map((t: any) => t.value);
    expect(order(pointerRelated)).toEqual(['details', 'related:call.project', 'related:x.account_id', 'related:call.record_id', 'timeline']);
    // Control: unflagged (a child with no FK here, as sys_task), the bare name places every list of the child.
    const unflagged = pointerRelated.map(({ objectName, relationshipField }) => ({ objectName, relationshipField }));
    expect(order(unflagged)).toEqual(['details', 'related:call.project', 'related:call.record_id', 'related:x.account_id', 'timeline']);
  });
});
