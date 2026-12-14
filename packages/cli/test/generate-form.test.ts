// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN (#40329, PR 1 of 2) — `objectstack generate form NAME --object OBJECT`
 * writes a `form` item (ADR-0159) bound to one declared object, with sharing
 * OFF, and registers it the way every other generator registers its kind.
 *
 * ## The defect
 *
 * On a fresh `npm create objectstack` project, adding a contact form took a
 * hand-written `defineForm` file plus a hand-written `forms` entry in
 * `objectstack.config.ts`: `objectstack generate` had no `form` kind.
 *
 * ## What is pinned here
 *
 *   1. The roster: `form` lands in `src/forms`, is collected under the stack's
 *      `forms` key, and takes its object by `--object` or from the stack — the
 *      `flag` binding, never from its own name (#21325).
 *   2. Its name is `OBJECT.KEY`: the schema refuses any other prefix (ADR-0159
 *      D3), so the KEY is what the author typed and the object is the binding.
 *   3. What it writes: the bound object, one section listing every field the
 *      object declares in declaration order, and sharing written out as off.
 *   4. The stack accepts it: `defineStack` with the bound object and the form
 *      under `forms` parses, and the form is registered under its own name.
 *   5. Resolution: several objects and no `--object` is refused; `--object`
 *      names which one.
 *
 * What the scaffold adds in `os validate` / `os build` / `os lint` findings,
 * whether its emission type-checks, and whether the blank starter wires its
 * barrel are pinned by the roster-derived suites (`generate-scaffold-*`,
 * `create-objectstack-wiring-parity`), which measure `form` the day it is on
 * the roster. The flag half of #40329 — a notify flow behind a flag — is
 * PR 2's, and not pinned here.
 */

import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleRequire } from 'bundle-require';
import { defineStack, ObjectStackDefinitionSchema } from '@objectstack/spec';
import {
  GENERATOR_SCAFFOLD_TARGETS,
  resolveScaffoldBindings,
  stackBindingCandidates,
  type ScaffoldBindings,
} from '../src/commands/generate.js';
import { BUNDLE_REQUIRE_EXTERNALS } from '../src/utils/config.js';
import type { ProjectNamespace } from '../src/utils/project-namespace.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP_ROOT = fs.mkdtempSync(path.join(HERE, '..', 'node_modules', '.generate-form-'));

afterAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

const NS = 'crm';
const LEAD = 'crm_lead';
const LEAD_OBJECT = {
  name: LEAD,
  label: 'Lead',
  pluralLabel: 'Leads',
  fields: {
    name: { type: 'text', label: 'Name' },
    email: { type: 'email', label: 'Email' },
    message: { type: 'textarea', label: 'Message' },
  },
};

const form = GENERATOR_SCAFFOLD_TARGETS.find((t) => t.type === 'form')!;

/** The lead object, resolved the command's way off a stack declaring it. */
function leadBinding(): ScaffoldBindings {
  const object = stackBindingCandidates({ objects: [LEAD_OBJECT] }).objects.find((o) => o.name === LEAD);
  expect(object, 'the lead object must resolve as a binding').toBeDefined();
  return { object };
}

let seq = 0;

/** Load the scaffold the way `os validate` loads authored TypeScript. */
async function materialize(source: string): Promise<Record<string, unknown>> {
  const file = path.join(TMP_ROOT, `form-${seq++}.ts`);
  fs.writeFileSync(file, source, 'utf8');
  const { mod } = await bundleRequire({ filepath: file, external: BUNDLE_REQUIRE_EXTERNALS });
  // A scaffold exports exactly one binding, by name (`scaffoldBinding`): that one.
  const exported = Object.keys(mod as object);
  if (exported.length !== 1) throw new Error(`a scaffold exports one binding; this one exports: ${exported.join(', ') || 'none'}`);
  return (mod as Record<string, unknown>)[exported[0]] as Record<string, unknown>;
}

describe('[#40329] the roster: `form` registers the way every generator does', () => {
  it('is on the roster, lands in src/forms and is collected under `forms`', () => {
    expect(form, 'no `form` generator on the roster').toBeDefined();
    expect(form.defaultDir).toBe('src/forms');
    expect(form.stackKey).toBe('forms');
  });

  it('takes its object by --object or from the stack, and needs no capability token', () => {
    expect(form.binds).toEqual({ object: 'flag' });
    expect(form.namesObject).toBe(true);
    expect(form.requires).toEqual([]);
  });
});

describe('[#40329] the name is OBJECT.KEY, the object being the binding', () => {
  it('KEY is the snake-cased name the author typed; the namespace adds nothing to it', () => {
    const bindings = leadBinding();
    expect(form.itemName('contact-us', NS, bindings)).toBe(`${LEAD}.contact_us`);
    expect(form.itemName('contact-us', undefined, bindings)).toBe(`${LEAD}.contact_us`);
  });

  it('rendering without a binding throws instead of inventing an object', () => {
    expect(() => form.generate('contact_us', NS)).toThrow(/binds a/);
  });
});

describe('[#40329] what `os g form contact_us --object crm_lead` writes', () => {
  it('binds the object, lists every declared field in order, and writes sharing as off', async () => {
    const artifact = await materialize(form.generate('contact_us', NS, leadBinding()));
    expect(artifact.name).toBe(`${LEAD}.contact_us`);
    expect(artifact.object).toBe(LEAD);
    const sections = artifact.sections as { fields: { field: string }[] }[];
    expect(sections).toHaveLength(1);
    expect(sections[0].fields.map((f) => f.field)).toEqual(Object.keys(LEAD_OBJECT.fields));
    // Both switches the anonymous form door gates on, written out and off: a
    // public form is an author's decision, never the scaffold's default.
    const sharing = artifact.sharing as Record<string, unknown>;
    expect(sharing.enabled).toBe(false);
    expect(sharing.allowAnonymous).toBe(false);
    expect(sharing.publicLink).toBe('/forms/contact-us');
  });

  it('the stack accepts it under `forms`, registered under its own name', async () => {
    const artifact = await materialize(form.generate('contact_us', NS, leadBinding()));
    const stack = {
      manifest: { id: 'com.example.crm', namespace: NS, version: '0.1.0', type: 'app', name: 'CRM' },
      objects: [LEAD_OBJECT],
      forms: [artifact],
    };
    const parsed = ObjectStackDefinitionSchema.safeParse(stack);
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
    const defined = defineStack(stack as unknown as Parameters<typeof defineStack>[0]) as { forms?: { name: string }[] };
    expect(defined.forms?.map((f) => f.name)).toEqual([`${LEAD}.contact_us`]);
  });
});

describe('[#40329] which object a form binds', () => {
  const project = (objects: string[]): ProjectNamespace => ({
    kind: 'loaded',
    configPath: '/project/objectstack.config.ts',
    namespace: NS,
    config: { objects: objects.map((name) => ({ ...LEAD_OBJECT, name })) },
  });
  const resolve = (objects: string[], flags: { object?: string } = {}) =>
    resolveScaffoldBindings({ type: 'form', name: 'contact_us', binds: form.binds, project: project(objects), namespace: NS, objectName: undefined, flags });

  it('several objects and no --object: refused, never the one named like the form', () => {
    const v = resolve([LEAD, `${NS}_contact_us`]);
    expect(v.ok).toBe(false);
  });

  it('--object names the object the form binds', () => {
    const v = resolve([LEAD, `${NS}_contact_us`], { object: 'lead' });
    expect(v.ok && v.bindings.object?.name).toBe(LEAD);
  });
});
