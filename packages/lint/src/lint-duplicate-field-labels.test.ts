// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { BUILTIN_SYSTEM_FIELD_LABEL_LOCALES } from '@objectstack/spec/system';

import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { FIELD_LABEL_DUPLICATE, lintDuplicateFieldLabels } from './lint-duplicate-field-labels.js';
import { objectsAsServed, objectsWithPatchedLabels } from './object-graph.js';

/** The staging object: an AI-added `user` field labelled like the platform's `owner_id` in zh-CN. */
function ticketObject(assignee: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'e9gv_ticket',
    label: '工单',
    fields: {
      title: { type: 'text', label: '标题' },
      assignee: { type: 'user', label: '负责人', ...assignee },
    },
  };
}

describe('lintDuplicateFieldLabels', () => {
  it('reports the injected owner_id and an authored field the zh-CN reader sees under one label', () => {
    const findings = lintDuplicateFieldLabels({ objects: [ticketObject()] });
    expect(findings).toHaveLength(1);
    const [f] = findings;
    expect(f.rule).toBe(FIELD_LABEL_DUPLICATE);
    expect(f.severity).toBe('error');
    expect(f.where).toBe('object "e9gv_ticket"');
    expect(f.path).toBe('objects[0].fields');
    expect(f.message).toContain("'assignee' and 'owner_id'");
    expect(f.message).toContain('"负责人"');
    expect(f.message).toContain('locale zh-CN');
    expect(f.hint).toContain("'owner_id'");
  });

  it('does not compare a hidden field', () => {
    expect(lintDuplicateFieldLabels({ objects: [ticketObject({ hidden: true })] })).toEqual([]);
  });

  it('passes fields whose labels differ in every locale', () => {
    expect(lintDuplicateFieldLabels({ objects: [ticketObject({ label: '处理人' })] })).toEqual([]);
  });

  it('does not compare owner_id where the platform injects none', () => {
    const obj = { ...ticketObject(), ownership: 'none' };
    expect(lintDuplicateFieldLabels({ objects: [obj] })).toEqual([]);
  });

  it('reports a clash only a translation bundle creates, naming that locale alone', () => {
    const stack = {
      objects: [
        { name: 'deal', fields: { amount: { type: 'currency', label: 'Amount' }, total: { type: 'currency', label: 'Total' } } },
      ],
      translations: [
        { 'ja-JP': { objects: { deal: { fields: { amount: { label: '金額' }, total: { label: '金額' } } } } } },
      ],
    };
    const findings = lintDuplicateFieldLabels(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("'amount' and 'total'");
    expect(findings[0].message).toContain('"金額" when read in locale ja-JP,');
  });

  it('reports an authored clash once, naming no locale', () => {
    const stack = {
      objects: [
        { name: 'deal', fields: { stage: { type: 'text', label: 'Status' }, status: { type: 'select', label: ' Status ' } } },
      ],
    };
    const findings = lintDuplicateFieldLabels(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain("'stage' and 'status' under one label \"Status\", so");
  });

  it('reads an authored owner_id with its own label in place of the injected column', () => {
    const obj = {
      name: 'e9gv_ticket',
      fields: { owner_id: { type: 'lookup', reference: 'sys_user', label: '所有者' }, assignee: { type: 'user', label: '负责人' } },
    };
    expect(lintDuplicateFieldLabels({ objects: [obj] })).toEqual([]);
  });

  it('is a gating entry the three commands and the object and object_extension publish doors run', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'lintDuplicateFieldLabels');
    expect(entry?.tier).toBe('gating');
    // [#33644] `object_extension` joins; its door pins live in
    // `runtime-gate.object-writes.test.ts`.
    expect(entry?.runtimeTypes).toEqual(['object', 'object_extension']);
    const stack = { objects: [ticketObject()] };
    for (const command of ['validate', 'build', 'lint'] as const) {
      const rules = runAuthoringRules(command, { normalized: stack, parsed: stack }).filter((f) => f.rule === FIELD_LABEL_DUPLICATE);
      expect(rules.map((f) => f.severity), command).toEqual(['error']);
    }
  });

  it('the explanation names exactly the locales the platform translates the injected columns into', () => {
    const text = explainRule(FIELD_LABEL_DUPLICATE)!.paragraphs.join(' ');
    const named = new Set([...text.matchAll(/`([a-z]{2}(?:-[A-Z][A-Za-z]{1,3})?)`/g)].map((m) => m[1]));
    expect([...named].sort()).toEqual([...BUILTIN_SYSTEM_FIELD_LABEL_LOCALES].sort());
  });
});

/**
 * #44107 — the labels compared are the ones the registry serves once every
 * extension's `fieldPatches` are applied. What the registry serves for the two
 * card cases is asserted beside the publish door's answer in
 * `packages/runtime/src/domains/meta-object-extension-item.test.ts`.
 */
describe('an extension\'s `fieldPatches` label', () => {
  type Rec = Record<string, unknown>;
  const LEAD = {
    name: 'crm_lead',
    fields: { status: { type: 'text', label: 'Status' }, stage: { type: 'text', label: 'Stage' } },
  };
  const messages = (stack: Rec) => lintDuplicateFieldLabels(stack).map((f) => f.message);
  const patch = (fieldPatches: Rec, over: Rec = {}) => ({ extend: 'crm_lead', fieldPatches, ...over });
  /** Each entry shipped by a package of its own, in this order. */
  const packaged = (...entries: Rec[]) => ({
    objects: [LEAD],
    packages: entries.map((entry) => ({ manifest: { objectExtensions: [entry] } })),
  });

  it('REPORTS a patch into a label the object already shows, and names the patch in the hint', () => {
    const findings = lintDuplicateFieldLabels({ objects: [LEAD], objectExtensions: [patch({ stage: { label: 'Status' } })] });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain('object "crm_lead" shows fields \'stage\' and \'status\' under one label "Status", so');
    expect(findings[0]!.path).toBe('objects[0].fields');
    expect(findings[0]!.hint).toContain("`fieldPatches` sets the label of 'stage'");
    // A patch of its own label is quiet, and so is one that carries no label.
    expect(messages({ objects: [LEAD], objectExtensions: [patch({ stage: { label: 'Phase' } })] })).toEqual([]);
    expect(messages({ objects: [LEAD], objectExtensions: [patch({ stage: { description: 'Status' } })] })).toEqual([]);
  });

  it('is quiet when the entry adds a field under a taken label and patches its holder away, and when it swaps two labels', () => {
    const added = { status_two__c: { type: 'text', label: 'Status' } };
    expect(messages({ objects: [LEAD], objectExtensions: [patch({ status: { label: 'Vendor status' } }, { fields: added })] })).toEqual([]);
    expect(messages({ objects: [LEAD], objectExtensions: [patch({ status: { label: 'Stage' }, stage: { label: 'Status' } })] })).toEqual([]);
    // The control: without the patch the added field clashes.
    expect(messages({ objects: [LEAD], objectExtensions: [{ extend: 'crm_lead', fields: added }] })).toHaveLength(1);
  });

  it('refuses at `os validate`, `os lint` and `os build` alike', () => {
    const stack = { objects: [LEAD], objectExtensions: [patch({ stage: { label: 'Status' } })] };
    for (const command of ['validate', 'lint', 'build'] as const) {
      const hits = runAuthoringRules(command, { normalized: stack, parsed: stack } as never).filter((f) => f.rule === FIELD_LABEL_DUPLICATE);
      expect(hits.map((f) => f.severity), command).toEqual(['error']);
    }
  });

  it('two packages patching one label: the higher priority decides in either order, and a tie is not judged', () => {
    const into = (priority: number) => patch({ stage: { label: 'Status' } }, { priority });
    const away = (priority: number) => patch({ stage: { label: 'Phase' } }, { priority });
    expect(messages(packaged(into(300), away(200)))).toHaveLength(1);
    expect(messages(packaged(away(200), into(300)))).toHaveLength(1);
    expect(messages(packaged(into(200), away(300)))).toEqual([]);
    expect(messages(packaged(into(200), away(200)))).toEqual([]);
    expect(messages(packaged(away(200), into(200)))).toEqual([]);
    // A tie below the deciding priority decides nothing.
    expect(messages(packaged(away(200), away(200), into(300)))).toHaveLength(1);
  });

  it('a redeclaration of the field takes part in the order: it replaces an earlier patch and is patched by a later one', () => {
    const redeclares = (label: string, priority: number) => ({ extend: 'crm_lead', priority, fields: { stage: { type: 'text', label } } });
    expect(messages(packaged(patch({ stage: { label: 'Status' } }, { priority: 200 }), redeclares('Phase', 300)))).toEqual([]);
    expect(messages(packaged(redeclares('Phase', 200), patch({ stage: { label: 'Status' } }, { priority: 300 })))).toHaveLength(1);
    expect(messages(packaged(patch({ stage: { label: 'Status' } }), redeclares('Phase', 200)))).toEqual([]);
  });

  it('a patch the registry does not apply relabels nothing: a field only an extension adds, or a field nobody declares', () => {
    const adds = { extend: 'crm_lead', priority: 100, fields: { tier: { type: 'text', label: 'Tier' } } };
    expect(messages(packaged(adds, patch({ tier: { label: 'Status' }, ghost: { label: 'Status' } })))).toEqual([]);
  });

  it('a hidden field is on no default surface, so a patch of its label clashes with nothing', () => {
    const hidden = { ...LEAD, fields: { ...LEAD.fields, stage: { type: 'text', label: 'Stage', hidden: true } } };
    expect(messages({ objects: [hidden], objectExtensions: [patch({ stage: { label: 'Status' } })] })).toEqual([]);
  });

  it('a patch relabels a column the platform adds, and the platform\'s translation of it no longer applies', () => {
    const assigned = { ...LEAD, fields: { ...LEAD.fields, assignee: { type: 'user', label: '负责人' } } };
    expect(messages({ objects: [assigned] })).toHaveLength(1);
    expect(messages({ objects: [assigned], objectExtensions: [patch({ owner_id: { label: 'Record owner' } })] })).toEqual([]);
    const [clash] = messages({ objects: [LEAD], objectExtensions: [patch({ owner_id: { label: 'Status' } })] });
    expect(clash).toContain("'owner_id' and 'status' under one label \"Status\", so");
    expect(clash).toContain("'owner_id' is a column the platform adds");
  });

  it('a patched label is read in the patching package\'s own translation, not in the owner\'s of the text it replaced', () => {
    const bundle = (stage: string) => ({ de: { objects: { crm_lead: { fields: { status: { label: 'Zustand' }, stage: { label: stage } } } } } });
    const stack = (own: Rec[], patching: Rec[]) => ({
      objects: [LEAD],
      translations: [...own, ...patching],
      packages: [
        { manifest: { objects: [LEAD], translations: own } },
        { manifest: { objectExtensions: [patch({ stage: { label: 'Phase' } })], translations: patching } },
      ],
    });
    // The patch's own translation clashes with the owner's `status`.
    const own = { de: { objects: { crm_lead: { fields: { status: { label: 'Zustand' }, stage: { label: 'Stufe' } } } } } };
    const clash = messages(stack([own], [{ de: { objects: { crm_lead: { fields: { stage: { label: 'Zustand' } } } } } }]));
    expect(clash).toHaveLength(1);
    expect(clash[0]).toContain('when read in locale de');
    // The owner's translation of the label the patch replaced is not served.
    expect(messages(stack([bundle('Zustand')], []))).toEqual([]);
    expect(messages({ objects: [LEAD], translations: [bundle('Zustand')] })).toHaveLength(1);
  });

  it('`objectsAsServed` answers as before: the declared labels, for every caller that asks for the field set', () => {
    const stack = { objects: [LEAD], objectExtensions: [patch({ stage: { label: 'Status' } }, { fields: { tier__c: { type: 'text', label: 'Tier' } } })] };
    const labels = (objects: Rec[]) => (objects[0]!.fields as Rec[]).map((f) => [f.name, f.label]);
    const served = objectsAsServed(stack);
    expect(Object.keys(served)).toEqual(['objects', 'tied']);
    expect(labels(served.objects)).toEqual([['status', 'Status'], ['stage', 'Stage'], ['tier__c', 'Tier']]);
    expect(served.tied.size).toBe(0);
    // The same fields, one label apart.
    expect(labels(objectsWithPatchedLabels(stack).objects)).toEqual([['status', 'Status'], ['stage', 'Status'], ['tier__c', 'Tier']]);
    // Nothing extends anything: the same array, untouched, in both.
    const bare = { objects: [LEAD] };
    expect(objectsAsServed(bare).objects).toEqual(objectsWithPatchedLabels(bare).objects);
  });
});
