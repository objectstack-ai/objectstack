// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { validateReferenceIntegrity } from './reference-integrity-suite.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { ACTION_NAME_UNDEFINED, validateActionNameRefs } from './validate-action-name-refs.js';
import { validateRowTableActionRefs } from './validate-row-table-action-refs.js';

const contact = (actions: unknown[] = [{ name: 'send_invite', type: 'script', label: 'Send invite' }]) => ({
  name: 'crm_contact',
  label: 'Contact',
  fields: { email: { type: 'text', label: 'Email' } },
  actions,
});

const rowTable = (...rowActions: unknown[]) => ({
  type: 'row-table',
  properties: {
    dataSource: { api: '/api/v1/crm/people' },
    rows: 'people',
    columns: [{ field: 'email', label: 'Email' }],
    rowActions,
  },
});

const runs = (action: unknown, object: unknown = 'crm_contact') => ({
  name: 'invite',
  type: 'object_action',
  object,
  action,
  recordId: 'contact_id',
});

const page = (...components: unknown[]) => ({
  name: 'people',
  label: 'People',
  type: 'app',
  regions: [{ name: 'main', components }],
});

const AT = 'pages[0].regions[0].components[0].properties.rowActions';

describe('validateRowTableActionRefs — a whole stack', () => {
  it('accepts an action the named object declares, on it or bound to it by `objectName`', () => {
    expect(validateRowTableActionRefs({ objects: [contact()], pages: [page(rowTable(runs('send_invite')))] })).toEqual([]);
    expect(
      validateRowTableActionRefs({
        objects: [contact([])],
        actions: [{ name: 'archive', type: 'script', objectName: 'crm_contact' }],
        pages: [page(rowTable(runs('archive')))],
      }),
    ).toEqual([]);
  });

  it('refuses an action the stack defines nowhere, at the entry that names it', () => {
    const findings = validateRowTableActionRefs({
      objects: [contact()],
      pages: [page(rowTable({ name: 'open', type: 'url', label: 'Open', target: '/x' }, runs('send_invit')))],
    });
    expect(findings).toEqual([
      {
        severity: 'error',
        rule: ACTION_NAME_UNDEFINED,
        where: 'page "people" · component "row-table"',
        path: `${AT}[1].action`,
        message:
          'Row action runs action "send_invit", not an action of object "crm_contact" (defined nowhere in this '
          + 'stack), so the table is replaced by an error panel. Did you mean "send_invite"?',
        hint:
          'Define "send_invit" on "crm_contact", name one of "crm_contact"\'s own actions instead, or remove the row action',
      },
    ]);
  });

  it('refuses an action only another object, or no object, declares, and says where it is', () => {
    const [finding, ...rest] = validateRowTableActionRefs({
      objects: [contact([]), { name: 'crm_lead', fields: {}, actions: [{ name: 'convert', type: 'script' }] }],
      actions: [{ name: 'convert', type: 'script' }],
      pages: [page(rowTable(runs('convert')))],
    });
    expect(rest).toEqual([]);
    expect(finding.message).toContain('(defined only as a global action and on object "crm_lead")');
  });

  it('finds the block inside a container', () => {
    const card = { type: 'page:card', properties: { title: 'People', children: [rowTable(runs('nope'))] } };
    expect(validateRowTableActionRefs({ objects: [contact()], pages: [page(card)] }).map((f) => f.path)).toEqual([
      'pages[0].regions[0].components[0].properties.children[0].properties.rowActions[0].action',
    ]);
  });

  it('says nothing about an object this stack does not define, another entry type, or an incomplete entry', () => {
    expect(
      validateRowTableActionRefs({
        objects: [contact()],
        pages: [
          page(
            rowTable(
              runs('nope', 'sys_invitation'),
              { name: 'nope', type: 'api', label: 'x', target: '/x', object: 'crm_contact', action: 'nope' },
              runs(undefined),
              runs('nope', 7),
              null,
            ),
            { type: 'record:highlights', properties: { rowActions: [runs('nope')] } },
          ),
        ],
      }),
    ).toEqual([]);
  });

  it('is one finding from the suite, and an error for `os build`', () => {
    const stack = { objects: [contact()], pages: [page(rowTable(runs('nope')))] };
    expect(validateActionNameRefs(stack)).toEqual([]);
    expect(validateReferenceIntegrity(stack).filter((f) => f.rule === ACTION_NAME_UNDEFINED)).toHaveLength(1);
    const built = runAuthoringRules('build', { normalized: stack, parsed: stack });
    expect(built.filter((f) => f.rule === ACTION_NAME_UNDEFINED).map((f) => f.severity)).toEqual(['error']);
  });
});

describe('validateRowTableActionRefs — the page save door', () => {
  /** The served platform object, with the action the registry carries on it. */
  const invitation = {
    name: 'sys_invitation',
    fields: { email: { type: 'text' } },
    actions: [{ name: 'copy_invitation_link', type: 'script' }],
  };
  const save = (action: string, objects: unknown[] = [invitation]) =>
    runRuntimeAuthoringRules({
      type: 'page',
      item: page(rowTable(runs(action, 'sys_invitation'))),
      context: { objects },
    });
  const named = <T extends { rule: string }>(fs: readonly T[]) => fs.filter((f) => f.rule === ACTION_NAME_UNDEFINED);

  it('reports a platform object\'s undeclared action as an advisory, and never refuses the save', () => {
    const result = save('copy_invite_link');
    expect(named(result.errors)).toEqual([]);
    const advisories = named(result.advisories);
    expect(advisories).toHaveLength(1);
    expect(advisories[0].severity).toBe('warning');
    expect(advisories[0].message).toBe(
      'Row action runs action "copy_invite_link", not an action of object "sys_invitation", so the table is '
        + 'replaced by an error panel. Did you mean "copy_invitation_link"?',
    );
  });

  it('is silent for a declared action, and for an object the snapshot does not hold', () => {
    expect(named(save('copy_invitation_link').advisories)).toEqual([]);
    expect(named(save('copy_invite_link', []).advisories)).toEqual([]);
  });
});

describe('`os explain action-name-undefined` covers the row-table row action', () => {
  it('names the surface, what it resolves against and the save door\'s reading', () => {
    const text = explainRule(ACTION_NAME_UNDEFINED)!.paragraphs.find((p) => p.startsWith('A `row-table` row action'))!;
    for (const fact of ['`type: \'object_action\'`', '`objectName`', 'error panel', 'not judged', 'warning']) {
      expect(text).toContain(fact);
    }
  });
});
