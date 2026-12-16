// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { AGENT_DEFAULT_ROLE, AGENT_WRITE_BACK_FIELD_TYPES, AgentSchema } from './agent.zod';
import { agentForm } from './agent.metadata-form';
import { getMetadataCreateSeed } from '../kernel/metadata-create-seeds';

/**
 * cloud#5023 slice 1: an agent an administrator builds carries a description
 * and a write-back target, and need not write a role.
 */
const minimal = { name: 'ticket_triage', label: 'Ticket Triage', instructions: 'Classify the ticket.' };

describe('AgentSchema — role default, description, writeBack (cloud#5023 slice 1)', () => {
  it('parses an agent with no role, and reads it as the default role', () => {
    const parsed = AgentSchema.safeParse(minimal);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.role).toBe(AGENT_DEFAULT_ROLE);
  });

  it('keeps a role the author writes', () => {
    expect(AgentSchema.parse({ ...minimal, role: 'Support Triage Lead' }).role).toBe('Support Triage Lead');
  });

  it('carries a description and a write-back target', () => {
    const parsed = AgentSchema.parse({
      ...minimal,
      description: 'Sorts new tickets by urgency.',
      writeBack: { object: 'support_ticket', field: 'ai_summary' },
    });
    expect(parsed.description).toBe('Sorts new tickets by urgency.');
    expect(parsed.writeBack).toEqual({ object: 'support_ticket', field: 'ai_summary' });
  });

  it('refuses a write-back target missing its field, or with a key it does not declare', () => {
    expect(AgentSchema.safeParse({ ...minimal, writeBack: { object: 'support_ticket' } }).success).toBe(false);
    const extra = AgentSchema.safeParse({ ...minimal, writeBack: { object: 'support_ticket', field: 'ai_summary', mode: 'append' } });
    expect(extra.success).toBe(false);
    expect(extra.error?.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });

  it('names the three long-text field types a target may be', () => {
    expect([...AGENT_WRITE_BACK_FIELD_TYPES]).toEqual(['text', 'textarea', 'markdown']);
  });
});

describe('agent form and create seed (cloud#5023 slice 1)', () => {
  const entries = (agentForm.sections ?? []).flatMap((s) => s.fields ?? []);
  const controls = entries.map((f) => (typeof f === 'string' ? f : f.field));

  it('offers description and writeBack, and no longer offers surface, access or permissions', () => {
    expect(controls).toEqual(expect.arrayContaining(['description', 'writeBack']));
    for (const gone of ['surface', 'access', 'permissions']) expect(controls).not.toContain(gone);
  });

  // #41506: a bare `writeBack` composite left Studio's field picker with no
  // object to list the fields of. The rows declare the picker's `dependsOn`,
  // which is what binds its catalog to `writeBack.object`.
  it('declares the write-back rows: an object picker, and a field picker that depends on it', () => {
    const writeBack = entries.find((f) => typeof f !== 'string' && f.field === 'writeBack');
    expect(writeBack).toMatchObject({ type: 'composite' });
    const rows = (typeof writeBack !== 'string' && writeBack?.fields) || [];
    expect(rows).toEqual([
      expect.objectContaining({ field: 'object', widget: 'ref:object' }),
      expect.objectContaining({ field: 'field', widget: 'field-ref', dependsOn: 'object' }),
    ]);
    // The rows are exactly the keys the target declares, so what they write parses.
    const shape = (AgentSchema.shape.writeBack.unwrap() as unknown as { shape: Record<string, unknown> }).shape;
    expect(rows.map((r) => (typeof r === 'string' ? r : r.field)).sort()).toEqual(Object.keys(shape).sort());
    // No row before it draws a field catalog: the first one the form declares
    // is the one Studio binds the whole form's pickers to.
    const before = entries.slice(0, entries.indexOf(writeBack!));
    const catalog = new Set(['field-ref', 'field-multi', 'filter-builder', 'action-multi']);
    const drawsCatalog = (f: (typeof entries)[number]): boolean =>
      typeof f !== 'string' && ((typeof f.widget === 'string' && catalog.has(f.widget)) || (f.fields ?? []).some(drawsCatalog));
    expect(before.filter(drawsCatalog)).toEqual([]);
  });

  it('does not require role', () => {
    const role = entries.find((f) => typeof f !== 'string' && f.field === 'role');
    expect(role).toBeDefined();
    expect(typeof role !== 'string' && role?.required).not.toBe(true);
  });

  it('seeds an agent that parses with no role written', () => {
    const seed = getMetadataCreateSeed('agent') as Record<string, unknown>;
    expect('role' in seed).toBe(false);
    expect(AgentSchema.parse(seed).role).toBe(AGENT_DEFAULT_ROLE);
  });
});
