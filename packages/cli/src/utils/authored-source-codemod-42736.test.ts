// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` over the shape every scaffolded app has: objects
 * built with `ObjectSchema.create` and `Field.*`, and each one handed to
 * `defineSeed` by the module that holds its sample rows.
 *
 * ## What is pinned
 *
 *  1. An object handed to `defineSeed` of `@objectstack/spec` is written, under
 *     every spelling of that import the walk resolves. A project's own function
 *     of that name, a call where the name may be a local one, and any other
 *     second use still refuse `[shared]`; so does an edit at a key the helper
 *     reads. `SEED_HELPER_READS` is held to what the installed helper reads.
 *  2. A field built by a `Field.*` helper that spreads its config last is
 *     written in that config; the helpers that rewrite it are not followed. A
 *     key the helper writes itself is never removed from it: the helper's own
 *     value would come back. `FIELD_CONFIG_ARGUMENT` and `FIELD_HELPER_KEYS`
 *     are held to the installed `Field`.
 *  3. A change reported at the place content moved TO is one unit with the
 *     removal at the place it came FROM, read from the entry's `from`.
 *  4. Elements a conversion adds after the ones an array had are written after
 *     them, with nothing else of the array rewritten.
 *  5. A key is not removed from a literal, plain or a `Field.*` config, that
 *     spreads an object carrying the key, or one whose keys cannot be read: the
 *     spread's value would come back. That one site is refused, the spread
 *     named; a spread without the key holds nothing back.
 *  6. Keys are added to a literal whose last member has no trailing comma.
 *
 * In-process over the planner, against temp projects with no dependencies: no
 * process is spawned and no kernel is booted.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Field, defineSeed, seedFile } from '@objectstack/spec/data';
import type { MigrationApplication } from '@objectstack/spec/migrations';
import { diffStacks, planAuthoredSourceWrite, type Segment } from './authored-source-codemod.js';
import { FIELD_CONFIG_ARGUMENT, FIELD_HELPER_KEYS } from './authored-source-field-helpers.js';
import { moveSource } from './authored-source-move-paths.js';
import { SEED_HELPER_READS } from './authored-source-seed-helper.js';

const root = mkdtempSync(join(tmpdir(), 'os-codemod-42736-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let seq = 0;

function writeProject(files: Record<string, string>): string {
  const dir = join(root, `case-${++seq}`);
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return join(dir, 'objectstack.config.ts');
}

const entry = (path: string, from = 'a', to = 'b', conversionId = 'probe'): MigrationApplication =>
  ({ toMajor: 19, conversionId, surface: 'probe', from, to, path });

/** `text` with `from` replaced by `to`, where `from` occurs exactly once. */
function edit(text: string, from: string, to: string): string {
  const parts = text.split(from);
  expect(parts.length, `expected exactly one occurrence of ${JSON.stringify(from)}`).toBe(2);
  return parts.join(to);
}

const COMPANY = `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Company = ObjectSchema.create({
  name: 'company',
  label: 'Company',
  fields: {
    name: Field.text({ label: 'Name' }),
  },
});
`;
const CONFIG = `import * as objects from './src/objects';
import * as data from './src/data';

export default { objects: Object.values(objects), data: Object.values(data) };
`;
const SEED = `import { defineSeed } from '@objectstack/spec/data';
import { Company } from '../objects';

export const companies = defineSeed(Company, { records: [{ name: 'Acme' }] });
`;
/** The loaded stack; `fields.name.type` is what \`Field.text\` writes. */
const LOADED = {
  objects: [{ name: 'company', label: 'Company', fields: { name: { type: 'text', label: 'Name' } } }],
  data: [{ object: 'company', records: [{ name: 'Acme' }] }],
};

/** A copy of {@link LOADED} with its one object replaced. */
const withCompany = (company: Record<string, unknown>) => ({ ...LOADED, objects: [{ ...LOADED.objects[0], ...company }] });

async function planCompany(
  files: Record<string, string>,
  migrated: Record<string, unknown> = withCompany({ label: 'Firm' }),
  path = 'objects[0].label',
) {
  return planAuthoredSourceWrite({
    configPath: writeProject({
      'objectstack.config.ts': CONFIG,
      'src/objects/index.ts': "export { Company } from './company.object';\n",
      'src/objects/company.object.ts': COMPANY,
      ...files,
    }),
    config: LOADED,
    namedExports: [],
    normalized: LOADED,
    migrated,
    applied: [entry(path)],
  });
}

const kinds = (p: Awaited<ReturnType<typeof planCompany>>) => p.manual.map((m) => m.refusal.kind);

describe('an object handed to `defineSeed` of @objectstack/spec is not a second use', () => {
  it.each([
    ['as the scaffold writes it', SEED],
    ['imported from the package root, under an alias', edit(edit(SEED,
      "{ defineSeed } from '@objectstack/spec/data'", "{ defineSeed as seed } from '@objectstack/spec'"), 'defineSeed(', 'seed(')],
    ['through a namespace import of the package', edit(edit(SEED,
      '{ defineSeed }', '* as spec'), 'defineSeed(', 'spec.defineSeed(')],
    ['bound to a name of the module', edit(edit(SEED,
      'export const', 'const seed = defineSeed;\nexport const'), '= defineSeed(', '= seed(')],
    ['the object read off a namespace import', edit(edit(SEED,
      '{ Company }', '* as objects'), '(Company,', '(objects.Company,')],
    ['the object under `as`', edit(SEED, '(Company,', '(Company as any,')],
  ])('is written: %s', async (_name, seed) => {
    const p = await planCompany({ 'src/data/index.ts': seed });
    expect(kinds(p)).toEqual([]);
    expect(p.rewrites.map((r) => r.file)).toEqual(['src/objects/company.object.ts']);
    expect(p.rewrites[0]!.after).toBe(edit(COMPANY, "label: 'Company'", "label: 'Firm'"));
  });

  it.each([
    ['a function of the project named `defineSeed`', {
      'src/data/index.ts': edit(SEED, "'@objectstack/spec/data'", "'../seed'"),
      'src/seed.ts': 'export function defineSeed(object: any, seed: any) { return { ...seed, object: object.name, title: object.label }; }\n',
    }],
    ['the helper called where its name may be a local one', {
      'src/data/index.ts': `${edit(SEED, 'export const companies = defineSeed(Company, { records: [{ name: \'Acme\' }] });\n', '')}
const build = (defineSeed: any) => [defineSeed(Company, { records: [] })];
export const companies = build(() => ({ object: 'company', records: [{ name: 'Acme' }] }))[0];
`,
    }],
    ['a second use beside the seed', { 'src/data/index.ts': `${SEED}\nconst title = Company.label;\nexport { title as default };\n` }],
    ['the object passed as another argument', { 'src/data/index.ts': edit(SEED, "[{ name: 'Acme' }]", '[Company]') }],
    ['a member of the object passed, not the object', { 'src/data/index.ts': edit(SEED, '(Company,', '(Company.fields.name,') }],
  ])('is still refused [shared]: %s', async (_name, files) => {
    const p = await planCompany(files);
    expect(kinds(p)).toEqual(['shared']);
    expect(p.rewrites).toEqual([]);
  });

  it('is still refused [shared] for an edit at a key the helper reads', async () => {
    const literal = edit(COMPANY, "Field.text({ label: 'Name' })", "{ type: 'text', label: 'Name' }");
    const files = { 'src/data/index.ts': SEED, 'src/objects/company.object.ts': literal };
    const retyped = await planCompany(
      files, withCompany({ fields: { name: { type: 'textarea', label: 'Name' } } }), 'objects[0].fields.name.type');
    expect(kinds(retyped)).toEqual(['shared']);
    expect(retyped.manual[0]!.refusal.reason).toContain('`fields.name.type`');
    expect(kinds(await planCompany(files, withCompany({ fields: {} }), 'objects[0].fields.name'))).toEqual(['shared']);
    // The control: the key beside it is written.
    expect(kinds(await planCompany(
      files, withCompany({ fields: { name: { type: 'text', label: 'Title' } } }), 'objects[0].fields.name.label'))).toEqual([]);
  });

  it('`SEED_HELPER_READS` is what the installed helper reads off the object', () => {
    const reads = new Set<string>();
    const record = (value: unknown, path: string[]): unknown => {
      if (typeof value !== 'object' || value === null) {
        reads.add(path.join('.'));
        return value;
      }
      return new Proxy(value, {
        get: (target, key) => (typeof key === 'string' && !(key in Object.prototype)
          ? record((target as Record<string, unknown>)[key], [...path, path.at(-1) === 'fields' || path.at(-1) === 'systemFields' ? '*' : key])
          : Reflect.get(target, key)),
      });
    };
    const object = {
      name: 'company', label: 'Company', description: 'A company', managedBy: undefined, ownership: 'user',
      systemFields: { tenant: true, audit: true }, tenancy: { enabled: true }, fieldGroups: [], relatedLists: [],
      fields: { name: { type: 'text', label: 'Name' }, logo: { type: 'image', label: 'Logo' } },
    };
    defineSeed(record(object, []) as typeof object, {
      records: [{ name: 'Acme', logo: seedFile('logo.png') as any }],
      columns: { name: { applyOn: 'create' } as any },
      dependsOn: ['other'],
    });
    // `multiple` is read by the parameter's type alone (`SeedFieldValue`).
    const typeOnly = 'fields.*.multiple';
    expect([...reads, typeOnly].sort()).toEqual(SEED_HELPER_READS.map((r) => r.join('.')).sort());
  });
});

describe('a field built by a `Field.*` helper is written in the config it spreads', () => {
  const LOOKUP = edit(COMPANY, "name: Field.text({ label: 'Name' }),", "parent: Field.lookup('company', { label: 'Parent', title: 'Units' }),");
  const PARENT = { type: 'lookup', reference: 'company', label: 'Parent', title: 'Units' };
  const stackOf = (parent: Record<string, unknown>) => ({ objects: [{ name: 'company', label: 'Company', fields: { parent } }] });
  const run = (source: string, field: Record<string, unknown>, path: string, loaded = stackOf(PARENT)) => planAuthoredSourceWrite({
    configPath: writeProject({
      'objectstack.config.ts': "import * as objects from './src/objects';\n\nexport default { objects: Object.values(objects) };\n",
      'src/objects/index.ts': "export { Company } from './company.object';\n",
      'src/objects/company.object.ts': source,
    }),
    config: loaded,
    namedExports: [],
    normalized: loaded,
    migrated: stackOf(field),
    applied: [entry(path)],
  });

  it('removes a key of the config', async () => {
    const p = await run(LOOKUP, { type: 'lookup', reference: 'company', label: 'Parent' }, 'objects[0].fields.parent.title');
    expect(p.manual).toEqual([]);
    expect(p.rewrites[0]!.after).toBe(edit(LOOKUP, ", title: 'Units'", ''));
  });

  it('refuses a key the helper supplied, not the config', async () => {
    const p = await run(LOOKUP, { ...PARENT, reference: 'firm' }, 'objects[0].fields.parent.reference');
    expect(p.manual.map((m) => m.refusal.kind)).toEqual(['injected']);
  });

  it('refuses a helper that rewrites its config, and one of the project under the same name', async () => {
    const without = { type: 'lookup', reference: 'company', label: 'Parent' };
    const user = edit(LOOKUP, "Field.lookup('company', ", 'Field.user(');
    const own = edit(edit(LOOKUP, 'ObjectSchema, Field', 'ObjectSchema'), '\nexport', "import { Field } from '../fields';\n\nexport");
    for (const source of [user, own]) {
      const p = await run(source, without, 'objects[0].fields.parent.title');
      expect(p.manual.map((m) => m.refusal.kind)).toEqual(['helper']);
    }
  });

  /** The file with `call` as its one field. */
  const withField = (call: string) => edit(COMPANY, "name: Field.text({ label: 'Name' }),", `parent: ${call},`);
  /** Plan the field `call` builds from `before` to `after`, reported at `key` of the field. */
  const change = (call: string, before: Record<string, unknown>, after: Record<string, unknown>, key: string) =>
    run(withField(call), after, `objects[0].fields.parent.${key}`, stackOf(before));

  it.each([
    ['max of Field.rating', "Field.rating(5, { label: 'R', max: 10 })",
      { type: 'rating', max: 10, label: 'R' }, { type: 'rating', label: 'R' }, 'max', 'Field.rating(…)'],
    ['reference of Field.lookup', "Field.lookup('company', { label: 'R', reference: 'firm' })",
      { type: 'lookup', reference: 'firm', label: 'R' }, { type: 'lookup', label: 'R' }, 'reference', 'Field.lookup(…)'],
    ['type of Field.text', "Field.text({ label: 'R', type: 'textarea' })",
      { type: 'textarea', label: 'R' }, { label: 'R' }, 'type', 'Field.text(…)'],
    ['the old key of a rename', "Field.rating(5, { label: 'R', max: 10 })",
      { type: 'rating', max: 10, label: 'R' }, { type: 'rating', limit: 10, label: 'R' }, 'max', 'Field.rating(…)'],
    ['the old key of a rename that also changes the value', "Field.rating(5, { label: 'R', max: 10 })",
      { type: 'rating', max: 10, label: 'R' }, { type: 'rating', limit: 20, label: 'R' }, 'max', 'Field.rating(…)'],
    ['a key of a helper inside another one\'s config', "Field.text(Field.lookup('company', { label: 'R', reference: 'firm' }))",
      { type: 'lookup', reference: 'firm', label: 'R' }, { type: 'lookup', label: 'R' }, 'reference', 'Field.lookup(…)'],
  ])('refuses to remove a key the helper writes itself: %s', async (_name, call, before, after, key, helper) => {
    const p = await change(call, before, after, key);
    expect(p.manual.map((m) => m.refusal.kind)).toEqual(['helper']);
    expect(p.manual[0]!.refusal.reason).toContain(`\`${helper}\` writes \`${key}\` itself`);
    expect(p.rewrites).toEqual([]);
  });

  it.each([
    ['a new value for it', "Field.rating(5, { label: 'R', max: 10 })", "Field.rating(5, { label: 'R', max: 8 })",
      { type: 'rating', max: 10, label: 'R' }, { type: 'rating', max: 8, label: 'R' }, 'max'],
    ['a key taken out of its value', "Field.rating(5, { max: { of: 10, by: 2 } })", 'Field.rating(5, { max: { of: 10 } })',
      { type: 'rating', max: { of: 10, by: 2 } }, { type: 'rating', max: { of: 10 } }, 'max.by'],
    ['an element taken out of its value', "Field.rating(5, { max: [10] })", 'Field.rating(5, { max: [] })',
      { type: 'rating', max: [10] }, { type: 'rating', max: [] }, 'max[0]'],
  ])('writes an edit the config still wins over the helper with: %s', async (_name, call, edited, before, after, key) => {
    const p = await change(call, before, after, key);
    expect(p.manual).toEqual([]);
    expect(p.rewrites[0]!.after).toBe(withField(edited));
  });

  it('`FIELD_CONFIG_ARGUMENT` is every installed helper that spreads its config last, at its index', () => {
    const own = (built: Record<string, unknown>) => Object.keys(built);
    const found = Object.entries(Field as unknown as Record<string, (...args: unknown[]) => Record<string, unknown>>)
      .flatMap(([name, build]) => [0, 1].flatMap((index) => {
        const call = (config: Record<string, unknown>) => build(...(index === 0 ? [config] : ['probe', config]));
        try {
          // Every key the helper writes itself, plus one of the caller's own.
          const config = Object.fromEntries([...own(call({})), 'probe_key'].map((k) => [k, `given_${k}`]));
          const built = call(config);
          return own(config).every((k) => built[k] === config[k]) && own(built).length === own(config).length
            ? [[name, index] as const] : [];
        } catch {
          return [];
        }
      }));
    expect(Object.fromEntries(FIELD_CONFIG_ARGUMENT)).toEqual(Object.fromEntries(found));
    for (const rewriting of ['user', 'autonumber', 'select']) expect(FIELD_CONFIG_ARGUMENT.has(rewriting)).toBe(false);
  });

  it('`FIELD_HELPER_KEYS` is what each installed helper writes beside its config', () => {
    const helpers = Field as unknown as Record<string, (...args: unknown[]) => Record<string, unknown>>;
    const written = [...FIELD_CONFIG_ARGUMENT].map(([name, index]) =>
      [name, Object.keys(helpers[name]!(...(index === 0 ? [{}] : ['probe', {}])))]);
    expect(Object.fromEntries(FIELD_HELPER_KEYS)).toEqual(Object.fromEntries(written));
  });
});

describe('a key is not removed from a literal whose spread would bring it back', () => {
  const TITLED = { type: 'lookup', reference: 'company', label: 'Parent', title: 'Units' };
  const plan = (field: string, extra: Record<string, unknown>, removed = 'title', renamedTo?: string) => {
    const source = `import { ObjectSchema, Field } from '@objectstack/spec/data';
import * as shared from '../shared';
import { titled, titledAbove, plain, make, LOCKED } from '../shared';

export const Company = ObjectSchema.create({
  name: 'company',
  label: 'Company',
  fields: {
    parent: ${field},
    other: { type: 'text', title: 'Units' },
  },
});
`;
    const parent: Record<string, unknown> = { ...TITLED, ...extra };
    const after = { ...parent };
    delete after[removed];
    if (renamedTo !== undefined) after[renamedTo] = parent[removed];
    const stackOf = (one: unknown, two: unknown) => ({ objects: [{ name: 'company', label: 'Company', fields: { parent: one, other: two } }] });
    const loaded = stackOf(parent, { type: 'text', title: 'Units' });
    return {
      source,
      planned: planAuthoredSourceWrite({
        configPath: writeProject({
          'objectstack.config.ts': "import { Company } from './src/objects/company.object';\n\nexport default { objects: [Company] };\n",
          'src/objects/company.object.ts': source,
          'src/shared.ts': `import { Field, ObjectSchema } from '@objectstack/spec/data';

export const titled = { title: 'Shared' };
export const titledAbove = { ...titled, sortable: true };
export const plain = { sortable: true };
export const made = ObjectSchema.create({ sortable: true } as any);
export const make = () => ({ sortable: true });
export const LOCKED = false as boolean;
export const field = Field.text({ title: 'Shared' });
export const untitledField = Field.text({ sortable: true });
`,
        }),
        config: loaded,
        namedExports: [],
        normalized: loaded,
        migrated: stackOf(after, { type: 'text' }),
        applied: [entry(`objects[0].fields.parent.${removed}`), entry('objects[0].fields.other.title')],
      }),
    };
  };

  /** A field spreading `spread` before its own keys, as a plain literal and as a `Field.*` config. */
  const FORMS = [
    ['a plain literal', (spread: string) => `{ ${spread}, type: 'lookup', reference: 'company', label: 'Parent', title: 'Units' }`],
    ['a `Field.*` config', (spread: string) => `Field.lookup('company', { ${spread}, label: 'Parent', title: 'Units' })`],
  ] as const;
  /** Each case in both forms: its name, the spread, and what the spread adds to the loaded field beside its own keys. */
  const inBothForms = (cases: ReadonlyArray<readonly [string, string, Record<string, unknown>]>) =>
    FORMS.flatMap(([form, of]) => cases.map(([name, spread, extra]) => [form, name, of, spread, extra] as const));

  it.each(inBothForms([
    ['a binding that repeats it', '...titled', {}],
    ['a binding whose own spread repeats it', '...titledAbove', { sortable: true }],
    ['a member of a module', '...shared.titled', {}],
    ['a literal behind a condition', '...(LOCKED ? { title: \'Locked\' } : {})', {}],
    ['a literal behind `&&`', '...(LOCKED && { title: \'Locked\' })', {}],
    ['the field a `Field.*` helper builds', '...shared.field', {}],
  ]))('in %s, refuses it beside %s', async (_form, _name, of, spread, extra) => {
    const { source, planned } = plan(of(spread), extra);
    const p = await planned;
    expect(p.manual.map((m) => [m.application.path, m.refusal.kind])).toEqual([['objects[0].fields.parent.title', 'spread']]);
    expect(p.manual[0]!.refusal.reason).toContain(`\`${spread}\` at src/objects/company.object.ts:9 carries \`title\``);
    // The conversion's other site is written, and nothing else.
    expect(p.written.map((w) => w.application.path)).toEqual(['objects[0].fields.other.title']);
    expect(p.rewrites.map((w) => w.after)).toEqual([edit(source, "{ type: 'text', title: 'Units' }", "{ type: 'text' }")]);
  });

  it.each(inBothForms([
    ['a call', '...make()', { sortable: true }],
    ['a value parsed by a helper of the package', '...shared.made', { sortable: true }],
    ['a computed key', "...{ [`${'sort'}able`]: true }", { sortable: true }],
  ]))('in %s, refuses it beside a spread whose keys cannot be read: %s', async (_form, _name, of, spread, extra) => {
    const { source, planned } = plan(of(spread), extra);
    const p = await planned;
    expect(p.manual.map((m) => [m.application.path, m.refusal.kind])).toEqual([['objects[0].fields.parent.title', 'spread']]);
    expect(p.manual[0]!.refusal.reason).toContain(`\`${spread}\` at src/objects/company.object.ts:9 cannot be read (`);
    expect(p.rewrites.map((w) => w.after)).toEqual([edit(source, "{ type: 'text', title: 'Units' }", "{ type: 'text' }")]);
  });

  it.each(inBothForms([
    ['a binding', '...plain', { sortable: true }],
    ['a literal behind a condition', '...(LOCKED ? { sortable: false } : undefined)', {}],
  ]))('in %s, removes it beside a spread that does not carry it: %s', async (_form, _name, of, spread, extra) => {
    const { source, planned } = plan(of(spread), extra);
    const p = await planned;
    expect(p.manual).toEqual([]);
    expect(p.rewrites[0]!.after).toBe(
      edit(edit(source, ", label: 'Parent', title: 'Units'", ", label: 'Parent'"), "{ type: 'text', title: 'Units' }", "{ type: 'text' }"));
  });

  it('refuses the old key of a rename the same way, and a key the spread helper writes itself', async () => {
    const renamed = await plan(FORMS[0][1]('...titled'), {}, 'title', 'heading').planned;
    expect(renamed.manual.map((m) => m.refusal.kind)).toEqual(['spread']);
    const typed = await plan(FORMS[0][1]('...shared.untitledField'), { sortable: true }, 'type').planned;
    expect(typed.manual.map((m) => m.refusal.kind)).toEqual(['spread']);
    expect(typed.manual[0]!.refusal.reason).toContain('carries `type`');
  });
});

describe('keys added to a literal whose last member has no trailing comma', () => {
  const source = (body: string) => `export default {
  objects: [
    {
      name: 'a',
      ${body}
    },
  ],
};
`;
  const loaded = { objects: [{ name: 'a', label: 'A' }] };
  it.each([
    ['no comma', "label: 'A'", "label: 'A',\n      lists: ['b'],\n      groups: ['c']"],
    ['no comma, and a comment', "label: 'A' // kept", "label: 'A', // kept\n      lists: ['b'],\n      groups: ['c']"],
    ['a comma', "label: 'A',", "label: 'A',\n      lists: ['b'],\n      groups: ['c'],"],
  ])('two conversions each add one: %s', async (_name, before, after) => {
    const p = await planAuthoredSourceWrite({
      configPath: writeProject({ 'objectstack.config.ts': source(before) }),
      config: loaded,
      namedExports: [],
      normalized: loaded,
      migrated: { objects: [{ ...loaded.objects[0], lists: ['b'], groups: ['c'] }] },
      applied: [entry('objects[0].lists'), entry('objects[0].groups', 'a', 'b', 'other')],
    });
    expect(p.manual).toEqual([]);
    expect(p.rewrites[0]!.after).toBe(source(after));
  });
});

describe('content reported where it moved TO is one unit with its removal where it came FROM', () => {
  const normalized = { objects: [{ name: 'a' }, { name: 'b', fields: { a: { title: 'Bs', kind: 'x' } } }] };
  const migrated = { objects: [{ name: 'a', lists: ['b'] }, { name: 'b', fields: { a: { kind: 'x' } } }] };

  it('reads the source from `PATH: VALUE`, and from nothing else', () => {
    const valueAt = (stack: unknown, path: readonly Segment[]) =>
      path.reduce<unknown>((node, seg) => (node as Record<Segment, unknown> | undefined)?.[seg], stack);
    const source = (from: string, path: string, before: unknown, after: unknown) => moveSource(
      { from, path }, before, (at) => !isDeepStrictEqual(valueAt(before, at), valueAt(after, at)));
    const at = (from: string) => source(from, 'objects[0].lists', normalized, migrated);
    expect(at('objects[1].fields.a.title: "Bs"')).toEqual(['objects', 1, 'fields', 'a', 'title']);
    expect(at('objects[1].fields.a.title')).toBeNull();
    expect(at('objects[1].fields.a.kind: "x"')).toBeNull(); // the chain left it as it was
    expect(at('objects[7].fields.a.title: "Bs"')).toBeNull();
    expect(at('"Bs"')).toBeNull();
    const inPackage = (stack: unknown) => ({ packages: [{ manifest: stack }] });
    expect(source(
      'objects[1].fields.a.title: "Bs"', 'packages[0].manifest.objects[0].lists', inPackage(normalized), inPackage(migrated),
    )).toEqual(['packages', 0, 'manifest', 'objects', 1, 'fields', 'a', 'title']);
  });

  const source = (b: string) => `export default {
  objects: [
    { name: 'a' },
    { name: 'b', fields: { a: { ${b} } } },
  ],
};
`;
  const plan = (text: string) => planAuthoredSourceWrite({
    configPath: writeProject({ 'objectstack.config.ts': text }),
    config: normalized,
    namedExports: [],
    normalized,
    migrated,
    applied: [entry('objects[0].lists', 'objects[1].fields.a.title: "Bs"', 'an entry of the lists of \'a\'')],
  });

  it('writes both ends, and reports the source with the destination beside it', async () => {
    const p = await plan(source("title: 'Bs', kind: 'x'"));
    expect(p.unexplained).toEqual([]);
    expect(p.rewrites[0]!.after).toBe(edit(source("kind: 'x'"), "{ name: 'a' }", "{ name: 'a', lists: ['b'] }"));
    expect(p.written).toMatchObject([{ line: 4, movedFrom: 'objects[1].fields.a.title', movedTo: { line: 3 } }]);
  });

  it('writes neither when the source cannot be written', async () => {
    const p = await plan(source("...{ title: 'Bs' }, kind: 'x'"));
    expect(p.manual.map((m) => m.refusal.kind)).toEqual(['spread']);
    expect(p.rewrites).toEqual([]);
  });
});

describe('elements added after the ones an array had', () => {
  it('are an `append`, with a change inside a standing element beside it', () => {
    const before = [{ key: 'a', label: 'A' }, { key: 'b' }];
    expect(diffStacks({ groups: before }, { groups: [{ key: 'a', label: 'Z' }, { key: 'b' }, { key: 'c' }] })).toEqual([
      { op: 'set', path: ['groups', 0, 'label'], before: 'A', after: 'Z' },
      { op: 'append', path: ['groups'], elements: [{ key: 'c' }] },
    ]);
    // Not after them: the array is rewritten whole, as it was.
    const front = [{ key: 'c' }, ...before];
    expect(diffStacks({ groups: before }, { groups: front })).toEqual([{ op: 'set', path: ['groups'], before, after: front }]);
  });

  /** The loaded groups carry a key the parse added, which the literal does not write. */
  const loaded = { groups: [{ key: 'a', open: true }, { key: 'b', open: true }] };
  const plan = (text: string) => planAuthoredSourceWrite({
    configPath: writeProject({ 'objectstack.config.ts': text }),
    config: loaded,
    namedExports: [],
    normalized: loaded,
    migrated: { groups: [...loaded.groups, { key: 'c' }] },
    applied: [entry('groups[2]')],
  });

  it('are written after them; the elements and comments that stand keep their bytes', async () => {
    const source = (added: string) => `export default {
  groups: [
    // The first one.
    { key: 'a' }, // kept
    { key: 'b' },
${added}  ],
};
`;
    const p = await plan(source(''));
    expect(p.manual).toEqual([]);
    expect(p.rewrites[0]!.after).toBe(source("    { key: 'c' },\n"));
    const inline = await plan("export default { groups: [{ key: 'a' }, { key: 'b' }] };\n");
    expect(inline.rewrites[0]!.after).toBe("export default { groups: [{ key: 'a' }, { key: 'b' }, { key: 'c' }] };\n");
  });

  it('fill an array written empty', async () => {
    const p = await planAuthoredSourceWrite({
      configPath: writeProject({ 'objectstack.config.ts': 'export default { groups: [] };\n' }),
      config: { groups: [] }, namedExports: [], normalized: { groups: [] }, migrated: { groups: ['a', 'b'] }, applied: [entry('groups')],
    });
    expect(p.rewrites[0]!.after).toBe("export default { groups: ['a', 'b'] };\n");
  });

  it('are refused where the literal is not the array that was loaded', async () => {
    const p = await plan("export default { groups: [{ key: 'a' }] };\n");
    expect(p.manual.map((m) => m.refusal.kind)).toEqual(['mismatch']);
    expect(p.rewrites).toEqual([]);
  });
});
