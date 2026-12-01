// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `form-view-internal-not-loaded` is RETIRED with protocol 19 (ADR-0159 D7).
 *
 * The rule (#36425) named an internal create / edit form an app still declared
 * inside a `view`: a container's default `form`, its `formViews.default` and
 * `formViews.create`, and a `viewKind: 'form'` item that is the default or is
 * named `OBJECT.create`. From protocol 19 a `view` holds lists only and the
 * spec refuses each of those shapes at the parse, with a prescription naming
 * `forms:`, so the rule had nothing left to read. Its successor on `form`
 * items, `form-consumer-less` (ADR-0159 D1), stays.
 *
 * What this file pins, on the shapes the rule used to read:
 *
 *  - the registry runs no rule under its name, on any check command, and
 *    `os explain` no longer answers its id;
 *  - `os lint`, which never parses, reports nothing under the id on a source
 *    that still authors the old shapes;
 *  - the parse refuses each old shape at its own key, which is what an author
 *    hears in the rule's place;
 *  - the successor reports a `form` item nothing reaches, and stays silent on
 *    one an action of type `form` opens or a public link names.
 *
 * This file authors the retired `view` keys as keys on purpose.
 */

import { describe, expect, it } from 'vitest';
import { ViewSchema } from '@objectstack/spec/ui';

import { AUTHORING_COMMANDS, AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { explainRule, RULE_EXPLANATIONS } from './rule-explanations.js';
import { FORM_CONSUMER_LESS, validateFormConsumers } from './validate-form-items.js';

type AnyRec = Record<string, unknown>;

const RETIRED_RULE = 'form-view-internal-not-loaded';
const RETIRED_RUNNER = 'validateInternalFormViews';

const sections = [{ label: 'Main', fields: ['name'] }];
const account = { name: 'account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };

/** Every shape the retired rule used to name, in one protocol-18 source. */
const oldShapeStack = (): AnyRec => ({
  objects: [account],
  views: [
    {
      name: 'account',
      object: 'account',
      form: { type: 'simple', sections },
      formViews: { create: { type: 'simple', sections }, default: { type: 'tabbed', sections } },
    },
    { name: 'account.form', object: 'account', viewKind: 'form', isDefault: true, config: { sections } },
    { name: 'account.create', object: 'account', viewKind: 'form', config: { sections } },
  ],
});

describe('form-view-internal-not-loaded is retired with protocol 19', () => {
  it('no registry rule runs under its name and `os explain` does not answer its id', () => {
    expect(AUTHORING_RULES.find((r) => r.name === RETIRED_RUNNER)).toBeUndefined();
    expect(AUTHORING_RULES.filter((r) => r.source.endsWith('validate-internal-form-views.ts'))).toEqual([]);
    expect(explainRule(RETIRED_RULE)).toBeUndefined();
    expect(Object.keys(RULE_EXPLANATIONS)).not.toContain(RETIRED_RULE);
  });

  it('no check command reports the id on a source that still authors the old shapes', () => {
    for (const command of AUTHORING_COMMANDS) {
      const findings = runAuthoringRules(command, { normalized: oldShapeStack() });
      expect(findings.filter((f) => f.rule === RETIRED_RULE), command).toEqual([]);
    }
  });

  it('the parse refuses a container that holds a form, at the key that holds it', () => {
    const container = (oldShapeStack().views as AnyRec[])[0]!;
    const result = ViewSchema.safeParse({
      ...container,
      list: { type: 'grid', data: { provider: 'object', object: 'account' }, columns: ['name'] },
    });
    expect(result.success).toBe(false);
    const refused = (result.error?.issues ?? []).map((issue) => issue.path.join('.'));
    expect(refused).toEqual(expect.arrayContaining(['form', 'formViews']));
  });

  it('lit control: the same container with its lists alone parses', () => {
    const result = ViewSchema.safeParse({
      name: 'account',
      object: 'account',
      list: { type: 'grid', data: { provider: 'object', object: 'account' }, columns: ['name'] },
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});

describe('its successor on `form` items stays (form-consumer-less, ADR-0159 D1)', () => {
  const form = (extra: AnyRec = {}): AnyRec => ({ name: 'account.intake', object: 'account', type: 'simple', sections, ...extra });

  it('a `form` item no link and no action reaches is reported once, as a warning', () => {
    const findings = validateFormConsumers({ objects: [account], forms: [form()] });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: FORM_CONSUMER_LESS, severity: 'warning', path: 'forms[0]' });
  });

  it('a `form` item an action of type `form` opens by name, or a public link names, is not reported', () => {
    const opened = validateFormConsumers({
      objects: [account],
      forms: [form()],
      actions: [{ name: 'open_intake', type: 'form', target: 'account.intake' }],
    });
    expect(opened).toEqual([]);
    const linked = validateFormConsumers({
      objects: [account],
      forms: [form({ sharing: { enabled: false, publicLink: '/forms/intake' } })],
    });
    expect(linked).toEqual([]);
  });

  it('is registered as an advisory rule on every check command, and `os explain` knows it', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateFormConsumers');
    expect(entry?.tier).toBe('advisory');
    expect(entry?.commands).toEqual(AUTHORING_COMMANDS);
    expect(explainRule(FORM_CONSUMER_LESS)?.rule).toBe(FORM_CONSUMER_LESS);
  });
});
