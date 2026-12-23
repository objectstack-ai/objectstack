// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `component-type-unknown` gate (#12950): a component `type` inside a
 * spec-reserved namespace must be vocabulary the platform declares. Both
 * directions matter equally here — the negative half (what the rule must NOT
 * flag) is the measured extension story a union collapse would have broken, so
 * each negative case names the face it protects.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  hasReservedComponentNamespace,
  RETIRED_PAGE_COMPONENT_TYPES,
} from '@objectstack/spec/ui';
import {
  validateComponentTypes as validateComponentTypesUnrecorded,
  retiredTypeHead,
  retiredTypeRemedy,
  isNearMiss,
  COMPONENT_TYPE_UNKNOWN,
} from './validate-component-types.js';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Each finding is one verdict sentence; the reasoning it used to carry
// is the id's `os explain` entry. Every call below records what it fired, and
// the last cases in this file hold each recorded verdict to one line of at most
// 200 characters — so the pin covers every firing variant this suite exercises
// (every retired type included), not a chosen few. Run the whole file: those
// cases read what the cases above fired.
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateComponentTypes: typeof validateComponentTypesUnrecorded = (...args) => {
  const findings = validateComponentTypesUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/** The verdict the retired arm prints for `type`: the prescription's head, then the parse door. */
const retiredVerdict = (type: string): string =>
  `${retiredTypeHead(RETIRED_PAGE_COMPONENT_TYPES.get(type)!)}, so the parse refuses this node by name ` +
  '(`os validate` prints the prescription)';

const page = (components: unknown[], name = 'p1', extra: Record<string, unknown> = {}) => ({
  pages: [{ name, regions: [{ name: 'main', components }], ...extra }],
});

describe('refuses undeclared types inside reserved namespaces', () => {
  it('flags a typo of an enum member and suggests the declared spelling', () => {
    const findings = validateComponentTypes(page([{ type: 'global:serch' }]));
    expect(findings).toHaveLength(1);
    const f = findings[0];
    expect(f.rule).toBe(COMPONENT_TYPE_UNKNOWN);
    expect(f.severity).toBe('error');
    expect(f.path).toBe('pages[0].regions[0].components[0].type');
    expect(f.where).toBe('page "p1" · global:serch');
    expect(f.message).toContain('`global:serch`');
    expect(f.message).toContain("'global:search'");
    expect(f.hint).toContain('global:search');
  });

  it('flags a typo of a record component', () => {
    const findings = validateComponentTypes(page([{ type: 'record:detials' }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("'record:details'");
  });

  it('a far-from-anything reserved string gets the own-namespace prescription', () => {
    const findings = validateComponentTypes(page([{ type: 'record:zzzz_qqqq_wwww' }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].hint).toContain('own namespace');
    expect(findings[0].hint).toContain('my-plugin:zzzz_qqqq_wwww');
  });

  it('reaches nested components (tab item children)', () => {
    const findings = validateComponentTypes(
      page([
        {
          type: 'page:tabs',
          properties: { items: [{ label: 'T', children: [{ type: 'element:txt' }] }] },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe(
      'pages[0].regions[0].components[0].properties.items[0].children[0].type',
    );
    expect(findings[0].message).toContain("'element:text'");
  });

  it('reaches slot-mounted components', () => {
    const findings = validateComponentTypes({
      pages: [{ name: 'sl', kind: 'record', slots: { header: { type: 'page:headr' } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('pages[0].slots.header.type');
    expect(findings[0].message).toContain("'page:header'");
  });
});

describe('leaves the declared vocabulary and the open arm alone', () => {
  it.each([
    // Enum members — including this card's two kept Phase-2 members.
    'global:search',
    'global:notifications',
    'page:header',
    'record:details',
    // ComponentPropsMap rows that are NOT enum members: the measured
    // string-arm registrations that earned a row. `record:line_items` was the
    // string-arm registration ledger's one entry until #21142 measured it into
    // the map; the ledger is empty now.
    'element:metadata_viewer',
    'record:line_items',
    // ⛔ The RETIRED types are deliberately NOT here — their kept
    // `ComponentPropsMap` row makes them `isKnownComponentType`, and this rule
    // used to read that as "accepted". They now have their own describe below.
    // Plugin namespaces — the open arm's declared story. (`marketplace:installed-list`
    // left this list when it was retired by name: an open-arm type, so the
    // EXACT-name describe below is what reports it.)
    'mcp:connect-agent',
    'cloud-connection:panel',
    // Colon-free custom/SDUI shapes — ditto.
    'flex',
    'grid',
    'object-chart',
    'object-grid',
    'page-header',
    'custom.widget',
  ])('accepts %s', (type) => {
    expect(validateComponentTypes(page([{ type }]))).toEqual([]);
  });

  it('yields nothing for source-authored pages (react/jsx/html)', () => {
    const findings = validateComponentTypes({
      pages: [
        {
          name: 'r1',
          kind: 'react',
          source: 'export default () => null',
          regions: [{ name: 'main', components: [{ type: 'global:serch' }] }],
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('tolerates malformed input shapes', () => {
    expect(validateComponentTypes({} as never)).toEqual([]);
    expect(validateComponentTypes({ pages: 'nope' } as never)).toEqual([]);
    expect(validateComponentTypes(page([{ type: 42 }, {}, null]))).toEqual([]);
  });

  it('walks name-keyed page maps', () => {
    const findings = validateComponentTypes({
      pages: {
        keyed_page: { regions: [{ name: 'main', components: [{ type: 'nav:menue' }] }] },
      },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].where).toBe('page "keyed_page" · nav:menue');
    expect(findings[0].message).toContain("'nav:menu'");
  });
});

/**
 * #17595 — the EXACT-name half of the retirement story.
 *
 * A retired type is `isKnownComponentType` on purpose (its `ComponentPropsMap`
 * row is kept so the props door can dispatch the prescription), which is
 * exactly what made this rule walk past it in silence while
 * `PageComponentSchema.type` refuses the same name at the parse. Measured on
 * both sides of the #17592 review: `element:filter` → no finding, before and
 * after. This suite pins the report, and pins it to
 * `RETIRED_PAGE_COMPONENT_TYPES` — the rule relays the spec's prescription
 * ([#22161] quoted to its head, a prefix of the map's text), it does not author
 * a second copy, so drift between the three doors is not expressible.
 *
 * Driven off the map rather than a restated list: a type retired tomorrow
 * arrives here covered on the day it lands.
 */
describe('reports an EXACT retired component type, relaying the spec prescription (#17595)', () => {
  // The `it.each` below is only a reading if the map is populated — a lit
  // control for the loop itself, not decoration.
  it('the retirement map is non-empty (control for the cases below)', () => {
    expect(RETIRED_PAGE_COMPONENT_TYPES.size).toBeGreaterThan(0);
  });

  it.each([...RETIRED_PAGE_COMPONENT_TYPES.keys()])('flags %s', (type) => {
    const findings = validateComponentTypes(page([{ type }]));
    expect(findings).toHaveLength(1);
    const f = findings[0];
    expect(f.rule).toBe(COMPONENT_TYPE_UNKNOWN);
    expect(f.severity).toBe('error');
    expect(f.path).toBe('pages[0].regions[0].components[0].type');
    expect(f.where).toBe(`page "p1" · ${type}`);
    // The relay is the contract: [#22161] the map's own text, cut to its head —
    // a PREFIX of the prescription, never a paraphrase of it.
    const prescription = RETIRED_PAGE_COMPONENT_TYPES.get(type)!;
    expect(f.message).toBe(retiredVerdict(type));
    expect(prescription.startsWith(retiredTypeHead(prescription))).toBe(true);
    expect(retiredTypeHead(prescription)).toContain(`\`${type}\``);
    // [#22161] The `fix:` line is the remedy itself, cut from the same entry —
    // never "the prescription above", which the verdict no longer quotes.
    expect(f.hint).toBe(retiredTypeRemedy(prescription));
    expect(f.hint).toMatch(/^Delete the /);
    expect(prescription.toLowerCase()).toContain(f.hint.toLowerCase());
    expect(f.hint).not.toMatch(/\babove\b/);
  });

  /**
   * The ordering pin. `RESERVED_COMPONENT_TYPE_NAMESPACES` is derived from the
   * enum, and `user:profile` was the `user:` namespace's only member — so the
   * namespace guard is FALSE for it and a retired-name check placed after that
   * guard would report the two elements and stay silent on the member that has
   * been refused longest. This asserts the reason, not just the outcome.
   */
  it('reaches `user:profile`, whose namespace left the reserved set with it', () => {
    expect(hasReservedComponentNamespace('user:profile')).toBe(false);
    const findings = validateComponentTypes(page([{ type: 'user:profile' }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toBe(retiredVerdict('user:profile'));
  });

  it('reaches a retired type nested under a tab item, at its own path', () => {
    const findings = validateComponentTypes(
      page([
        {
          type: 'page:tabs',
          properties: { items: [{ label: 'T', children: [{ type: 'element:form' }] }] },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe(
      'pages[0].regions[0].components[0].properties.items[0].children[0].type',
    );
  });

  it('stays silent on a source-authored page, like every other arm', () => {
    const findings = validateComponentTypes({
      pages: [
        {
          name: 'r1',
          kind: 'react',
          source: 'export default () => null',
          regions: [{ name: 'main', components: [{ type: 'element:filter' }] }],
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('does not re-author the prescription: no second copy of the guidance', () => {
    // The hint is a located statement about the refusal, never a restatement
    // of the map's own text (which would be the third copy the retirement
    // explicitly forbids).
    for (const [type, prescription] of RETIRED_PAGE_COMPONENT_TYPES) {
      const f = validateComponentTypes(page([{ type }]))[0];
      expect(f.hint).not.toContain(prescription);
    }
  });
});

/**
 * #15110 — the suggester must never rename an author INTO a retired type.
 *
 * Measured before the fix, through this same rule: `element:fitler` was
 * answered `Rename \`element:fitler\` → \`element:filter\``, and
 * `element:frm` → `element:form`. Both targets are types
 * `PageComponentSchema` refuses by name, so the tool was emitting guidance the
 * parser rejects — wrong guidance, not a missing refusal.
 *
 * Pinned through the RULE, never by reading `KNOWN_COMPONENT_TYPE_CANDIDATES`:
 * the array is the mechanism, the hint is the contract.
 */
describe('retired types are never proposed as typo suggestions (#15110)', () => {
  it.each([
    ['element:fitler', 'element:filter'],
    ['element:frm', 'element:form'],
  ])('a near-miss of %s no longer proposes the retired %s', (typo, retired) => {
    const findings = validateComponentTypes(page([{ type: typo }]));
    // The typo is still refused — the rule's own job is untouched.
    expect(findings).toHaveLength(1);
    const f = findings[0];
    expect(f.rule).toBe(COMPONENT_TYPE_UNKNOWN);
    // ...but nothing about the finding points the author at the retired name.
    expect(f.hint).not.toContain(retired);
    expect(f.message).not.toContain(retired);
  });

  it('the reverse direction: what it proposes instead is never worse', () => {
    // A retired-name near-miss either proposes a type that is actually
    // writable, or proposes nothing and falls back to the own-namespace
    // prescription. Both are acceptable; a proposal the parser would refuse is
    // not, which is what the per-case assertion above forbids.
    for (const typo of ['element:fitler', 'element:frm']) {
      const f = validateComponentTypes(page([{ type: typo }]))[0];
      const proposed = /Rename `[^`]+` → `([^`]+)`/.exec(f.hint)?.[1];
      if (proposed === undefined) {
        expect(f.hint).toContain('give it its own namespace');
        continue;
      }
      // Whatever it proposes must itself pass the vocabulary the rule guards.
      expect(validateComponentTypes(page([{ type: proposed }]))).toEqual([]);
    }
  });

  it('LIVE types are still proposed — the lit control', () => {
    // Same rule, same call shape, same reserved-namespace typo: if the
    // subtraction had emptied the candidate list, these would go quiet too.
    expect(validateComponentTypes(page([{ type: 'global:serch' }]))[0].hint)
      .toContain('global:search');
    expect(validateComponentTypes(page([{ type: 'element:butotn' }]))[0].hint)
      .toContain('element:button');
    expect(validateComponentTypes(page([{ type: 'record:detials' }]))[0].hint)
      .toContain('record:details');
  });
});

// #43572: a name without a namespace is the open arm's, so it is never refused;
// one that is a slip of a known name is warned about.
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');
/** The SDUI component manifest the console ships, the list both doors hand the rule. */
const MANIFEST = JSON.parse(readFileSync(resolve(REPO_ROOT, 'sdui.manifest.json'), 'utf8')) as {
  components: Record<string, unknown>;
};
/** Every type this repository registers, namespaced or not (the generated list `objectui check` reads). */
const REGISTERED = [
  ...readFileSync(resolve(REPO_ROOT, 'ui/packages/cli/src/utils/known-schema-types.ts'), 'utf8').matchAll(/^ {2}'([^']+)',$/gm),
].map((m) => m[1]!);

describe('warns on a near miss of a known name without a namespace (#43572)', () => {
  it('names the wrong type, the page, the block and the nearest known type, as a warning', () => {
    const findings = validateComponentTypes(
      page([{ type: 'object-metirc', id: 'kpi_1', properties: { title: 'Open deals' } }], 'sales', { label: 'Sales' }),
      MANIFEST,
    );
    expect(findings).toEqual([
      {
        severity: 'warning',
        rule: COMPONENT_TYPE_UNKNOWN,
        where: 'page "sales" · block "Open deals" · object-metirc',
        path: 'pages[0].regions[0].components[0].type',
        message: expect.stringMatching(/`object-metirc`.*'object-metric'/),
        hint: expect.stringContaining('`object-metirc` → `object-metric`'),
        userTextParams: { page: 'Sales', block: 'Open deals', type: 'object-metirc', suggestion: 'object-metric' },
      },
    ]);
  });

  it('names a block by its id when it has no title, and no block when it has neither', () => {
    const [byId, bare] = validateComponentTypes(
      page([{ type: 'object-metirc', id: 'kpi_1' }, { type: 'object-metirc', properties: { title: { en: 'Open' } } }]),
      MANIFEST,
    );
    expect(byId!.userTextParams).toMatchObject({ page: 'p1', block: 'kpi_1' });
    expect(bare!.where).toBe('page "p1" · object-metirc');
    expect(bare!.userTextParams).toMatchObject({ block: '' });
  });

  it('reads a nested block too', () => {
    const findings = validateComponentTypes(
      page([{ type: 'page:card', properties: { children: [{ type: 'object-gird' }] } }]),
      MANIFEST,
    );
    expect(findings.map((f) => [f.severity, f.userTextParams?.suggestion])).toEqual([['warning', 'object-grid']]);
  });

  it.each([
    ['object-metirc', 'object-metric'],
    ['ojbect-chart', 'object-chart'],
    ['object_metric', 'object-metric'],
    ['Object-Metric', 'object-metric'],
    ['objectmetric', 'object-metric'],
    ['dashbord', 'dashboard'],
    ['gird', 'grid'],
  ])('%s is offered %s', (type, suggestion) => {
    expect(validateComponentTypes(page([{ type }]), MANIFEST).map((f) => f.userTextParams?.suggestion)).toEqual([suggestion]);
  });

  it.each([
    ['a custom name', 'acme-weather'],
    ['a dot shape', 'custom.widget'],
    ['another plugin\'s namespace', 'mcp:connect-agnet'],
    ['a short word two edits from another', 'mark2'],
    ['a short word one edit from another', 'cards'],
    ['a two-letter swap', 'td'],
    ['a short word behind a family prefix', 'object-tile'],
    ['a registered name the manifest does not carry', 'object-view'],
    ['a known name', 'object-metric'],
  ])('%s says nothing: %s', (_what, type) => {
    expect(validateComponentTypes(page([{ type }]), MANIFEST)).toEqual([]);
  });

  it('says nothing without a usable manifest', () => {
    for (const manifest of [undefined, null, {}, { components: [] }, 'x']) {
      expect(validateComponentTypes(page([{ type: 'object-metirc' }]), manifest)).toEqual([]);
    }
  });

  it('a name the project\'s own manifest declares is known', () => {
    const own = { components: { ...MANIFEST.components, 'object-metrix': {} } };
    expect(validateComponentTypes(page([{ type: 'object-metrix' }]), MANIFEST)).toHaveLength(1);
    expect(validateComponentTypes(page([{ type: 'object-metrix' }]), own)).toEqual([]);
  });

  it('no name the repository registers reads as a slip of another one', () => {
    const open = REGISTERED.filter((name) => !name.includes(':'));
    // The lit control: the list was read, and it holds names the manifest lacks.
    expect(open).toContain('object-view');
    expect(open).toContain('mark');
    const pairs = open.flatMap((a) => open.filter((b) => b !== a && isNearMiss(a, b)).map((b) => `${a} ~ ${b}`));
    expect(pairs).toEqual([]);
    // …and the rule itself, over all of them, namespaced names included.
    expect(
      validateComponentTypes(page(REGISTERED.map((type) => ({ type }))), MANIFEST).filter((f) => f.severity === 'warning'),
    ).toEqual([]);
  });

  it('the save door returns it as an advisory and does not refuse the page', () => {
    const save = (type: string) =>
      runRuntimeAuthoringRules({
        type: 'page',
        item: { name: 'sales', label: 'Sales', type: 'app', regions: [{ name: 'main', components: [{ type }] }] },
        sduiManifest: MANIFEST,
      });
    const near = save('object-metirc');
    expect(near.errors).toEqual([]);
    expect(near.advisories.filter((f) => f.rule === COMPONENT_TYPE_UNKNOWN).map((f) => f.message)).toEqual([
      expect.stringContaining("'object-metric'"),
    ]);
    const custom = save('acme-weather');
    expect(custom.errors).toEqual([]);
    expect(custom.advisories.filter((f) => f.rule === COMPONENT_TYPE_UNKNOWN)).toEqual([]);
  });

  it.each(['validate', 'lint', 'build'] as const)('`os %s` gets it from the same manifest', (command) => {
    const stack = page([{ type: 'object-metirc' }, { type: 'acme-weather' }]);
    const found = runAuthoringRules(command, { normalized: stack, parsed: stack, sduiManifest: MANIFEST })
      .filter((f) => f.rule === COMPONENT_TYPE_UNKNOWN);
    expect(found.map((f) => [f.severity, f.path])).toEqual([['warning', 'pages[0].regions[0].components[0].type']]);
  });
});

describe('[#22161] one-line verdicts — component-type-unknown', () => {
  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    // The coverage control first: the id fired, and the retired arm fired for
    // every retired type, so the shape assertion below cannot pass over a
    // record that skipped an arm.
    expect([...new Set(fired.map((f) => f.rule))]).toEqual([COMPONENT_TYPE_UNKNOWN]);
    for (const type of RETIRED_PAGE_COMPONENT_TYPES.keys()) {
      expect(fired.some((f) => f.message === retiredVerdict(type)), type).toBe(true);
    }
    for (const f of fired) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('the namespace verdict reads as one sentence', () => {
    const [f] = validateComponentTypes(page([{ type: 'global:serch' }]));
    expect(f.message).toBe(
      "`global:serch` is not a declared type of the reserved `global:` namespace, so the page draws a " +
        "placeholder in its place. Did you mean 'global:search'?",
    );
  });

  it('retiredTypeHead cuts at the first dash, else the first sentence, and never rewrites', () => {
    expect(retiredTypeHead('`a:b` is gone — use `a:c` instead.')).toBe('`a:b` is gone');
    expect(retiredTypeHead('`a:b` is gone. Use `a:c` instead.')).toBe('`a:b` is gone');
    expect(retiredTypeHead('`a:b` is gone.')).toBe('`a:b` is gone');
  });

  it('`os explain` carries what the verdict no longer says', () => {
    const entry = explainRule(COMPONENT_TYPE_UNKNOWN);
    expect(entry, 'no `os explain component-type-unknown` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    for (const fact of [
      'an arbitrary string parses',
      'component-placeholder scaffold',
      '`ComponentPropsMap`',
      'measured clean',
      '`RETIRED_PAGE_COMPONENT_TYPES`',
      '`user:profile`',
      '`os validate`',
      '`object-metirc`',
      '`sdui.manifest.json`',
    ]) {
      expect(text, `explanation names ${fact}`).toContain(fact);
    }
    // One copy of the guidance: the explanation names where the prescription
    // lives and never restates one.
    for (const prescription of RETIRED_PAGE_COMPONENT_TYPES.values()) {
      expect(text).not.toContain(prescription.slice(0, 80));
    }
  });
});

// [#22161] Slice 11: the `fix:` line. The retired arm's hint said "Apply the
// prescription above" after the verdict had been cut to the prescription's
// head; it now carries the remedy, cut (never rewritten) from the same entry.
describe('[#22161] one-line fixes — component-type-unknown', () => {
  it('every `fix:` line the cases above fired is one line of at most 200 characters', () => {
    // Coverage control: the retired arm fired for every retired type, and the
    // own-namespace arm fired, so the bound cannot pass over an arm.
    for (const type of RETIRED_PAGE_COMPONENT_TYPES.keys()) {
      expect(fired.some((f) => f.hint === retiredTypeRemedy(RETIRED_PAGE_COMPONENT_TYPES.get(type)!)), type).toBe(true);
    }
    expect(fired.some((f) => f.hint.includes('give it its own namespace'))).toBe(true);
    for (const f of fired) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('each retired type\'s remedy, as the map words it', () => {
    expect(retiredTypeRemedy(RETIRED_PAGE_COMPONENT_TYPES.get('user:profile')!)).toBe(
      'Delete the component node and let the shell render the profile',
    );
    expect(retiredTypeRemedy(RETIRED_PAGE_COMPONENT_TYPES.get('element:form')!)).toBe(
      'Delete the `element:form` component and use the object-bound `object-form` block instead',
    );
  });

  it('retiredTypeRemedy cuts the "delete the" sentence, at its dash only past 200, and never rewrites', () => {
    expect(retiredTypeRemedy('`a:b` is gone — x. Delete the `a:b` node — use `a:c`. Run it.'))
      .toBe('Delete the `a:b` node — use `a:c`');
    expect(retiredTypeRemedy(`\`a:b\` is gone: delete the node and ${'x'.repeat(200)} — then y.`))
      .toBe(`Delete the node and ${'x'.repeat(200)}`);
    expect(retiredTypeRemedy('`a:b` is gone.')).toMatch(/^Delete the component node/);
  });

  it('the own-namespace arm reads as one line and keeps the example name', () => {
    const [f] = validateComponentTypes(page([{ type: 'record:zzzz_qqqq_wwww' }]));
    expect(f.hint).toBe(
      'Use a declared component type, or — for a custom component registered by your own plugin — give it ' +
        'its own namespace (e.g. `my-plugin:zzzz_qqqq_wwww`)',
    );
    expect(explainRule(COMPONENT_TYPE_UNKNOWN)!.paragraphs.join('\n')).toContain(
      'cannot be mistaken for platform vocabulary',
    );
  });
});
