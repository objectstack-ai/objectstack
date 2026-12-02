// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Relevance COVERAGE of the migration chain, from protocol 19 on, and why a
 * question stays open.
 *
 * `os migrate meta --from 18` hands a two-object app every protocol-19 manual
 * notice unless an entry carries a structured `relevantWhen` question the
 * stack can answer `absent` (ADR-0087 D3, "never silence": the one exit, and
 * never a match against the prose of `surface`). So every entry from
 * protocol 19 on is in exactly one of two places:
 *
 * - it carries `relevantWhen` (enumerated, keys and all, by the reviewed
 *   table of `semantic-relevance.test.ts`); or
 * - it is on {@link STAYS_LISTED} below, which says why no question over the
 *   stack can judge it: its surface is host code, or a deployment's own state
 *   and doors, or something every stack carries.
 *
 * An entry in neither place is NAMED, one `todo` per entry with what to do,
 * and fails nothing. That is how an entry that lands later is judged and not
 * broken: the coverage enumerates the registry, never a list or a count of
 * today's entries, so a new entry file shows up in every run's output on the
 * day it lands, and a red would instead stop a pull that never touched this
 * file. What does fail is what the reviewed tables state: an entry on
 * STAYS_LISTED that carries a question, a row naming no registered entry, a
 * row with no class or reason; and the enumeration of
 * `semantic-relevance.test.ts` fails when an entry gains, loses or changes a
 * question.
 *
 * The second half pins why a question stays open (`MigrationChainResult.unanswered`):
 * a stack listing a plugin answers `unknown`, and the result names the
 * entries and what could not be read, so the printer can say why they are
 * still listed. And it pins the acceptance shapes: the blank template's stack
 * (no `plugins:`) proves `agents` and `knowledgeSources` absent; the 18.6.0
 * template's stack (three connector plugins) cannot, and says so.
 */

import { describe, expect, it } from 'vitest';

import { applyMetaMigrations, semanticRelevanceVerdict } from './chain.js';
import { MIGRATIONS_BY_MAJOR, MIGRATION_MAJORS } from './registry.js';
import type { MigrationChainResult, SemanticRelevance } from './types.js';

/** The first major whose every entry this coverage judges. */
const COVERAGE_FROM_MAJOR = 19;

/**
 * Why an entry carries no question:
 *
 * - `code` — the surface is host code (an import, an exported helper or
 *   schema, a service interface, a React prop, or a source registered through
 *   one), which no stack key carries;
 * - `deployment` — the surface is a deployment's own state or doors (rows it
 *   stores, the packages it installs and which of them hold a name, a save, a
 *   read or a grant at run time), or the entry's check is run against the
 *   rows a deployment stores — none of which the stack shows;
 * - `every-stack` — the surface is something every stack carries, so no
 *   stack can prove it absent.
 */
type StaysListedClass = 'code' | 'deployment' | 'every-stack';

/** `major:id` → why the entry is listed whatever the stack holds. */
const STAYS_LISTED: Readonly<Record<string, { readonly class: StaysListedClass; readonly why: string }>> = {
  '19:ai-build-progress-frame-retired': { class: 'code', why: 'host code importing six exported names' },
  '19:ai-context-package-scoped-name': {
    class: 'deployment',
    why: 'a context-pack name the installed packages hold, read and written by name at run time',
  },
  '19:ai-pending-action-queue-merged-into-confirmation-service': {
    class: 'code',
    why: 'service interface members a host implements or calls',
  },
  '19:bare-write-beside-disabled-row-refused-naming-shippers': {
    class: 'deployment',
    why: 'a write that names no package beside rows of installed, disabled packages',
  },
  '19:bundle-without-canonical-member-bare-read-absent': {
    class: 'deployment',
    why: 'a read by name of a bundle member an address does or does not hold',
  },
  '19:chart-series-measure-format-carrier-refused': {
    class: 'code',
    why: 'a static SDUI node of the UI types package and its TypeScript twin, not a stack schema',
  },
  '19:data-table-staged-edit-retired': { class: 'code', why: 'host component props and a renderer schema' },
  '19:define-form-studio-helper-renamed-define-metadata-form': {
    class: 'code',
    why: 'an exported helper renamed, and the module suffix of its callers',
  },
  '19:disabled-holder-package-less-row-bare-read-judged-as-absent': {
    class: 'deployment',
    why: 'a read that names no package, judged against installed packages and stored rows',
  },
  '19:disabled-holder-package-less-row-bare-write-refused': {
    class: 'deployment',
    why: 'a write that names no package, judged against installed packages and stored rows',
  },
  '19:doc-bare-read-environment-entry-first': {
    class: 'deployment',
    why: 'a read of a doc beside the environment\'s own stored row of its name',
  },
  '19:environment-action-on-another-object-answers-first': {
    class: 'deployment',
    why: 'a read of an action beside the environment\'s own stored row of its name',
  },
  '19:flow-variable-key-reserved-segment-refused': {
    class: 'deployment',
    why: 'its check is `os migrate meta --stored` over the flows a deployment stores, and a run\'s resume signal',
  },
  '19:form-type-define-form-and-packageless-list-at-form-name': {
    class: 'code',
    why: 'an exported helper, and a package-less view write at run time',
  },
  '19:hydrated-doc-row-wears-no-holder-envelope': {
    class: 'deployment',
    why: 'a read after a restart of stored rows beside installed packages',
  },
  '19:knowledge-chunk-metadata-retired': { class: 'code', why: 'an adapter\'s chunk literals' },
  '19:knowledge-search-uncoded-adapter-throw-refused': {
    class: 'code',
    why: 'what an adapter throws at search time',
  },
  '19:knowledge-source-content-lists-fields': {
    class: 'code',
    why: 'a source registered in code (the service plugin\'s sources, the service\'s registerSource) too',
  },
  '19:knowledge-source-file-http-kinds-retired': {
    class: 'code',
    why: 'host code calling the service\'s indexDocument / deleteDocument too',
  },
  '19:knowledge-source-inert-keys-retired': {
    class: 'code',
    why: 'a source registered in code, and exported schemas, too',
  },
  '19:knowledge-source-registration-governed': { class: 'code', why: 'a source registered in code' },
  '19:knowledge-source-save-refused-while-knowledge-service-not-enabled': {
    class: 'deployment',
    why: 'an author\'s save at run time on a deployment with no embedder or store',
  },
  '19:knowledge-source-save-refused-without-knowledge-service': {
    class: 'deployment',
    why: 'an author\'s save at run time on a deployment whose stack declares no knowledge — the surface is the absence',
  },
  '19:knowledge-source-unmounted-adapter-refused-at-save': {
    class: 'deployment',
    why: 'an author\'s save at run time naming an adapter the deployment does not mount',
  },
  '19:non-pair-custom-arrangement-refused': {
    class: 'deployment',
    why: 'a `.custom` package\'s extension at the save, publish and install doors; `os validate` does not judge it',
  },
  '19:package-less-action-row-judged-at-its-key': {
    class: 'deployment',
    why: 'a read of an action beside installed packages and a stored package-less row',
  },
  '19:packages-adopt-orphans-door-retired': { class: 'code', why: 'a REST door and the client method that calls it' },
  '19:permission-view-all-modify-all-cast-no-field-vote': {
    class: 'deployment',
    why: 'its check covers every permission set the deployment stores, which no conversion rewrites',
  },
  '19:protocol-18-range-refused': {
    class: 'every-stack',
    why: 'the manifest\'s protocol range — every stack has a manifest — and every installed package\'s',
  },
  '19:publish-refuses-object-draft-the-current-schema-refuses': {
    class: 'deployment',
    why: 'the publish of a stored object draft',
  },
  '19:record-currency-sibling-extension-judged-as-served': {
    class: 'deployment',
    why: 'saves, installs and reloads on a running server; not the cold boot a stack makes',
  },
  '19:seed-object-unknown-refused': { class: 'deployment', why: 'a seed saved through the metadata save door' },
  '19:self-registration-permission-set-reaches-invited-sign-ups': {
    class: 'deployment',
    why: 'the deployment\'s sign-up posture and its pending invitations',
  },
  '19:share-user-recipient-unresolved-refused': {
    class: 'deployment',
    why: 'a share or a sharing rule written at run time',
  },
  '19:stack-package-duplicate-entry-refused-at-every-door': {
    class: 'every-stack',
    why: 'a duplicate in any named collection of a composed package: no key set narrower than the whole stack',
  },
  '19:view-column-state-retired': { class: 'deployment', why: 'stored view rows only' },
  '19:view-forms-move-to-form-type': {
    class: 'deployment',
    why: 'its check previews the deployment\'s protocol switch over the forms it stores',
  },
};

const STAYS_LISTED_CLASSES: readonly StaysListedClass[] = ['code', 'deployment', 'every-stack'];

/** Every registered entry from {@link COVERAGE_FROM_MAJOR} on, keyed `major:id`. */
const COVERED = MIGRATION_MAJORS.filter((m) => m >= COVERAGE_FROM_MAJOR).flatMap((major) =>
  MIGRATIONS_BY_MAJOR[major]!.semantic.map((entry) => ({ key: `${major}:${entry.id}`, entry })),
);

/** The entries from protocol 19 on that carry no question and are not on {@link STAYS_LISTED}. */
const UNJUDGED = COVERED.filter(({ key, entry }) => !entry.relevantWhen && !(key in STAYS_LISTED)).map(
  ({ key }) => key,
);

describe('entries no question judges yet: each named, none failed (COVERAGE, report)', () => {
  // One todo per entry, in every run's output. Each is listed to every stack,
  // whatever it holds. If its surface is authored metadata under top-level
  // stack keys, give it `relevantWhen: { kind: 'stack-declares', keys: [...] }`
  // naming every key it can be written under (and its row in
  // semantic-relevance.test.ts); otherwise add it to STAYS_LISTED, with why no
  // question over the stack can judge it.
  for (const key of UNJUDGED) {
    it.todo(`${key}: carries no relevantWhen and is not on STAYS_LISTED — give it a question or a row`);
  }
  it('partitions the registry: each entry carries a question, is on the table, or is named here', () => {
    const questioned = COVERED.filter(({ entry }) => entry.relevantWhen).length;
    const tabled = COVERED.filter(({ key }) => key in STAYS_LISTED).length;
    expect(questioned + tabled + UNJUDGED.length).toBe(COVERED.length);
  });
});

describe('every entry from protocol 19 on is judged for relevance (COVERAGE)', () => {
  it('an entry on the table carries no question: one that gains a question leaves the table', () => {
    const both = COVERED.filter(({ key, entry }) => entry.relevantWhen && key in STAYS_LISTED).map(({ key }) => key);
    expect(both).toEqual([]);
  });

  it('the table names only registered entries, each with a class and a reason', () => {
    const registered = new Set(COVERED.map(({ key }) => key));
    expect(Object.keys(STAYS_LISTED).filter((k) => !registered.has(k))).toEqual([]);
    for (const [key, row] of Object.entries(STAYS_LISTED)) {
      expect(STAYS_LISTED_CLASSES, key).toContain(row.class);
      expect(row.why.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('anti-vacuity: the coverage reads a non-empty population holding both kinds', () => {
    expect(COVERED.some(({ entry }) => entry.relevantWhen)).toBe(true);
    expect(COVERED.some(({ key }) => key in STAYS_LISTED)).toBe(true);
  });
});

/** The stack the blank template authors: collections from its barrels, no `plugins:`. */
const BLANK_TEMPLATE_STACK = {
  manifest: {
    id: 'com.example.blank',
    namespace: 'blank',
    version: '0.1.0',
    type: 'app',
    name: 'Blank Starter',
    engines: { protocol: '^18' },
  },
  requires: ['automation', 'triggers'],
  objects: [
    { name: 'company', label: 'Company', fields: { name: { type: 'text', label: 'Name' } } },
    { name: 'contact', label: 'Contact', fields: { name: { type: 'text', label: 'Name' } } },
  ],
  views: [],
  actions: [],
  flows: [],
  dashboards: [],
  apps: [{ name: 'blank_app', label: 'Blank' }],
  skills: [],
  picklists: [],
  permissions: [],
  datasets: [],
};

/** A plugin instance, as the 18.6.0 template's `new ConnectorRestPlugin()` hands one over. */
class ConnectorLikePlugin {
  name = 'com.example.connector';
}

const AGENT_ENTRY = '19:agent-model-provider-retired';
const KNOWLEDGE_ENTRY = '19:knowledge-source-publish-refuses-missing-references-and-gated-objects';
const ids = (todos: MigrationChainResult['todos']) => todos.map((t) => `${t.toMajor}:${t.id}`);

describe('the blank template proves agents and knowledge sources absent; a plugin says why it cannot (ACCEPTANCE)', () => {
  const run = (stack: Record<string, unknown>) => applyMetaMigrations(stack, 18, 19);

  it('the blank template\'s stack names both notices absent, and leaves no question open', () => {
    const result = run(BLANK_TEMPLATE_STACK);
    expect(ids(result.absentTodos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));
    // Anti-vacuity: notices about what it does author stay listed.
    expect(ids(result.absentTodos)).not.toContain('19:field-group-shadowed-six-highlights');
    expect(result.unanswered).toBeUndefined();
  });

  it('a stack that declares an agent and a knowledge source keeps both notices (control)', () => {
    const result = run({
      ...BLANK_TEMPLATE_STACK,
      agents: [{ name: 'helper', label: 'Helper' }],
      knowledgeSources: [{ name: 'kb', label: 'KB' }],
    });
    expect(ids(result.todos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));
    expect(ids(result.absentTodos)).not.toContain(AGENT_ENTRY);
    expect(ids(result.absentTodos)).not.toContain(KNOWLEDGE_ENTRY);
  });

  it('the 18.6.0 template\'s stack (three connector plugins) proves nothing absent, and names why', () => {
    const plugins = [new ConnectorLikePlugin(), new ConnectorLikePlugin(), new ConnectorLikePlugin()];
    const result = run({ ...BLANK_TEMPLATE_STACK, plugins });
    expect(result.absentTodos).toEqual([]);
    expect(result.unanswered).toBeDefined();
    expect(ids(result.unanswered!.todos)).toEqual(expect.arrayContaining([AGENT_ENTRY, KNOWLEDGE_ENTRY]));
    expect(result.unanswered!.unread).toEqual(['plugins']);
  });

  it('names only the entries whose question stayed open, as the same objects, in chain order', () => {
    const result = run({ ...BLANK_TEMPLATE_STACK, plugins: [new ConnectorLikePlugin()] });
    const open = result.unanswered!.todos;
    for (const t of open) {
      expect(result.todos.includes(t), `${t.id} is the todos object`).toBe(true);
      expect(t.relevantWhen, `${t.id} carries a question`).toBeDefined();
    }
    const position = new Map(result.todos.map((t, i) => [t, i]));
    const at = open.map((t) => position.get(t)!);
    expect(at).toEqual(at.slice().sort((a, b) => a - b));
    // A question the stack visibly answers `present` (it declares objects) is not open.
    expect(ids(open)).not.toContain('19:field-group-shadowed-six-highlights');
  });

  it('a value the question cannot read is named by its key; a tier preset by `tiers`', () => {
    const unreadable = run({ ...BLANK_TEMPLATE_STACK, agents: () => [] });
    expect(ids(unreadable.unanswered!.todos)).toContain(AGENT_ENTRY);
    expect(unreadable.unanswered!.unread).toEqual(['agents']);
    expect(ids(unreadable.absentTodos)).toContain(KNOWLEDGE_ENTRY);

    const tiered = run({ ...BLANK_TEMPLATE_STACK, tiers: ['ai'] });
    expect(tiered.unanswered!.unread).toEqual(['tiers']);
  });
});

describe('what an unknown answer could not read (EVALUATION)', () => {
  const q = { kind: 'stack-declares', keys: ['agents'] } as unknown as SemanticRelevance;

  it('collects only when the answer is unknown', () => {
    const unread = new Set<string>();
    expect(semanticRelevanceVerdict(q, [{}], unread)).toBe('absent');
    expect(semanticRelevanceVerdict(q, [{ agents: [{}], plugins: ['x'] }], unread)).toBe('present');
    expect([...unread]).toEqual([]);
    expect(semanticRelevanceVerdict(q, [{ plugins: ['x'] }], unread)).toBe('unknown');
    expect([...unread]).toEqual(['plugins']);
  });

  it('names a package body by its position, and a stack that is not a plain object as `(stack)`', () => {
    const unread = new Set<string>();
    expect(
      semanticRelevanceVerdict(q, [{ packages: [{ manifest: { id: 'a' } }, 'b', { manifest: { agents: 'x' } }] }], unread),
    ).toBe('unknown');
    expect([...unread]).toEqual(['packages[1]', 'packages[2].manifest.agents']);

    const other = new Set<string>();
    expect(semanticRelevanceVerdict(q, [[]], other)).toBe('unknown');
    expect([...other]).toEqual(['(stack)']);
  });

  it('over several checkpoints, a checkpoint that answered present leaves nothing to explain', () => {
    const unread = new Set<string>();
    expect(semanticRelevanceVerdict(q, [{ plugins: ['x'] }, { agents: [{}] }], unread)).toBe('present');
    expect([...unread]).toEqual([]);
  });
});
