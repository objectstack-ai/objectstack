import { describe, it, expect } from 'vitest';
import { authoredBodyTableIds, deriveRelatedLists } from '../deriveRelatedLists';
import { normalizeSchemaReferenceKeys } from '@object-ui/core';

const project = { name: 'project', label: 'Project', fields: { name: { type: 'text' } } };

describe('deriveRelatedLists', () => {
  it('returns [] for missing object or empty registry', () => {
    expect(deriveRelatedLists(undefined, [])).toEqual([]);
    expect(deriveRelatedLists(project, [])).toEqual([]);
    expect(deriveRelatedLists(project, null as any)).toEqual([]);
  });

  it('derives a related list from a master_detail child (owned) — a tab by default, placeable by a field group (objectstack#35889)', () => {
    const task = {
      name: 'task',
      label: 'Task',
      fields: { project: { type: 'master_detail', reference: 'project' } },
    };
    const out = deriveRelatedLists(project, [project, task]);
    expect(out).toEqual([
      {
        childObject: 'task',
        childLabel: 'Task',
        referenceField: 'project',
        isOwned: true,
        isPrimary: false,
        isPlaceable: true,
        sort: [{ field: 'id', order: 'asc' }],
      },
    ]);
  });

  it('a parent field group naming the master_detail child makes it a body table (objectstack#35889)', () => {
    const task = {
      name: 'task',
      label: 'Task',
      fields: { project: { type: 'master_detail', reference: 'project' } },
    };
    const placing = { ...project, fieldGroups: [{ key: 'tasks', relatedList: 'task' }] };
    expect(deriveRelatedLists(placing, [placing, task])[0]).toMatchObject({ isPrimary: true, isPlaceable: true, keepsTab: true });
    const byField = { ...project, fieldGroups: [{ key: 'tasks', relatedList: 'task.project' }] };
    expect(deriveRelatedLists(byField, [byField, task])[0]).toMatchObject({ isPrimary: true, keepsTab: true });
  });

  it('a parent field group naming a LOOKUP child makes it a body table that keeps its tab (objectstack#41413)', () => {
    const note = {
      name: 'note',
      label: 'Note',
      fields: { project: { type: 'lookup', reference: 'project' } },
    };
    // Control: no group, a tab.
    expect(deriveRelatedLists(project, [project, note])[0]).toMatchObject({ isPrimary: false, isPlaceable: true });
    const placing = { ...project, fieldGroups: [{ key: 'notes', relatedList: 'note.project' }] };
    expect(deriveRelatedLists(placing, [placing, note])[0]).toMatchObject({ isPrimary: true, isPlaceable: true, keepsTab: true });
    // `relatedList: false` derives no list a group could place.
    const hidden = { ...note, fields: { project: { type: 'lookup', reference: 'project', relatedList: false } } };
    expect(deriveRelatedLists(placing, [placing, hidden])).toEqual([]);
  });

  it('derives a related list from a lookup child', () => {
    const note = {
      name: 'note',
      label: 'Note',
      fields: { project_id: { type: 'lookup', reference: 'project' } },
    };
    const out = deriveRelatedLists(project, [project, note]);
    expect(out[0]).toMatchObject({
      childObject: 'note',
      referenceField: 'project_id',
      isOwned: false,
      isPrimary: false,
    });
  });

  it('does NOT derive a related list from a `reference_to`-only FK (objectui#6837 half 2)', () => {
    // The inverse of what this case asserted before half 2. `reference` is the
    // only target spelling `@objectstack/spec`'s `FieldSchema` declares — it
    // refuses `reference_to` by name, with its own "did you mean ->
    // `reference`?" rename. Maintainer 2026-08-31: protocol normalization
    // belongs on the SERVER, the front end just executes the protocol;
    // objectstack#13847 rewrites stored `reference_to` on the serve path and in
    // `os migrate meta`.
    //
    // ⚠️ Non-vacuous by construction: the very next case feeds the SAME shape
    // spelled `reference` and expects one derived list, so a helper that had
    // stopped deriving anything would fail there rather than passing here.
    const task = {
      name: 'task',
      fields: { project: { type: 'master_detail', reference_to: 'project' } },
    };
    expect(deriveRelatedLists(project, [project, task])).toHaveLength(0);
  });

  it('derives one from the same FK spelled `reference` — the control for the refusal above', () => {
    const task = {
      name: 'task',
      fields: { project: { type: 'master_detail', reference: 'project' } },
    };
    const out = deriveRelatedLists(project, [project, task]);
    expect(out).toHaveLength(1);
    expect(out[0].childObject).toBe('task');
  });

  it('a `reference_to`-only FK that came through the ingestion choke point DOES derive one', () => {
    // What bounds the break: `normalizeSchemaReferenceKeys` stamps `reference`
    // from whichever spelling arrived, so any object that entered through
    // `MetadataProvider` or `ObjectStackAdapter.getObjectSchema` is unaffected.
    // Only metadata that bypassed that door reaches this helper raw.
    const task = {
      name: 'task',
      fields: { project: { type: 'master_detail', reference_to: 'project' } },
    };
    normalizeSchemaReferenceKeys(task);
    const out = deriveRelatedLists(project, [project, task]);
    expect(out).toHaveLength(1);
    expect(out[0].childObject).toBe('task');
  });

  it('orders children by discovery, not by relationship type (objectstack#41409)', () => {
    const note = { name: 'note', fields: { project_id: { type: 'lookup', reference: 'project' } } };
    const task = { name: 'task', fields: { project: { type: 'master_detail', reference: 'project' } } };
    // note is served before task: the lookup tab comes first, though task is owned.
    const out = deriveRelatedLists(project, [project, note, task]);
    expect(out.map((r) => r.childObject)).toEqual(['note', 'task']);
  });

  it('suppresses a child when relatedList === false', () => {
    const task = {
      name: 'task',
      fields: { project: { type: 'master_detail', reference: 'project', relatedList: false } },
    };
    expect(deriveRelatedLists(project, [project, task])).toEqual([]);
  });

  it('skips audit FKs (created_by/updated_by/owner_id)', () => {
    const log = {
      name: 'log',
      fields: {
        created_by: { type: 'lookup', reference: 'project' },
        owner_id: { type: 'lookup', reference: 'project' },
      },
    };
    expect(deriveRelatedLists(project, [project, log])).toEqual([]);
  });

  it('a stored FK relatedListTitle / relatedListColumns (retired in 19.1, objectstack#41414 / #41415) is not read; the parent entry sets both', () => {
    const task = {
      name: 'task',
      label: 'Task',
      fields: {
        project: {
          type: 'master_detail',
          reference: 'project',
          relatedListTitle: 'Project Tasks',
          relatedListColumns: ['name', 'status'],
        },
      },
    };
    const out = deriveRelatedLists(project, [project, task]);
    expect(out[0].title).not.toBe('Project Tasks');
    expect(out[0]).not.toHaveProperty('columns');
    const declared = deriveRelatedLists(
      { ...project, relatedLists: [{ list: 'task', label: 'Project Tasks', columns: ['name', 'status'] }] },
      [project, task],
    );
    expect(declared[0]).toMatchObject({ title: 'Project Tasks', columns: ['name', 'status'] });
  });

  it("a stored retired relatedList: 'primary' places nothing by itself: the list is a tab until a group places it (objectstack#41413)", () => {
    const task = {
      name: 'task',
      label: 'Task',
      fields: { project: { type: 'master_detail', reference: 'project', relatedList: 'primary' } },
    };
    const out = deriveRelatedLists(project, [project, task]);
    expect(out[0]).toMatchObject({ childObject: 'task', isPrimary: false, isPlaceable: true, isOwned: true });
  });

  it('emits one related list per eligible FK when a child references the parent multiple times', () => {
    const opportunity = {
      name: 'opportunity',
      label: 'Opportunity',
      fields: {
        primary_project: { type: 'lookup', reference: 'project', label: 'Primary Project' },
        partner_project: { type: 'lookup', reference: 'project', label: 'Partner Project' },
      },
    };
    const out = deriveRelatedLists(project, [project, opportunity]);
    expect(out).toHaveLength(2);
    expect(out.map((r) => r.referenceField).sort()).toEqual(['partner_project', 'primary_project']);
    // No entry label → the FK label disambiguates the two lists.
    expect(out.map((r) => r.title).sort()).toEqual([
      'Opportunity · Partner Project',
      'Opportunity · Primary Project',
    ]);
  });

  it("keeps the parent's entry label over the multi-FK disambiguation suffix", () => {
    const opportunity = {
      name: 'opportunity',
      label: 'Opportunity',
      fields: {
        primary_project: { type: 'lookup', reference: 'project', label: 'Primary Project' },
        partner_project: { type: 'lookup', reference: 'project', label: 'Partner Project' },
      },
    };
    const out = deriveRelatedLists(
      { ...project, relatedLists: [{ list: 'opportunity.primary_project', label: 'Primary Opps' }, '*'] },
      [project, opportunity],
    );
    const byField = Object.fromEntries(out.map((r) => [r.referenceField, r.title]));
    expect(byField.primary_project).toBe('Primary Opps');
    expect(byField.partner_project).toBe('Opportunity · Partner Project');
  });

  it('skips a suppressed FK but keeps a sibling FK on the same child', () => {
    const assignment = {
      name: 'assignment',
      fields: {
        legacy_project: { type: 'lookup', reference: 'project', relatedList: false },
        project: { type: 'master_detail', reference: 'project' },
      },
    };
    const out = deriveRelatedLists(project, [project, assignment]);
    expect(out).toHaveLength(1);
    expect(out[0].referenceField).toBe('project');
  });

  it('includes a self-referential relationship (hierarchy → "child" list)', () => {
    const selfRef = {
      name: 'project',
      label: 'Project',
      fields: {
        name: { type: 'text' },
        parent_project: { type: 'lookup', reference: 'project', label: 'Parent Project' },
      },
    };
    const out = deriveRelatedLists(selfRef, [selfRef]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      childObject: 'project',
      referenceField: 'parent_project',
      isOwned: false,
    });
  });

  it('ignores unrelated objects', () => {
    const other = { name: 'other', fields: { foo: { type: 'lookup', reference: 'somethingelse' } } };
    expect(deriveRelatedLists(project, [project, other])).toEqual([]);
  });

  it('drops children the current user cannot read via canRead (objectui#2359)', () => {
    const task = {
      name: 'task',
      label: 'Task',
      fields: { project: { type: 'master_detail', reference: 'project' } },
    };
    const note = {
      name: 'note',
      label: 'Note',
      fields: { project_id: { type: 'lookup', reference: 'project' } },
    };
    const out = deriveRelatedLists(project, [project, task, note], {
      canRead: (name) => name !== 'task',
    });
    expect(out.map((r) => r.childObject)).toEqual(['note']);
  });

  it('keeps all children when canRead is omitted (permissions still loading)', () => {
    const task = {
      name: 'task',
      label: 'Task',
      fields: { project: { type: 'master_detail', reference: 'project' } },
    };
    expect(deriveRelatedLists(project, [project, task])).toHaveLength(1);
    expect(deriveRelatedLists(project, [project, task], {})).toHaveLength(1);
  });

  it('handles array-shaped fields', () => {
    const task = {
      name: 'task',
      label: 'Task',
      fields: [{ name: 'project', type: 'master_detail', reference: 'project' }],
    };
    const out = deriveRelatedLists(project, [project, task]);
    expect(out[0]).toMatchObject({ childObject: 'task', referenceField: 'project', isOwned: true });
  });
});

// A child the data API does not expose (`enable.apiEnabled: false`, the shape
// `sys_user_device` ships on the stock boot) answers every read of its records
// `404 OBJECT_API_DISABLED`, so the record page derives no list for it.
describe('deriveRelatedLists — a child the data API does not expose', () => {
  const user = { name: 'sys_user', label: 'User', fields: { name: { type: 'text' } } };
  const device = {
    name: 'sys_user_device',
    label: 'Device',
    enable: { apiEnabled: false },
    fields: { user_id: { type: 'lookup', reference: 'sys_user' } },
  };
  const session = {
    name: 'sys_session',
    label: 'Session',
    fields: { user_id: { type: 'lookup', reference: 'sys_user' } },
  };

  it('derives no record-page list for an apiEnabled: false child', () => {
    const out = deriveRelatedLists(user, [user, device, session]);
    expect(out.map((r) => r.childObject)).toEqual(['sys_session']);
  });

  it('keeps the list of a child that declares apiEnabled: true, or no enable block', () => {
    const exposed = { ...device, enable: { apiEnabled: true } };
    expect(deriveRelatedLists(user, [user, exposed]).map((r) => r.childObject)).toEqual(['sys_user_device']);
    const { enable: _enable, ...undeclared } = device;
    expect(deriveRelatedLists(user, [user, undeclared]).map((r) => r.childObject)).toEqual(['sys_user_device']);
  });

  it('lists the relationship on the authoring surface, flagged hidden', () => {
    const out = deriveRelatedLists(user, [user, device, session], { includeHidden: true });
    expect(out.find((r) => r.childObject === 'sys_user_device')).toMatchObject({ referenceField: 'user_id', isHidden: true });
    expect(out.find((r) => r.childObject === 'sys_session')?.isHidden).toBeUndefined();
  });
});

/**
 * objectstack#35597 — an AUTHORED record page gives a master-detail list it
 * places the body-table treatment: its body tables are the related lists it
 * places, anywhere in its tree, whose relationship the record page counts as a
 * body table (the derived list's `isPrimary`).
 */
describe('authoredBodyTableIds (objectstack#35597)', () => {
  // objectstack#35889: a master-detail child is a body table only where a field
  // group of the parent names it, so the quote's group places its lines.
  const quote = {
    name: 'quote',
    label: 'Quote',
    fields: { name: { type: 'text' } },
    fieldGroups: [{ key: 'lines', relatedList: 'quote_line' }],
  };
  const line = { name: 'quote_line', label: 'Line', fields: { quote: { type: 'master_detail', reference: 'quote' } } };
  const note = { name: 'note', label: 'Note', fields: { quote: { type: 'lookup', reference: 'quote' } } };
  const sideLine = { name: 'quote_term', label: 'Term', fields: { quote: { type: 'master_detail', reference: 'quote' } } };
  const relations = deriveRelatedLists(quote, [quote, line, note, sideLine]);
  const list = (objectName: string, inBag = false) =>
    inBag
      ? { type: 'record:related_list', properties: { objectName, relationshipField: 'quote' } }
      : { type: 'record:related_list', objectName, relationshipField: 'quote' };
  const page = {
    type: 'record',
    regions: [{
      name: 'main',
      components: [
        { type: 'page:tabs', properties: { items: [{ label: 'Lines', children: [list('quote_line', true)] }] } },
        list('note'),
        list('quote_term'),
      ],
    }],
  };

  it('names the master-detail list the page places, in either prop spelling; not a lookup or a side master-detail', () => {
    expect([...authoredBodyTableIds(page, relations)]).toEqual(['quote_line.quote']);
  });

  it('CONTROL — a quote group placing the lookup makes its placed list a body table too (objectstack#41413)', () => {
    const placingNote = { ...quote, fieldGroups: [...quote.fieldGroups, { key: 'notes', relatedList: 'note' }] };
    const ids = authoredBodyTableIds(page, deriveRelatedLists(placingNote, [placingNote, line, note]));
    expect([...ids].sort()).toEqual(['note.quote', 'quote_line.quote']);
  });

  it('a page placing no related list has no body table', () => {
    expect(authoredBodyTableIds({ type: 'record', regions: [] }, relations).size).toBe(0);
  });
});

/**
 * objectstack#40888 — a RECORD POINTER (a `text` field declaring
 * `referenceVia`, as `sys_task.record_id` / `object_name`) is an inbound
 * relationship of every object, listed only where the parent's `relatedLists`
 * names it. Each row's control differs from it by the naming entry alone.
 */
describe('deriveRelatedLists — record pointer lists (objectstack#40888)', () => {
  const sysTask = {
    name: 'sys_task',
    label: 'Task',
    fields: {
      title: { type: 'text' },
      object_name: { type: 'text', label: 'Related Object' },
      record_id: { type: 'text', label: 'Related To', referenceVia: 'object_name' },
    },
    list: { sort: [{ field: 'due_at', order: 'asc' as const }] },
  };
  const sysNote = {
    name: 'sys_note',
    label: 'Note',
    fields: {
      heading: { type: 'text' },
      object_name: { type: 'text' },
      record_id: { type: 'text', referenceVia: 'object_name' },
    },
  };
  const lineItem = { name: 'line', label: 'Line', fields: { project: { type: 'lookup', reference: 'project' } } };

  it('derives no pointer list where relatedLists is absent or leaves it out (control)', () => {
    expect(deriveRelatedLists(project, [project, sysTask, sysNote, lineItem]).map((l) => l.childObject)).toEqual(['line']);
    const leavesOut = { ...project, relatedLists: ['line'] };
    expect(deriveRelatedLists(leavesOut, [leavesOut, sysTask, sysNote, lineItem]).map((l) => l.childObject)).toEqual(['line']);
  });

  it('derives the named pointer lists, in the declared order, scoped to this record by the pair', () => {
    const parent = { ...project, relatedLists: ['sys_note', 'line', { list: 'sys_task.record_id', label: 'To-dos' }] };
    const out = deriveRelatedLists(parent, [parent, sysTask, sysNote, lineItem]);
    expect(out.map((l) => `${l.childObject}.${l.referenceField}`)).toEqual(['sys_note.record_id', 'line.project', 'sys_task.record_id']);
    expect(out[2]).toEqual({
      childObject: 'sys_task',
      childLabel: 'Task',
      referenceField: 'record_id',
      isOwned: false,
      isPrimary: false,
      isPlaceable: false,
      pointerVia: 'object_name',
      filter: { object_name: 'project' },
      sort: [{ field: 'due_at', order: 'asc' }],
      title: 'To-dos',
    });
  });

  it('drops a pointer list the reader cannot read, or whose sibling the child does not declare', () => {
    const parent = { ...project, relatedLists: ['sys_task', 'sys_note'] };
    expect(deriveRelatedLists(parent, [parent, sysTask, sysNote], { canRead: (n) => n !== 'sys_note' }).map((l) => l.childObject))
      .toEqual(['sys_task']);
    const noSibling = { ...sysNote, fields: { record_id: { type: 'text', referenceVia: 'object_name' } } };
    expect(deriveRelatedLists(parent, [parent, sysTask, noSibling]).map((l) => l.childObject)).toEqual(['sys_task']);
  });

  it('keeps a bare name of a child with an FK here naming the FK list alone; child.field names its pointer', () => {
    const call = {
      name: 'call',
      label: 'Call',
      fields: {
        project: { type: 'lookup', reference: 'project' },
        object_name: { type: 'text' },
        record_id: { type: 'text', referenceVia: 'object_name' },
      },
    };
    const bare = { ...project, relatedLists: ['call'] };
    expect(deriveRelatedLists(bare, [bare, call]).map((l) => `${l.childObject}.${l.referenceField}`)).toEqual(['call.project']);
    const both = { ...project, relatedLists: ['call', 'call.record_id'] };
    expect(deriveRelatedLists(both, [both, call]).map((l) => `${l.childObject}.${l.referenceField}`))
      .toEqual(['call.project', 'call.record_id']);
    // objectstack#41112 — the pointer list carries the flag the tab rankers read; the FK list does not.
    const [fkList, pointerList] = deriveRelatedLists(both, [both, call]);
    expect(pointerList.byFieldOnly).toBe(true);
    expect(fkList.byFieldOnly).toBeUndefined();
  });

  it('gives a child.field pointer entry its own title, columns and position when a bare FK entry comes first', () => {
    const call = {
      name: 'call',
      label: 'Call',
      fields: {
        project: { type: 'lookup', reference: 'project' },
        subject: { type: 'text' },
        object_name: { type: 'text' },
        record_id: { type: 'text', referenceVia: 'object_name' },
      },
    };
    const ids = (out: Array<{ childObject: string; referenceField: string }>) => out.map((l) => `${l.childObject}.${l.referenceField}`);
    // An object-form pointer entry written after the bare one, with an entry between them.
    const labelled = { ...project, relatedLists: ['call', 'line', { list: 'call.record_id', label: 'Linked calls', columns: ['subject'] }] };
    const out = deriveRelatedLists(labelled, [labelled, call, lineItem]);
    expect(ids(out)).toEqual(['call.project', 'line.project', 'call.record_id']);
    expect(out[2]).toMatchObject({ title: 'Linked calls', columns: ['subject'], pointerVia: 'object_name' });
    expect(out[0].title).not.toBe('Linked calls');
    // The bare entry's label titles the FK list alone.
    const titled = { ...project, relatedLists: [{ list: 'call', label: 'Calls' }, 'call.record_id'] };
    const both = deriveRelatedLists(titled, [titled, call]);
    expect(both[0].title).toBe('Calls');
    expect(both[1].title).not.toBe('Calls');
    // A pointer entry between two others keeps its declared position.
    const between = { ...project, relatedLists: ['call', 'line', 'call.record_id'] };
    expect(ids(deriveRelatedLists(between, [between, call, lineItem]))).toEqual(['call.project', 'line.project', 'call.record_id']);
    const pointerFirst = { ...project, relatedLists: ['call.record_id', 'line', 'call'] };
    expect(ids(deriveRelatedLists(pointerFirst, [pointerFirst, call, lineItem]))).toEqual(['call.record_id', 'line.project', 'call.project']);
  });

  it('drops a pointer whose referenceVia names the field itself', () => {
    const parent = { ...project, relatedLists: ['sys_note'] };
    const selfVia = { ...sysNote, fields: { object_name: { type: 'text' }, record_id: { type: 'text', referenceVia: 'record_id' } } };
    expect(deriveRelatedLists(parent, [parent, selfVia])).toEqual([]);
  });

  it('never reads a built-in tab or an activity-stream part as a pointer list', () => {
    const activity = { ...sysNote, name: 'sys_activity' };
    const comment = { ...sysNote, name: 'sys_comment' };
    const parent = { ...project, relatedLists: ['sys_activity', 'sys_comment'] };
    expect(deriveRelatedLists(parent, [parent, activity, comment])).toEqual([]);
  });
});
