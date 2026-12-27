// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  lintViewRefs as lintViewRefsUnrecorded,
  VIEW_KEY_COLLISION,
  VIEW_REF_FORM_TARGET_MISSING,
  VIEW_REF_FORM_TARGET_KIND,
  VIEW_REF_NAV_VIEW_MISSING,
} from './lint-view-refs.js';
import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { FormSchema } from '@objectstack/spec/ui';

// [#22161] Each finding of the two converted ids is one verdict sentence; the
// reasoning it used to carry is the id's `os explain` entry. Every direct call
// below records what it fired, and the last cases in this file hold each
// recorded verdict of those ids to one line of at most 200 characters — every
// firing variant this suite exercises, not a chosen few. Run the whole file:
// those cases read what the cases above fired.
const fired: Array<{ rule: string; message: string }> = [];
const lintViewRefs: typeof lintViewRefsUnrecorded = (...args) => {
  const findings = lintViewRefsUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

const listView = (object: string) => ({
  type: 'grid',
  label: 'All',
  columns: ['title'],
  data: { provider: 'object', object },
});
const formView = (object: string) => ({
  type: 'simple',
  data: { provider: 'object', object },
  sections: [],
});
/** [ADR-0159] A `forms[]` item: served under its exact name `OBJECT.KEY`, bound by `object`. */
const formOf = (object: string, key: string) => ({
  name: `${object}.${key}`,
  object,
  type: 'simple',
  sections: [],
});
/** A second list config, distinct from `listView` so the expander does not dedupe it into the default. */
const otherListView = (object: string) => ({
  type: 'grid',
  label: 'Other',
  columns: ['status'],
  data: { provider: 'object', object },
});

describe('lintViewRefs — clean paths', () => {
  it('passes a list container beside a form of its object, with a correct form target', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formOf('task', 'edit')],
      actions: [{ name: 'log_time', type: 'form', target: 'task.edit' }],
    };
    expect(lintViewRefs(stack)).toEqual([]);
  });

  it('ignores non-form action types (their target is not a form-view ref)', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      actions: [
        { name: 'open_docs', type: 'url', target: 'https://example.com' },
        { name: 'gallery', type: 'modal', target: 'some_modal' },
      ],
    };
    expect(lintViewRefs(stack)).toEqual([]);
  });

  it('skips dynamic (interpolated) and non-qualified targets', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formOf('task', 'edit')],
      actions: [
        { name: 'a', type: 'form', target: 'task.${param.view}' },
        { name: 'b', type: 'form', target: 'bare_key_no_dot' },
      ],
    };
    expect(lintViewRefs(stack)).toEqual([]);
  });
});

describe('lintViewRefs — object name derivation (real defineView shape)', () => {
  // `defineView({...})` containers carry NO top-level name/object — the object
  // lives only in `list.data.object`. The lint must derive it exactly like the
  // runtime loader, or every name-less container silently drops out of the index
  // and its targets read as "missing" (the false negative found dogfooding
  // app-showcase).
  it('indexes a name-less container via list.data.object and accepts a good target', () => {
    const stack = {
      views: [{ list: listView('showcase_task') }],
      forms: [formOf('showcase_task', 'edit')],
      actions: [{ name: 'log_time', type: 'form', target: 'showcase_task.edit' }],
    };
    expect(lintViewRefs(stack)).toEqual([]);
    // What proves the container WAS indexed under the derived object: a form
    // target naming its default list is told the name is a list's, which a
    // container that dropped out of the index could only answer as a miss.
    const atList = lintViewRefs({
      ...stack,
      actions: [{ name: 'log_time', type: 'form', target: 'showcase_task.default' }],
    });
    expect(atList.map((f) => f.rule)).toEqual([VIEW_REF_FORM_TARGET_KIND]);
  });

  it('still flags a genuinely missing target on a name-less container', () => {
    const stack = {
      views: [{ list: listView('showcase_task') }],
      forms: [formOf('showcase_task', 'edit')],
      actions: [{ name: 'x', type: 'form', target: 'showcase_task.nope' }],
    };
    expect(lintViewRefs(stack).some((f) => f.rule === VIEW_REF_FORM_TARGET_MISSING)).toBe(true);
  });
});

describe('lintViewRefs — view-key collisions (#2554)', () => {
  it('warns (does NOT fail the build) when listViews.default collides with the implicit default list', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task'), listViews: { default: otherListView('task') } }],
    };
    const out = lintViewRefs(stack);
    const collision = out.find((f) => f.rule === VIEW_KEY_COLLISION);
    expect(collision).toBeDefined();
    // Fragile, not broken: a rename only breaks something if the name is referenced.
    expect(collision!.severity).toBe('warning');
    expect(collision!.message).toContain("'task.default'");
    expect(collision!.message).toContain("'task.default_2'");
  });

  it('detects the collision in an object-nested list / listViews container too', () => {
    const stack = {
      objects: [
        {
          name: 'task',
          list: listView('task'),
          listViews: { default: otherListView('task') },
        },
      ],
    };
    const out = lintViewRefs(stack);
    expect(out.some((f) => f.rule === VIEW_KEY_COLLISION && f.message.includes("'task.default'"))).toBe(true);
  });

  it('a retired `formViews` slot is no collision: a form is its own item and takes no view key (ADR-0159 D7)', () => {
    // Under protocol 18 `formViews.default` beside a nameless default list was
    // the commonest collision. The parse refuses the slot now, and the form it
    // held is served as no form, so its key renames nothing a reference reads.
    const retired = lintViewRefs({
      views: [{ name: 'task', list: listView('task'), formViews: { default: formView('task') } }],
      objects: [{ name: 'job', listViews: { mine: listView('job') }, formViews: { mine: formView('job') } }],
    });
    expect(retired.filter((f) => f.rule === VIEW_KEY_COLLISION)).toEqual([]);
    // A form item named like the default list is no collision either.
    const item = lintViewRefs({
      views: [{ name: 'task', list: listView('task') }],
      forms: [formOf('task', 'default')],
    });
    expect(item.filter((f) => f.rule === VIEW_KEY_COLLISION)).toEqual([]);
  });

  it('a collision-only stack yields NO error-severity finding — build is not blocked', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task'), listViews: { default: otherListView('task') } }],
    };
    const out = lintViewRefs(stack);
    expect(out.some((f) => f.rule === VIEW_KEY_COLLISION)).toBe(true); // collision surfaced…
    expect(out.some((f) => f.severity === 'error')).toBe(false); // …but nothing fails the build
  });
});

describe('lintViewRefs — form action target resolution', () => {
  it('errors when a form target names a LIST view (the #2554 runtime symptom)', () => {
    // `task.default` is the default list and no form item carries that name,
    // so the target resolves to the list — exactly what opened a blank form at
    // runtime.
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formOf('task', 'edit')],
      actions: [{ name: 'log_time', type: 'form', target: 'task.default' }],
    };
    const out = lintViewRefs(stack);
    const kindErr = out.find((f) => f.rule === VIEW_REF_FORM_TARGET_KIND);
    expect(kindErr).toBeDefined();
    expect(kindErr!.severity).toBe('error');
    expect(kindErr!.message).toContain('list view, not a form');
  });

  it('warns (possible false positive, does NOT fail) when a form target resolves to no form at all', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formOf('task', 'edit')],
      actions: [{ name: 'log_time', type: 'form', target: 'task.nope' }],
    };
    const out = lintViewRefs(stack);
    const missWarn = out.find((f) => f.rule === VIEW_REF_FORM_TARGET_MISSING);
    expect(missWarn).toBeDefined();
    // Might be a view the lint failed to collect — warn rather than break the build.
    expect(missWarn!.severity).toBe('warning');
  });

  it('accepts a form target that resolves to an actual form', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formOf('task', 'edit')],
      actions: [{ name: 'log_time', type: 'form', target: 'task.edit' }],
    };
    expect(lintViewRefs(stack).filter((f) => f.rule.startsWith('view-ref'))).toEqual([]);
  });

  it('a form held in a retired container slot answers no target (ADR-0159 D7)', () => {
    // The same target, with the form where protocol 18 held it: the parse
    // refuses the slot, and nothing serves a form out of it.
    const stack = {
      views: [{ name: 'task', list: listView('task'), formViews: { edit: formView('task') } }],
      actions: [{ name: 'log_time', type: 'form', target: 'task.edit' }],
    };
    expect(lintViewRefs(stack).map((f) => [f.rule, f.severity])).toEqual([[VIEW_REF_FORM_TARGET_MISSING, 'warning']]);
  });

  it('validates object-nested actions against the stack\'s forms', () => {
    const stack = (target: string) => ({
      forms: [formOf('task', 'edit')],
      objects: [
        {
          name: 'task',
          actions: [{ name: 'nested_form', type: 'form', target }],
        },
      ],
    });
    const out = lintViewRefs(stack('task.missing'));
    expect(out.some((f) => f.rule === VIEW_REF_FORM_TARGET_MISSING && f.where.includes("object 'task'"))).toBe(true);
    expect(lintViewRefs(stack('task.edit'))).toEqual([]);
  });

  it('reports a shared (top-level + object-nested) action only once', () => {
    const shared = { name: 'log_time', type: 'form', target: 'task.missing' };
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formOf('task', 'edit')],
      actions: [shared],
      objects: [{ name: 'task', actions: [shared] }],
    };
    const out = lintViewRefs(stack).filter((f) => f.rule === VIEW_REF_FORM_TARGET_MISSING);
    expect(out).toHaveLength(1);
    expect(out[0].where).toContain("object 'task'"); // object-nested context retained
  });
});

describe('[ADR-0159] lintViewRefs — a form action targeting an authored `forms:` item', () => {
  /** A `form` item (ADR-0159): served under its exact `name`, bound by `object`. */
  const formItem = (name: string) => ({ name, object: 'task', type: 'simple', sections: [{ fields: ['title'] }] });
  const targetFindings = (stack: Record<string, unknown>) =>
    lintViewRefs(stack).filter((f) => f.rule === VIEW_REF_FORM_TARGET_MISSING || f.rule === VIEW_REF_FORM_TARGET_KIND);

  it('the fixture is a `form` item the spec accepts', () => {
    expect(FormSchema.safeParse(formItem('task.quick')).success).toBe(true);
  });

  it('a target equal to a form item\'s name resolves: the console reads `/meta/form/<target>` by that name', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formItem('task.quick')],
      objects: [{ name: 'task', actions: [{ name: 'quick_edit', type: 'form', target: 'task.quick' }] }],
    };
    expect(targetFindings(stack)).toEqual([]);
  });

  it('the `forms:` map shape resolves the same way, top-level action included', () => {
    const stack = {
      forms: { quick: formItem('task.quick') },
      actions: [{ name: 'quick_edit', type: 'form', target: 'task.quick' }],
    };
    expect(targetFindings(stack)).toEqual([]);
  });

  it('a form item sharing a list view\'s name is no list-kind error: the by-name form read answers it', () => {
    // `task.default` is the list's expanded name; the form item is served under it too.
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formItem('task.default')],
      actions: [{ name: 'open_default', type: 'form', target: 'task.default' }],
    };
    expect(targetFindings(stack)).toEqual([]);
  });

  it('CONTROL: a target that is neither a view nor a form item still warns', () => {
    const stack = {
      views: [{ name: 'task', list: listView('task') }],
      forms: [formItem('task.quick')],
      actions: [{ name: 'quick_edit', type: 'form', target: 'task.quik' }],
    };
    const out = targetFindings(stack);
    expect(out.map((f) => [f.rule, f.severity])).toEqual([[VIEW_REF_FORM_TARGET_MISSING, 'warning']]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #14108 — app navigation `viewName`, the SECOND door into the same `listViews`
// namespace the #2554 rules above guard.
// ─────────────────────────────────────────────────────────────────────────────

/** Distinct configs so the expander does not dedupe the default `list` into a
 *  structurally identical `listViews` entry — the fixture needs BOTH so the
 *  default's real key is observable. */
const navListView = (object: string, label: string, column: string) => ({
  type: 'grid',
  label,
  columns: [column],
  data: { provider: 'object', object },
});

const NAV_OBJECT = {
  name: 'duly_task',
  list: navListView('duly_task', 'All tasks', 'title'),
  listViews: {
    schedule: navListView('duly_task', 'Schedule', 'due_at'),
    board: navListView('duly_task', 'Board', 'status'),
  },
};

const navStack = (nav: Record<string, unknown>, appExtra: Record<string, unknown> = {}) => ({
  objects: [NAV_OBJECT],
  // [ADR-0159] The object's one form, as the item it is from protocol 19.
  forms: [formOf('duly_task', 'edit')],
  apps: [{ name: 'duly', label: 'Duly', navigation: [nav], ...appExtra }],
});

const navFindings = (stack: Record<string, unknown>) =>
  lintViewRefs(stack).filter((f) => f.rule === VIEW_REF_NAV_VIEW_MISSING);

describe('lintViewRefs — navigation viewName resolution (#14108)', () => {
  it('errors when a nav viewName names no list view on its object (the measured repro)', () => {
    const out = navFindings(
      navStack({ id: 'nav_schedule', type: 'object', objectName: 'duly_task', viewName: 'A4_no_such_view', label: 'Schedule' }),
    );
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe('error');
    expect(out[0].where).toBe("app 'duly' · nav 'nav_schedule'");
    // The available list views are listed the way the platform's other
    // unknown-name findings list theirs — short (authorable) keys, not
    // expanded `<object>.<key>` ids.
    expect(out[0].message).toContain('board, default, schedule');
    expect(out[0].message).not.toContain('duly_task.schedule');
  });

  it('suggests the near-miss name a rename left behind', () => {
    const out = navFindings(
      navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'schedul', label: 'Schedule' }),
    );
    expect(out[0].hint).toContain('Did you mean "schedule"?');
  });

  it('accepts a viewName that names a declared listViews key', () => {
    expect(navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'schedule', label: 'S' }))).toEqual([]);
  });

  it("accepts the default `list`'s real expansion key — which is `default`, not `all`", () => {
    // The schema documents viewName as 'Defaults to "all"'. That describes the
    // CONVENTION of declaring a `listViews.all`, not a magic fallback name:
    // `expandViewContainer` keys a bare default `list` as `<object>.default`,
    // and objectui's `resolveViewId` has no special case for 'all' either.
    expect(navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'default', label: 'D' }))).toEqual([]);
    const undeclaredAll = navFindings(
      navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'all', label: 'A' }),
    );
    expect(undeclaredAll).toHaveLength(1);
  });

  it("accepts 'all' once the object actually declares it (the app-crm convention)", () => {
    const stack = {
      objects: [{ ...NAV_OBJECT, listViews: { ...NAV_OBJECT.listViews, all: navListView('duly_task', 'All', 'title') } }],
      apps: [{ name: 'duly', navigation: [{ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'all', label: 'A' }] }],
    };
    expect(navFindings(stack)).toEqual([]);
  });

  it('accepts a FULLY QUALIFIED viewName, exactly as the runtime matcher does', () => {
    // objectui's `resolveViewId` accepts `<object>.<key>` as well as the short
    // key. A lint stricter than the matcher would red a name that works.
    expect(
      navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'duly_task.schedule', label: 'S' })),
    ).toEqual([]);
  });

  it('resolves against an independent (already-expanded) top-level ViewItem', () => {
    const stack = {
      objects: [{ name: 'duly_task' }],
      views: [{ name: 'duly_task.mine', object: 'duly_task', viewKind: 'list', ...navListView('duly_task', 'Mine', 'title') }],
      apps: [{ name: 'duly', navigation: [{ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'mine', label: 'M' }] }],
    };
    expect(navFindings(stack)).toEqual([]);
  });

  it('names the form case explicitly rather than reporting a bare miss', () => {
    const out = navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'edit', label: 'E' }));
    expect(out).toHaveLength(1);
    expect(out[0].message).toContain('resolves to a FORM)');
    expect(out[0].hint).toContain("type:'form' action target");
  });

  it('recurses into `group` children AND into an `object` item’s own children', () => {
    const stack = {
      objects: [NAV_OBJECT],
      apps: [{
        name: 'duly',
        navigation: [{
          id: 'grp', type: 'group', label: 'Work',
          children: [{
            id: 'parent', type: 'object', objectName: 'duly_task', viewName: 'schedule', label: 'Tasks',
            children: [{ id: 'deep', type: 'object', objectName: 'duly_task', viewName: 'A4_no_such_view', label: 'Deep' }],
          }],
        }],
      }],
    };
    const out = navFindings(stack);
    expect(out).toHaveLength(1);
    expect(out[0].where).toContain("nav 'deep'");
  });

  it('walks the `areas[]` nav container too, not only `navigation`', () => {
    const bad = { id: 'in_area', type: 'object', objectName: 'duly_task', viewName: 'A4_no_such_view', label: 'X' };
    for (const area of [{ name: 'a', items: [bad] }, { name: 'a', navigation: [bad] }]) {
      const out = navFindings({ objects: [NAV_OBJECT], apps: [{ name: 'duly', areas: [area] }] });
      expect(out).toHaveLength(1);
      expect(out[0].where).toContain("nav 'in_area'");
    }
  });

  it('reports each distinct nav entry once', () => {
    const stack = {
      objects: [NAV_OBJECT],
      apps: [{
        name: 'duly',
        navigation: [
          { id: 'a', type: 'object', objectName: 'duly_task', viewName: 'A4_no_such_view', label: 'A' },
          { id: 'b', type: 'object', objectName: 'duly_task', viewName: 'A4_no_such_view', label: 'B' },
        ],
      }],
    };
    expect(navFindings(stack).map((f) => f.where)).toEqual([
      "app 'duly' · nav 'a'",
      "app 'duly' · nav 'b'",
    ]);
  });
});

describe('lintViewRefs — an entry carrying `requiresObject` is judged where the stack gives the object lists (#44982)', () => {
  /** A stack that gives `object` one list view and opens `viewName` on it, as an entry on another package's object is written. */
  const foreign = (object: string, viewName: string, extra: Record<string, unknown> = {}) => ({
    views: [{ object, listViews: { waiting_on_me: navListView(object, 'Waiting on me', 'title') } }],
    apps: [{ name: 'duly', navigation: [{ id: 'n', type: 'object', objectName: object, viewName, requiresObject: object, label: 'X' }] }],
    ...extra,
  });

  it('refuses a misspelt view on a platform object, and names the lists of both owners', () => {
    const out = navFindings(foreign('sys_approval_request', 'waiting_on_mee'));
    expect(out.map((f) => f.severity)).toEqual(['error']);
    expect(out[0].message).toContain('which has no such list view');
    expect(out[0].message).toContain('List views: all_requests, completed, my_pending (and 2 more)');
    expect(out[0].hint).toContain('Did you mean "waiting_on_me"?');
    // The object is not the author's to edit.
    expect(out[0].hint).toContain("this stack's `views` for the object");
  });

  it.each(['waiting_on_me', 'sys_approval_request.waiting_on_me', 'my_pending', 'sys_approval_request.my_pending'])(
    'accepts %s on a platform object: the stack or the platform declares it',
    (viewName) => {
      expect(navFindings(foreign('sys_approval_request', viewName))).toEqual([]);
    },
  );

  it.each(['crm_account', 'sys_environment'])('warns on %s: its own package may declare the view', (object) => {
    const out = navFindings(foreign(object, 'waiting_on_mee'));
    expect(out.map((f) => f.severity)).toEqual(['warning']);
    expect(out[0].message).toContain("unless the object's own package does");
    expect(out[0].hint).toContain(`Nothing to change when the package that owns '${object}' declares it.`);
    expect(navFindings(foreign(object, 'waiting_on_me'))).toEqual([]);
  });

  it('refuses one on an object the stack declares itself, whatever object the entry waits for', () => {
    for (const requiresObject of ['duly_task', 'sys_approval_request']) {
      const out = navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'schedul', requiresObject, label: 'X' }));
      expect(out.map((f) => f.severity), requiresObject).toEqual(['error']);
      expect(out[0].hint).toContain("the object's `listViews`");
    }
  });

  it('says nothing about an object the stack gives no list view', () => {
    for (const object of ['sys_approval_request', 'crm_account']) {
      expect(navFindings(foreign(object, 'waiting_on_mee', { views: [] })), object).toEqual([]);
    }
  });

  it('judges a list a sibling package gives a platform object, and stays silent on an unseen package\'s', () => {
    // The stack in hand gives the object no list; a package of its artifact does.
    const sibling = (object: string, viewName: string) => {
      const { views, apps } = foreign(object, viewName);
      return { apps, packages: [{ manifest: { id: 'com.example.lists', views } }] };
    };
    expect(navFindings(sibling('sys_approval_request', 'waiting_on_mee')).map((f) => f.severity)).toEqual(['error']);
    expect(navFindings(sibling('sys_approval_request', 'waiting_on_me'))).toEqual([]);
    expect(navFindings(sibling('crm_account', 'waiting_on_mee'))).toEqual([]);
  });
});

describe('lintViewRefs — navigation viewName exemptions (false positives stay near zero)', () => {
  const bogus = 'A4_no_such_view';

  it('skips an interpolated viewName (resolved at render time)', () => {
    expect(navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: '${params.view}', label: 'X' }))).toEqual([]);
  });

  it('skips when `recordId` is set — the schema documents viewName as ignored there', () => {
    expect(
      navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: bogus, recordId: '{current_user_id}', label: 'X' })),
    ).toEqual([]);
  });

  it('says nothing about an object this stack declares no list views for', () => {
    // Indistinguishable from a cross-package object, so the rule stays silent
    // rather than guessing — the precondition that lets it be an ERROR at all.
    const stack = {
      objects: [{ name: 'other_object' }],
      apps: [{ name: 'duly', navigation: [{ id: 'n', type: 'object', objectName: 'not_here', viewName: bogus, label: 'X' }] }],
    };
    expect(navFindings(stack)).toEqual([]);
  });

  it('says nothing when the nav entry names no view at all', () => {
    expect(navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', label: 'X' }))).toEqual([]);
  });

  it('leaves the repo’s own shipped nav shapes alone (no error on a resolvable stack)', () => {
    const stack = {
      objects: [NAV_OBJECT],
      apps: [{
        name: 'duly',
        navigation: [
          { id: 'a', type: 'object', objectName: 'duly_task', viewName: 'schedule', label: 'S', icon: 'calendar' },
          { id: 'b', type: 'object', objectName: 'duly_task', label: 'Default landing' },
          { id: 'c', type: 'page', pageName: 'pricing', label: 'Pricing' },
          { id: 'd', type: 'url', url: 'https://example.com', label: 'Docs' },
        ],
      }],
    };
    expect(navFindings(stack)).toEqual([]);
  });
});

/**
 * The card's binding acceptance criterion, pinned end-to-end rather than
 * inferred from the registry entry (the #14148 / #14107 precedent): the
 * measured repro must fail `validate` AND `build`. The card measured
 * `os validate --json` returning `valid: true` and `os build` green, so a
 * validate-only fix was not acceptable — and nothing else in this file would
 * notice if the suite entry's `commands` were narrowed later.
 */
describe('#14108 acceptance — a nav viewName miss gates `validate` AND `build`', () => {
  const repro = navStack({
    id: 'nav_schedule', type: 'object', objectName: 'duly_task',
    viewName: 'A4_no_such_view', label: 'Schedule', icon: 'gantt-chart',
  });
  const clean = navStack({
    id: 'nav_schedule', type: 'object', objectName: 'duly_task',
    viewName: 'schedule', label: 'Schedule', icon: 'gantt-chart',
  });

  for (const command of ['validate', 'build'] as const) {
    it(`the measured repro fails \`${command}\``, () => {
      const { errors } = splitBySeverity(runAuthoringRules(command, { normalized: repro as never }));
      expect(errors.map((f) => f.rule)).toContain(VIEW_REF_NAV_VIEW_MISSING);
    });

    it(`the corrected nav entry passes \`${command}\``, () => {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: clean as never }));
      expect([...errors, ...advisories].filter((f) => f.rule === VIEW_REF_NAV_VIEW_MISSING)).toEqual([]);
    });
  }
});

/**
 * [#45158] A stack with `packages[]` resolves a view or form name against every
 * package of its artifact. `run(...)` is the stack the CLI's per-package run
 * hands this rule: one body, with the artifact's list beside it.
 */
describe('lintViewRefs — a name a sibling package holds (#45158)', () => {
  const list = (label: string) => navListView('pp_order', label, 'name');
  const ORDERS = {
    id: 'com.example.pp.orders',
    objects: [{ name: 'pp_order', listViews: { open: list('Open') } }],
    views: [{ object: 'pp_order', listViews: { mine: list('Mine') } }],
    forms: [{ name: 'pp_order.quick', object: 'pp_order', label: 'Quick', sections: [] }],
  };
  const desk = (extra: Record<string, unknown>): Record<string, unknown> => ({
    id: 'com.example.pp.desk',
    views: [{ object: 'pp_order', listViews: { extra: list('Extra') } }],
    ...extra,
  });
  const run = (body: Record<string, unknown>, siblings: unknown[] = [ORDERS]) =>
    lintViewRefs({ ...body, manifest: body, packages: [body, ...siblings].map((manifest) => ({ manifest })) });
  const opens = (viewName: string) =>
    desk({ apps: [{ name: 'pp_desk', navigation: [{ id: 'nav', type: 'object', objectName: 'pp_order', viewName, label: 'N' }] }] });
  const targets = (target: string) => desk({ actions: [{ name: 'go', type: 'form', target }] });

  it('CONTROL: with no sibling to read, the entry is refused with the package\'s own list', () => {
    const [miss, ...rest] = run(opens('mine'), []);
    expect(rest).toEqual([]);
    expect(miss).toMatchObject({ rule: VIEW_REF_NAV_VIEW_MISSING, severity: 'error' });
    expect(miss!.message).toMatch(/List views: extra$/);
  });

  it('resolves a list of a sibling\'s container and of a sibling\'s object', () => {
    for (const viewName of ['mine', 'pp_order.mine', 'open', 'extra']) {
      expect(run(opens(viewName)), viewName).toEqual([]);
    }
  });

  it('a name no package holds is refused, naming the lists of every package', () => {
    const [miss, ...rest] = run(opens('mnie'));
    expect(rest).toEqual([]);
    expect(miss).toMatchObject({ rule: VIEW_REF_NAV_VIEW_MISSING, severity: 'error' });
    expect(miss!.message).toMatch(/List views: extra, mine, open$/);
  });

  it('is judged where only a sibling gives the object a list, and stays silent where nobody does', () => {
    const bare = { ...opens('mnie'), views: [] };
    expect(run(bare).map((f) => f.rule)).toEqual([VIEW_REF_NAV_VIEW_MISSING]);
    expect(run(bare, [])).toEqual([]);
  });

  it('a form target resolves to a sibling\'s form, and a sibling\'s form is still no list', () => {
    expect(run(targets('pp_order.quick'))).toEqual([]);
    expect(run(targets('pp_order.quick'), []).map((f) => f.rule)).toEqual([VIEW_REF_FORM_TARGET_MISSING]);
    const [miss] = run(opens('quick'));
    expect(miss!.message).toContain('resolves to a FORM');
  });

  it('a form target no package holds, or that names a sibling\'s list, is still reported', () => {
    expect(run(targets('pp_order.quikc')).map((f) => [f.rule, f.severity])).toEqual([[VIEW_REF_FORM_TARGET_MISSING, 'warning']]);
    expect(run(targets('pp_order.mine')).map((f) => [f.rule, f.severity])).toEqual([[VIEW_REF_FORM_TARGET_KIND, 'error']]);
  });

  it('judges nothing a sibling declares: its collision, its entry and its target are its own run\'s', () => {
    const faulty = {
      id: 'com.example.pp.faulty',
      views: [{ object: 'pp_order', list: list('Default'), listViews: { default: list('Other') } }],
      apps: opens('nope').apps,
      actions: targets('pp_order.nope').actions,
    };
    expect(run(desk({}), [ORDERS, faulty])).toEqual([]);
    // Its own run reports all three.
    expect(run(faulty, [ORDERS]).map((f) => f.rule).sort()).toEqual(
      [VIEW_KEY_COLLISION, VIEW_REF_FORM_TARGET_MISSING, VIEW_REF_NAV_VIEW_MISSING].sort(),
    );
  });

  it('reads the package bodies in the run over the whole stack too, where the top level has `views` of its own', () => {
    const stack = (viewName: string) => ({
      views: [{ object: 'pp_order', listViews: { top: list('Top') } }],
      apps: opens(viewName).apps,
      packages: [{ manifest: ORDERS }],
    });
    expect(lintViewRefs(stack('mine'))).toEqual([]);
    expect(lintViewRefs(stack('mnie')).map((f) => f.rule)).toEqual([VIEW_REF_NAV_VIEW_MISSING]);
  });
});

describe('[#22161] one-line verdicts — view-ref-nav-view-missing, view-key-collision', () => {
  const CONVERTED = [VIEW_REF_NAV_VIEW_MISSING, VIEW_KEY_COLLISION];

  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => CONVERTED.includes(f.rule));
    // The coverage control first: both ids fired, and the nav id on both arms.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...CONVERTED].sort());
    const nav = converted.filter((f) => f.rule === VIEW_REF_NAV_VIEW_MISSING);
    expect(nav.some((f) => f.message.includes('resolves to a FORM)'))).toBe(true);
    expect(nav.some((f) => !f.message.includes('resolves to a FORM)'))).toBe(true);
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('reads as one sentence, and keeps the list views — they are the fix', () => {
    const [miss] = navFindings(
      navStack({ id: 'nav_schedule', type: 'object', objectName: 'duly_task', viewName: 'A4_no_such_view', label: 'S' }),
    );
    expect(miss!.message).toBe(
      "Navigation entry opens view 'A4_no_such_view' on object 'duly_task', which has no such list view, " +
        'so it opens the default view. List views: board, default, schedule',
    );
    const [form] = navFindings(navStack({ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'edit', label: 'E' }));
    expect(form!.message).toBe(
      "Navigation entry opens view 'edit' on object 'duly_task', which has no such list view (the name " +
        'resolves to a FORM), so it opens the default view. List views: board, default, ' +
        'schedule',
    );
    const [collision] = lintViewRefs({
      views: [{ name: 'task', list: listView('task'), listViews: { default: otherListView('task') } }],
    }).filter((f) => f.rule === VIEW_KEY_COLLISION);
    expect(collision!.message).toBe(
      "View key collision: the list view 'task.default' was renamed to 'task.default_2', so every " +
        "reference to 'task.default' resolves to the OTHER view",
    );
  });

  it('quotes at most three list views, then counts the rest', () => {
    const many = {
      ...NAV_OBJECT,
      listViews: {
        ...NAV_OBJECT.listViews,
        archive: navListView('duly_task', 'Archive', 'title'),
        mine: navListView('duly_task', 'Mine', 'title'),
      },
    };
    const [miss] = navFindings({
      objects: [many],
      apps: [{ name: 'duly', navigation: [{ id: 'n', type: 'object', objectName: 'duly_task', viewName: 'nope', label: 'N' }] }],
    });
    expect(miss!.message).toMatch(/List views: archive, board, default \(and 2 more\)$/);
  });

  it('`os explain` carries what the verdicts no longer say', () => {
    const facts: Record<string, string[]> = {
      [VIEW_REF_NAV_VIEW_MISSING]: [
        'authored label and icon',
        'browser-console warning',
        '`resolveViewId`',
        '`all` is not special-cased',
        'view switcher never offers one',
        '`requiresObject` says that another package provides the object',
        'the finding is a warning',
        '`recordId`',
      ],
      [VIEW_KEY_COLLISION]: [
        '`OBJECT.KEY_2`',
        "`type: 'form'` action target",
        'navigation `viewName`',
        '`view-ref-form-target-kind`',
      ],
    };
    for (const [rule, list] of Object.entries(facts)) {
      const entry = explainRule(rule);
      expect(entry, `no \`os explain ${rule}\` entry`).toBeDefined();
      const text = entry!.paragraphs.join('\n');
      for (const fact of list) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
    }
  });
});
