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
 * the roster.
 *
 * ## `--notify` (PR 2 of 2, ruling D)
 *
 *   6. The flag belongs to `form` alone: any other type refuses it.
 *   7. What it writes: a `record-after-create` flow on the form's object whose
 *      one `notify` step addresses the record's owner, else `role:owner` — no
 *      assignment rule, no user id — registered under `flows`, and adding no
 *      finding to `os validate` / `os build` / `os lint`.
 *   8. On a booted stack, with no mail transport: one anonymous submission of
 *      the form reaches the inbox of the organization's owner; once the
 *      organization's own assignment rule (what Setup > Assignment Rules
 *      writes) picks an owner, that owner is told instead, and only them; a
 *      signed-in member's own record tells nobody.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleRequire } from 'bundle-require';
import {
  defineStack,
  lintUnknownAuthoringKeys,
  lintUnknownStackKeys,
  normalizeStackInput,
  ObjectStackDefinitionSchema,
} from '@objectstack/spec';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import { definePermissionSet } from '@objectstack/spec/security';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { runAuthoringRules } from '@objectstack/lint';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { MessagingServicePlugin, INBOX_OBJECT } from '@objectstack/service-messaging';
import {
  GENERATOR_SCAFFOLD_TARGETS,
  resolveScaffoldBindings,
  stackBindingCandidates,
  unusedBindingFlagRefusal,
  type ScaffoldBindings,
} from '../src/commands/generate.js';
import { lintConfig } from '../src/commands/lint.js';
import { BUNDLE_REQUIRE_EXTERNALS } from '../src/utils/config.js';
import {
  FORM_NOTIFY_RECIPIENT_CEL,
  notifyFlagRefusal,
  planFormNotifyFlow,
} from '../src/utils/scaffold-form-notify.js';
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

// ─── --notify (PR 2 of 2, ruling D) ─────────────────────────────────────────

const flowGen = GENERATOR_SCAFFOLD_TARGETS.find((t) => t.type === 'flow')!;

/** What `os g form contact_us --object crm_lead --notify` plans, as the command plans it. */
function notifyPlan() {
  const bindings = leadBinding();
  return planFormNotifyFlow({
    cwd: TMP_ROOT,
    dir: flowGen.defaultDir,
    fileName: 'contact_us_notify.flow.ts',
    flowName: `${NS}_contact_us_notify`,
    binding: 'ContactUsNotifyFlow',
    formName: form.itemName('contact_us', NS, bindings),
    object: bindings.object!,
    requires: ['automation', 'triggers'],
  });
}

const MANIFEST = {
  id: 'com.example.crm',
  namespace: NS,
  version: '0.1.0',
  type: 'app',
  name: 'CRM',
  engines: { protocol: `^${PROTOCOL_MAJOR}` },
};

/** Everything `os validate`, `os build` and `os lint` report for `stack`, one line each. */
function findings(stack: Record<string, unknown>): string[] {
  const out: string[] = [];
  try {
    defineStack(stack as Parameters<typeof defineStack>[0]);
  } catch (error) {
    return [`load: ${(error as Error).message}`];
  }
  const normalized = normalizeStackInput(stack) as Record<string, unknown>;
  for (const k of [
    ...lintUnknownStackKeys(normalized, ObjectStackDefinitionSchema),
    ...lintUnknownAuthoringKeys(normalized, ObjectStackDefinitionSchema),
  ]) out.push(`validate: unknown-key ${JSON.stringify(k)}`);
  const parsed = ObjectStackDefinitionSchema.safeParse(normalized);
  if (!parsed.success) return [...out, ...parsed.error.issues.map((i) => `validate: ${i.path.join('.')}: ${i.message}`)];
  const run = { normalized, parsed: parsed.data as Record<string, unknown> };
  for (const command of ['validate', 'build'] as const) {
    for (const f of runAuthoringRules(command, run)) out.push(`${command}: ${f.severity} ${f.rule} at ${f.path}: ${f.message}`);
  }
  for (const issue of lintConfig(normalized)) out.push(`lint: ${issue.severity} ${issue.rule} at ${issue.path}: ${issue.message}`);
  return out;
}

describe('[#40329] --notify belongs to `form` alone', () => {
  it('any other type refuses it, by name; `form` takes it', () => {
    expect(notifyFlagRefusal('form', true)).toBeUndefined();
    expect(notifyFlagRefusal('flow', undefined)).toBeUndefined();
    for (const type of ['flow', 'view', 'object']) {
      expect(notifyFlagRefusal(type, true)?.headline, type).toMatch(/takes no --notify/);
    }
    // It is not a binding flag: the --object / --flow refusal does not answer for it.
    expect(unusedBindingFlagRefusal('form', { object: 'lead' })).toBeUndefined();
  });
});

describe('[#40329] what --notify writes beside the form', () => {
  it('a record-after-create flow on the form\'s object, telling the owner else role:owner, named by no user id', async () => {
    const plan = notifyPlan();
    expect(plan.label).toBe(path.join('src/flows', 'contact_us_notify.flow.ts'));
    expect(plan.exportLine).toBe("export { ContactUsNotifyFlow } from './contact_us_notify.flow.js';");
    const flow = await materialize(plan.content);
    expect(flow.name).toBe(`${NS}_contact_us_notify`);
    const nodes = flow.nodes as { id: string; type: string; config?: Record<string, unknown> }[];
    expect(nodes.map((n) => n.type)).toEqual(['start', 'notify', 'end']);
    expect(nodes[0].config).toMatchObject({ objectName: LEAD, triggerType: 'record-after-create' });
    expect(nodes[1].config?.recipients).toEqual([{ dialect: 'cel', source: FORM_NOTIFY_RECIPIENT_CEL }]);
    expect(nodes[1].config?.channels).toEqual(['inbox']);
    // Ruling D: no assignment rule, no user id — the scaffold names a role, never a person.
    expect(plan.content).not.toMatch(/assignmentRule|defineAssignmentRule|user:/);
  });

  it('adds no finding to `os validate`, `os build` or `os lint` beside the form it tells about', async () => {
    const formArtifact = await materialize(form.generate('contact_us', NS, leadBinding()));
    const flow = await materialize(notifyPlan().content);
    const base = { manifest: MANIFEST, requires: ['automation', 'triggers'], objects: [LEAD_OBJECT], forms: [formArtifact] };
    const without = findings({ ...base });
    const withFlow = findings({ ...base, flows: [flow] });
    expect(withFlow.filter((l) => !without.includes(l)), 'the findings the notify flow adds').toEqual([]);
    const defined = defineStack({ ...base, flows: [flow] } as unknown as Parameters<typeof defineStack>[0]) as { flows?: { name: string }[] };
    expect(defined.flows?.map((f) => f.name)).toEqual([`${NS}_contact_us_notify`]);
  });

  it('a stack that does not require the trigger pair refuses it at load, as it refuses `os g flow`', async () => {
    const flow = await materialize(notifyPlan().content);
    expect(() => defineStack({ manifest: MANIFEST, objects: [LEAD_OBJECT], flows: [flow] } as unknown as Parameters<typeof defineStack>[0]))
      .toThrow(/triggers|automation/);
  });
});

describe('[#40329] on a booted stack: an anonymous submission reaches the owner\'s inbox', () => {
  const SYS = { context: { isSystem: true } } as const;
  const SLUG = 'contact-us';
  const TOPIC = `${LEAD}.created`;
  let stack: VerifyStack;
  let ql: IObjectQLEngine;
  let adminId: string;
  let adminToken: string;
  let memberId: string;
  let memberToken: string;
  let organizationId: string;

  beforeAll(async () => {
    const formArtifact = await materialize(form.generate('contact_us', NS, leadBinding()));
    // The author's two switches, as the scaffold's own comment names them.
    formArtifact.sharing = { ...(formArtifact.sharing as object), enabled: true, allowAnonymous: true };
    const flow = await materialize(notifyPlan().content);
    const members = definePermissionSet({
      name: `${NS}_member`,
      label: 'Member',
      isDefault: true,
      objects: { [LEAD]: { allowRead: true, allowCreate: true, allowEdit: true } },
    });
    stack = await bootStack(
      defineStack({
        manifest: MANIFEST,
        requires: ['automation', 'triggers'],
        objects: [{ ...LEAD_OBJECT, sharingModel: 'private' }],
        forms: [formArtifact],
        flows: [flow],
        permissions: [members],
      } as unknown as Parameters<typeof defineStack>[0]),
      {
        automation: true,
        // Reliable delivery off: the inbox row is written inside the notify
        // step, so once the submission answers the count is final.
        extraPlugins: [new RecordChangeTriggerPlugin(), new MessagingServicePlugin({ reliableDelivery: false })],
      },
    );
    ql = stack.kernel.getService<IObjectQLEngine>('objectql');
    adminToken = await stack.signIn();
    const admin = await stack.contextFor(adminToken);
    adminId = String(admin.userId);
    organizationId = String(admin.tenantId ?? '');
    memberToken = await stack.signUp('form-notify-member@example.test');
    memberId = String((await stack.contextFor(memberToken)).userId);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  async function submit(name: string): Promise<string> {
    const res = await stack.api(`/forms/${SLUG}/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, email: 'visitor@example.test', message: 'hello' }),
    });
    const text = await res.text();
    expect(res.status, text).toBe(201);
    return String((JSON.parse(text) as { id?: unknown }).id);
  }

  async function ownerOf(id: string): Promise<string> {
    const rows = (await ql.find(LEAD, { where: { id }, limit: 2, ...SYS })) as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    return String(rows[0].owner_id ?? '');
  }

  /** The inbox rows the flow wrote about one record, by recipient. */
  async function toldAbout(id: string): Promise<string[]> {
    const rows = (await ql.find(INBOX_OBJECT, { where: { topic: TOPIC }, limit: 500, ...SYS })) as Record<string, unknown>[];
    return rows.filter((r) => r.action_url === `/${LEAD}/${id}`).map((r) => String(r.user_id));
  }

  it('the premise: the signed-in administrator is an owner of the organization, the signed-up member is not', async () => {
    expect(organizationId).not.toBe('');
    const roles = async (userId: string) =>
      ((await ql.find('sys_member', { where: { organization_id: organizationId, user_id: userId }, limit: 5, ...SYS })) as Record<string, unknown>[])
        .map((m) => m.role);
    expect(await roles(adminId)).toEqual(['owner']);
    expect(await roles(memberId)).not.toContain('owner');
  });

  it('no rule yet: the submission has no owner, and exactly the organization\'s owner is told, once', async () => {
    const id = await submit('Ada from the public form');
    expect(await ownerOf(id), 'a public submission arrives with no owner').toBe('');
    expect(await toldAbout(id)).toEqual([adminId]);
  });

  it('once Setup > Assignment Rules picks an owner, that owner is told instead, and only them', async () => {
    const res = await stack.apiAs(adminToken, 'POST', '/data/sys_assignment_rule', {
      organization_id: organizationId,
      name: 'crm_lead_to_member',
      label: 'Leads to the member',
      object_name: LEAD,
      recipient_type: 'user',
      recipient_id: memberId,
      active: true,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const id = await submit('Grace from the public form');
    expect(await ownerOf(id), 'the rule picked the member').toBe(memberId);
    expect(await toldAbout(id)).toEqual([memberId]);
  });

  it('a signed-in member\'s own record tells nobody', async () => {
    const res = await stack.apiAs(memberToken, 'POST', `/data/${LEAD}`, { name: 'Filed by the member' });
    const text = await res.clone().text();
    expect(res.status, text).toBe(201);
    const body = (await res.json()) as { id?: unknown; data?: { id?: unknown } };
    const id = String(body.id ?? body.data?.id ?? '');
    expect(await ownerOf(id)).toBe(memberId);
    expect(await toldAbout(id)).toEqual([]);
  });
});
