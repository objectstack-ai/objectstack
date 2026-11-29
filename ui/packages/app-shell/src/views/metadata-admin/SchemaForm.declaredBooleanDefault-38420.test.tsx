// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38420 — an UNSET metadata-form switch shows the default the
 * schema declares for it.
 *
 * The builtin Switch drew `!!value`, so every unset boolean read OFF. On a key
 * whose schema says `.default(true)` that is the opposite of what runs: a
 * knowledge source that stores neither `aiExposed` nor
 * `refresh.onRecordChange` is searched and synced, while both switches said
 * off, beside help text saying "On by default".
 *
 * The rule is "show, do not write" (the flow node inspector's boolean rule):
 * the control draws the value in effect, and nothing is written until the
 * author toggles.
 *
 * Pins, all against the real spec — the served form and the schema derived
 * from the registered metadata type, as the `/meta/types` row carries them:
 *  - the knowledge-source form, edit and read-only: both unset switches ON;
 *  - an explicit `false` draws OFF, an explicit `true` draws ON;
 *  - an untouched form writes nothing; the first toggle writes an explicit
 *    boolean;
 *  - EVERY boolean row a registered form declares whose derived schema
 *    defaults to `true` draws ON when unset — enumerated here, never listed,
 *    with a floor so the walk cannot pass by finding nothing;
 *  - CONTROL: a boolean with no declared default, unset, draws OFF.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from './SchemaForm';
import type { FormFieldSpec, FormViewSpec } from './form-spec';
import './register-builtins';

afterEach(cleanup);

type Json = Record<string, unknown>;

/** The schema a `/meta/types` row serves for `type`, derived from the registered spec schema. */
function servedSchema(type: string): Json {
  const zodSchema = getMetadataTypeSchema(type);
  expect(zodSchema, `no registered schema for ${type}`).toBeDefined();
  return z.toJSONSchema(zodSchema!, { unrepresentable: 'any' }) as Json;
}

/** The object node of a property: itself, or the object branch of a union. */
function objectNode(node: unknown): Json | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const n = node as Json;
  if (n.properties && typeof n.properties === 'object') return n;
  for (const key of ['anyOf', 'oneOf']) {
    const branches = n[key];
    if (Array.isArray(branches)) {
      const hit = branches.find((b) => b && typeof b === 'object' && (b as Json).properties);
      if (hit) return hit as Json;
    }
  }
  return undefined;
}

interface DefaultTrueRow {
  type: string;
  /** Dotted path of the row, through the composites it sits in. */
  path: string;
  fieldSpec: FormFieldSpec;
  schema: Json;
}

/**
 * Every boolean row a form declares whose derived schema defaults to `true`,
 * top level and inside `composite` groups (the nesting the form renders as
 * sub-rows of one object).
 */
function defaultTrueRows(): DefaultTrueRow[] {
  const rows: DefaultTrueRow[] = [];
  const walk = (type: string, fields: FormFieldSpec[], parent: Json | undefined, prefix: string) => {
    for (const f of fields) {
      const prop = (parent?.properties as Json | undefined)?.[f.field] as Json | undefined;
      const path = prefix ? `${prefix}.${f.field}` : f.field;
      if (f.type === 'composite' && Array.isArray(f.fields)) {
        walk(type, f.fields as FormFieldSpec[], objectNode(prop), path);
        continue;
      }
      if (prop && prop.type === 'boolean' && prop.default === true) rows.push({ type, path, fieldSpec: f, schema: prop });
    }
  };
  for (const [type, form] of Object.entries(METADATA_FORM_REGISTRY)) {
    if (!getMetadataTypeSchema(type)) continue;
    const root = objectNode(servedSchema(type));
    for (const section of (form as { sections?: { fields?: FormFieldSpec[] }[] }).sections ?? []) {
      walk(type, section.fields ?? [], root, '');
    }
  }
  return rows;
}

const switchNamed = (name: string) => screen.getByRole('switch', { name: new RegExp(`^${name}`) });

describe('an unset metadata-form switch shows the default its schema declares (objectstack#38420)', () => {
  const form = METADATA_FORM_REGISTRY.knowledge_source as unknown as FormViewSpec;
  const schema = servedSchema('knowledge_source') as never;
  const STORED = {
    name: 'task_notes',
    label: 'Task notes',
    source: { kind: 'object', object: 'acme_task', content: ['title'] },
  };

  it.each([
    ['edit', false],
    ['read-only', true],
  ])('⭐ %s mode: a knowledge source storing neither key draws both switches ON', (_mode, readOnly) => {
    render(<SchemaForm schema={schema} form={form} value={STORED} onChange={vi.fn()} readOnly={readOnly} />);
    expect(switchNamed('Searchable by AI agents')).toHaveAttribute('aria-checked', 'true');
    expect(switchNamed('Sync on record changes')).toHaveAttribute('aria-checked', 'true');
  });

  it('an explicit false draws OFF and an explicit true draws ON', () => {
    const { unmount } = render(
      <SchemaForm schema={schema} form={form} value={{ ...STORED, aiExposed: false, refresh: { onRecordChange: false } }} onChange={vi.fn()} />,
    );
    expect(switchNamed('Searchable by AI agents')).toHaveAttribute('aria-checked', 'false');
    expect(switchNamed('Sync on record changes')).toHaveAttribute('aria-checked', 'false');
    unmount();
    render(
      <SchemaForm schema={schema} form={form} value={{ ...STORED, aiExposed: true, refresh: { onRecordChange: true } }} onChange={vi.fn()} />,
    );
    expect(switchNamed('Searchable by AI agents')).toHaveAttribute('aria-checked', 'true');
    expect(switchNamed('Sync on record changes')).toHaveAttribute('aria-checked', 'true');
  });

  it('display only: an untouched form writes nothing, and the first toggle writes an explicit false', () => {
    const onChange = vi.fn();
    render(<SchemaForm schema={schema} form={form} value={STORED} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(switchNamed('Searchable by AI agents'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as Json;
    expect(next.aiExposed).toBe(false);
    expect('refresh' in next).toBe(false);
  });

  it('every boolean row a registered form declares with a true default draws ON when unset', () => {
    const rows = defaultTrueRows();
    const paths = rows.map((r) => `${r.type}.${r.path}`);
    // Floor: the two rows the card names, one nested in a composite, and one on another form.
    expect(paths).toEqual(expect.arrayContaining([
      'knowledge_source.aiExposed',
      'knowledge_source.refresh.onRecordChange',
      'skill.active',
    ]));
    for (const row of rows) {
      const key = row.fieldSpec.field;
      const { unmount } = render(
        <SchemaForm
          schema={{ type: 'object', properties: { [key]: row.schema } } as never}
          form={{ type: 'simple', sections: [{ fields: [row.fieldSpec] }] } as unknown as FormViewSpec}
          value={{}}
          onChange={vi.fn()}
        />,
      );
      expect(screen.getByRole('switch'), `${row.type}.${row.path}`).toHaveAttribute('aria-checked', 'true');
      unmount();
    }
  });

  it('CONTROL: a boolean with no declared default draws OFF when unset', () => {
    render(
      <SchemaForm
        schema={{ type: 'object', properties: { flag: { type: 'boolean' } } } as never}
        value={{}}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });
});
