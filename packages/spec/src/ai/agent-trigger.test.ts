// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { AGENT_TRIGGER_EVENTS, AgentSchema } from './agent.zod';
import { agentForm } from './agent.metadata-form';
import { P } from '../shared/expression.zod';

/**
 * [ADR-0165 D1] An agent's record trigger: `{ on, condition? }`, a closed
 * shape. The rule that it needs a `writeBack` is the shared lint predicate's
 * (`customerAgentBoundViolations`), held at build, publish and install; the
 * parse itself judges only the shape.
 */
const minimal = {
  name: 'ticket_summary',
  label: 'Ticket summary',
  instructions: 'Summarise the ticket.',
  writeBack: { object: 'support_ticket', field: 'ai_summary' },
};

describe('AgentSchema.trigger (ADR-0165 D1)', () => {
  it('accepts each of the three events, with and without a condition', () => {
    expect(AGENT_TRIGGER_EVENTS).toEqual(['create', 'update', 'write']);
    for (const on of AGENT_TRIGGER_EVENTS) {
      const parsed = AgentSchema.safeParse({ ...minimal, trigger: { on } });
      expect(parsed.success, on).toBe(true);
      expect(parsed.success && parsed.data.trigger).toEqual({ on });
    }
    const withCondition = AgentSchema.parse({
      ...minimal,
      trigger: { on: 'update', condition: "record.status == 'open' && previous.status != 'open'" },
    });
    // An evaluated slot: the bare string normalises to the CEL envelope.
    expect(withCondition.trigger?.condition).toEqual({ dialect: 'cel', source: "record.status == 'open' && previous.status != 'open'" });
    // The envelope (what a `P` literal or `cel` helper writes) parses as itself.
    const envelope = AgentSchema.parse({ ...minimal, trigger: { on: 'create', condition: P`record.status == 'open'` } });
    expect(envelope.trigger?.condition).toEqual({ dialect: 'cel', source: "record.status == 'open'" });
  });

  it('refuses `delete`, a missing `on`, an empty condition and an undeclared key', () => {
    const refusedAt = (trigger: unknown) => {
      const r = AgentSchema.safeParse({ ...minimal, trigger });
      expect(r.success).toBe(false);
      return r.error!.issues.map((i) => [i.code, i.path.join('.')]);
    };
    expect(refusedAt({ on: 'delete' })[0]).toEqual(['invalid_value', 'trigger.on']);
    expect(refusedAt({})[0]?.[1]).toBe('trigger.on');
    expect(refusedAt({ on: 'create', condition: '' })[0]?.[1]).toBe('trigger.condition');
    // Whitespace-only would bind a trigger that never fires: refused, as every evaluated slot refuses it.
    expect(refusedAt({ on: 'create', condition: '   ' })[0]?.[1]).toBe('trigger.condition');
    expect(refusedAt({ on: 'create', condition: { dialect: 'cel', source: ' \t ' } })[0]?.[1]).toBe('trigger.condition.source');
    expect(refusedAt({ on: 'create', condition: { dialect: 'cel', ast: {} } })[0]?.[1]).toBe('trigger.condition');
    expect(refusedAt({ on: 'create', object: 'other_object' }).some(([code]) => code === 'unrecognized_keys')).toBe(true);
  });

  it('is optional: an agent without it parses with no trigger', () => {
    const parsed = AgentSchema.parse(minimal);
    expect(parsed.trigger).toBeUndefined();
  });

  it('the Studio agent form offers it, after the write-back section', () => {
    const sections = agentForm.sections ?? [];
    const names = sections.map((s) => s.name);
    expect(names.indexOf('trigger')).toBe(names.indexOf('write_back') + 1);
    const section = sections.find((s) => s.name === 'trigger');
    expect((section?.fields ?? []).map((f) => (typeof f === 'string' ? f : f.field))).toEqual(['trigger']);
  });

  // objectstack#44775: an undeclared row reads its raw key and its zod
  // describe text in every language, because no translation catalog names it.
  it('the form declares every key of the trigger, with its words, and names every event', () => {
    const row = (agentForm.sections ?? [])
      .flatMap((s) => s.fields ?? [])
      .find((f) => typeof f !== 'string' && f.field === 'trigger');
    const rows = (typeof row === 'object' ? row.fields ?? [] : []).flatMap((f) => (typeof f === 'string' ? [] : [f]));
    const keys = Object.keys(AgentSchema.shape.trigger.unwrap().shape);
    expect(rows.map((f) => f.field)).toEqual(keys);
    for (const f of rows) expect([f.field, Boolean(f.label), Boolean(f.helpText)]).toEqual([f.field, true, true]);
    const events = rows.find((f) => f.field === 'on')?.options ?? [];
    expect(events.map((o) => o.value)).toEqual([...AGENT_TRIGGER_EVENTS]);
    expect(events.filter((o) => !o.label || o.label === o.value)).toEqual([]);
  });
});
