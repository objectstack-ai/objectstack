// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The embedded editor mounts the registered preview (objectui#4132).
 *
 * `ValidationPreview` is a complete renderer — rule label, description, the
 * severity/message callout, per-variant bodies, tags — and until #4132 the only
 * route that mounted it was `ResourceEditPage`'s Preview tab on the STANDALONE
 * `validation` resource, i.e. the door ADR-0088 / objectstack#4509 retired. The
 * governed path (`object.validations`, which is what the framework actually
 * evaluates) goes Related tab → `MetadataDetailDrawer` → `EmbeddedItemEditor`,
 * and that rendered a bare `SchemaForm`. Retiring the door without moving the
 * renderer would have deleted a working surface from the product; moving it is
 * the point of the change (#4132's shape B).
 *
 * SCOPE OF THIS FILE: `EmbeddedItemEditor` is the entirety of the drawer's
 * embedded branch — `MetadataDetailDrawer` renders `<EmbeddedItemEditor …/>`
 * and nothing else for `kind: 'embedded'`. It is mounted directly here rather
 * than through the drawer because the drawer wraps it in a Radix `Sheet`, which
 * does not settle under this project's light DOM setup (measured: the same
 * assertions through `<MetadataDetailDrawer>` never completed, while the editor
 * alone renders in ~6s). The drawer's half — that it forwards `editAs` to this
 * component — is pinned off source text in `anchors.validation-retired.test.ts`,
 * so both halves of the path are asserted, neither by a hanging render.
 *
 * The wiring is deliberately GENERIC — `getMetadataPreview(editAs)` — not a
 * `validation` special case. Today only `validation` has both an `editAs` anchor
 * and a registered preview, so today it is the only sub-type affected; the
 * control below pins that a sub-type WITHOUT a registered preview (`index`)
 * still renders its editor and grows no empty preview chrome.
 *
 * Read points asserted here are exactly the ones objectstack#7427's liveness
 * sweep graded `dead` for being unreachable — `label`, `description`, `tags` —
 * so this file is the evidence those rows can be re-graded.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { z } from 'zod';
import { ObjectSchema } from '@objectstack/spec/data';
// The served rule form mounts the CEL condition widget, whose authoring helpers
// load these lazily: paid here, at collection, never inside a clocked case
// (`pnpm check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

/**
 * What the server actually serves for this path (objectstack#42365): there is
 * NO `validation` type on `/meta/types` (ADR-0088 retired the kind, and its
 * hand-crafted schema with it), only the parent `object`, whose schema is the
 * derivation of `ObjectSchema` and therefore carries `ValidationRuleSchema` at
 * `properties.validations.items`. The served entry here is the spec's own
 * conversion, `z.toJSONSchema(ObjectSchema, { unrepresentable: 'any' })`, as
 * `SchemaForm.topLevelUnion-11251.test.tsx` does for `view`; the server's two
 * post-passes (erased-arm annotation, `stripUnauthorableProperties`) do not
 * touch the `validations` row.
 *
 * This file used to serve a hand-made `validation` entry, which is exactly the
 * door the platform does not have: every assertion below went green while the
 * real drawer drew the raw-JSON fallback and never mounted the preview.
 */
const OBJECT_SCHEMA = z.toJSONSchema(ObjectSchema, { unrepresentable: 'any' }) as Record<
  string,
  unknown
>;

/**
 * The parent's layered read, per test (objectstack#42402 row 3): the drawer
 * reads the parent object's served write verdict (`editable`) off it, and the
 * save re-reads it as its base. Reset to an unlocked parent before each test.
 */
const served = vi.hoisted(() => ({
  parentLayered: {} as Record<string, unknown>,
  saves: [] as Array<Record<string, unknown>>,
}));

vi.mock('./useMetadata', () => ({
  useMetadataClient: () => ({
    getDraft: async () => null,
    layered: async () => ({
      effective: {},
      code: null,
      overlay: null,
      overlayScope: null,
      ...served.parentLayered,
    }),
    save: async (_t: string, _n: string, payload: Record<string, unknown>) => {
      served.saves.push(payload);
      return payload;
    },
  }),
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      {
        type: 'object',
        label: 'Object',
        allowEnvironmentOverlay: true,
        allowRuntimeCreate: true,
        schema: OBJECT_SCHEMA,
      },
    ],
  }),
}));

import { EmbeddedItemEditor, FALLBACK_SCHEMAS, embeddedItemSchemaFromParent } from './EmbeddedItemEditor';
import { getMetadataPreview, registerMetadataPreview } from './preview-registry';
import { MetadataAreaHostContext } from './metadataAreaHost';
import { ValidationPreview } from './previews/ValidationPreview';

// Registered directly rather than via `registerBuiltinPreviews()`: the barrel
// pulls every preview module (flow canvas, dashboard, report…) into this file's
// graph, which is minutes of transform for one form. That the BARREL still
// carries the `validation` line is pinned off its source text in
// `anchors.validation-retired.test.ts`.
registerMetadataPreview('validation', ValidationPreview);

afterEach(() => {
  cleanup();
  served.parentLayered = {};
  served.saves = [];
});

/** A spec-shaped script rule as it lives inside `object.validations`. */
const RULE: Record<string, unknown> = {
  name: 'amount_positive',
  label: 'Amount Must Be Positive',
  description: 'Blocks orders whose amount is zero or negative.',
  type: 'script',
  condition: 'record.amount <= 0',
  message: 'Order amount must be greater than zero.',
  severity: 'error',
  active: true,
  events: ['insert', 'update'],
  priority: 10,
  tags: ['finance', 'guardrail'],
};

function openValidation() {
  return render(
    <EmbeddedItemEditor
      parentType="object"
      parentName="sales_order"
      embeddedPath="validations"
      itemName="amount_positive"
      editAs="validation"
      initialRaw={RULE}
    />,
  );
}

/**
 * The preview mounts ABOVE the form, as the editor's first child. Its region is
 * asserted to hold no form control, so a text found inside it is the PREVIEW's
 * — the real form draws the same tags and a "Condition" label of its own.
 */
function previewRegion(container: HTMLElement): HTMLElement {
  const first = container.firstElementChild?.firstElementChild as HTMLElement | null;
  expect(first).not.toBeNull();
  expect(first!.querySelector('input, textarea, label')).toBeNull();
  return first!;
}

/** The drawer's form control for one top-level key of the rule. */
function control(key: string): HTMLElement | null {
  return document.getElementById(`mdf-drawer-embedded-item.${key}`);
}

describe('the drawer reads the rule form off the served object schema (objectstack#42365)', () => {
  it('serves no `validation` type, so the form can only come from the parent', () => {
    // The premise of the fix, held here so the assertions below cannot go
    // green against a served `validation` entry that the platform lacks.
    expect(
      (OBJECT_SCHEMA.properties as Record<string, any>).validations?.items,
    ).toBeTruthy();
  });

  it('draws the rule form, not the raw-JSON fallback', () => {
    openValidation();
    expect(screen.queryByText(/No form schema is registered/)).toBeNull();
    // The script member's own controls, bound to the draft.
    expect((control('message') as HTMLInputElement | null)?.value).toBe(
      'Order amount must be greater than zero.',
    );
    expect(control('condition')).not.toBeNull();
  });

  it('control: a parent that serves no schema for the path keeps the raw-JSON box', () => {
    render(
      <EmbeddedItemEditor
        parentType="object"
        parentName="sales_order"
        embeddedPath="no_such_collection"
        itemName="amount_positive"
        editAs="validation"
        initialRaw={RULE}
      />,
    );
    expect(screen.getByText(/No form schema is registered for validation/)).toBeInTheDocument();
  });
});

describe('embeddedItemSchemaFromParent', () => {
  it('reads an array collection member and carries the parent definitions', () => {
    const item = embeddedItemSchemaFromParent(OBJECT_SCHEMA, 'validations');
    expect(item).toBeTruthy();
    expect(item!.$defs).toBe(OBJECT_SCHEMA.$defs);
  });

  it('follows a `$ref` on the path and reads a map member', () => {
    const parent = {
      $defs: { Box: { type: 'object', properties: { rows: { type: 'object', additionalProperties: { $ref: '#/$defs/Row' } } } }, Row: { type: 'object', properties: { a: { type: 'string' } } } },
      type: 'object',
      properties: { box: { $ref: '#/$defs/Box' } },
    };
    expect(embeddedItemSchemaFromParent(parent, 'box.rows')).toEqual({
      $ref: '#/$defs/Row',
      $defs: parent.$defs,
    });
  });

  it('answers undefined for no schema, no path, a missing key or a cyclic pointer', () => {
    expect(embeddedItemSchemaFromParent(undefined, 'validations')).toBeUndefined();
    expect(embeddedItemSchemaFromParent(OBJECT_SCHEMA, undefined)).toBeUndefined();
    expect(embeddedItemSchemaFromParent(OBJECT_SCHEMA, 'no_such_collection')).toBeUndefined();
    const cyclic = { $defs: { A: { $ref: '#/$defs/A' } }, properties: { x: { $ref: '#/$defs/A' } } };
    expect(embeddedItemSchemaFromParent(cyclic, 'x')).toBeUndefined();
  });
});

describe('a preview is registered for the embedded sub-type', () => {
  it('`validation` still has a registered preview after the standalone retirement', () => {
    // Shape B: the door goes, the renderer moves. If this were ever
    // unregistered, the assertions below would go green for the wrong reason
    // (nothing to mount), so it is asserted before them, not inferred from them.
    expect(getMetadataPreview('validation')).toBeTruthy();
  });

  it('control: a sub-type with no preview is genuinely unregistered', () => {
    expect(getMetadataPreview('index')).toBeUndefined();
  });
});

describe('the embedded editor renders the preview alongside the form', () => {
  it('renders the rule label — objectstack#7427 `validation.label`', () => {
    const { container } = openValidation();
    expect(within(previewRegion(container)).getByText('Amount Must Be Positive')).toBeInTheDocument();
  });

  it('renders the rule description — `validation.description`', () => {
    const { container } = openValidation();
    expect(
      within(previewRegion(container)).getByText('Blocks orders whose amount is zero or negative.'),
    ).toBeInTheDocument();
  });

  it('renders the rule tags — `validation.tags`', () => {
    const { container } = openValidation();
    const preview = within(previewRegion(container));
    expect(preview.getByText('finance')).toBeInTheDocument();
    expect(preview.getByText('guardrail')).toBeInTheDocument();
  });

  it('renders the type-specific body, not just the envelope', () => {
    const { container } = openValidation();
    const preview = within(previewRegion(container));
    // `script` → the CEL condition block. This is the half that proves the
    // whole preview mounted, rather than a stray label somewhere in the form.
    expect(preview.getByText('Condition')).toBeInTheDocument();
    expect(preview.getByText('record.amount <= 0')).toBeInTheDocument();
    // The severity callout carries the message as TEXT (the form carries it as
    // an input VALUE, which `getByText` does not see).
    expect(preview.getByText('Order amount must be greater than zero.')).toBeInTheDocument();
  });

  it('ALONGSIDE, not instead of: the SchemaForm is still mounted and editable', () => {
    openValidation();
    // The form's own control, bound to the draft, and the save affordance below it.
    expect(screen.getByDisplayValue('Order amount must be greater than zero.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save into object/i })).toBeInTheDocument();
    // Not the raw-JSON fallback branch.
    expect(screen.queryByText(/No form schema is registered/)).toBeNull();
  });
});

describe('sub-types without a registered preview are unchanged (control)', () => {
  it('renders the editor with no preview chrome', () => {
    render(
      <EmbeddedItemEditor
        parentType="object"
        parentName="sales_order"
        embeddedPath="indexes"
        itemName="idx_email"
        editAs="index"
        initialRaw={{ name: 'idx_email', fields: ['email'], unique: true }}
      />,
    );
    // `index` falls back to EmbeddedItemEditor's inline FALLBACK_SCHEMAS entry,
    // so the form is there…
    expect(screen.getByText('Fields')).toBeInTheDocument();
    // …and nothing preview-shaped is drawn for a type that has no preview.
    expect(screen.queryByText('Amount Must Be Positive')).toBeNull();
    expect(screen.queryByText(/no preview available/i)).toBeNull();
  });
});

/* ----- objectstack#42402 — the drawer's three author-facing rows ---------- */

/** The served rule members, as the drawer's form reads them off the parent. */
function servedRuleMembers(): Array<Record<string, any>> {
  const defs = OBJECT_SCHEMA.$defs as Record<string, any>;
  let node: Record<string, any> | undefined = embeddedItemSchemaFromParent(OBJECT_SCHEMA, 'validations');
  const seen = new Set<string>();
  while (node && typeof node.$ref === 'string' && !seen.has(node.$ref)) {
    seen.add(node.$ref);
    node = defs[node.$ref.split('/').pop() as string];
  }
  return ((node?.oneOf ?? node?.anyOf) as Array<Record<string, any>>).map((m) =>
    typeof m.$ref === 'string' ? defs[m.$ref.split('/').pop() as string] : m,
  );
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /save into object/i }) as HTMLButtonElement;
}

/** Let the drawer's mount-time read of the parent settle. */
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('row 1: the rule form shows no spec prose as help (objectstack#42402)', () => {
  it('draws none of the served member\'s `.describe()` texts under its rows', () => {
    const script = servedRuleMembers().find((m) => m.properties?.type?.const === 'script')!;
    const prose = Object.values(script.properties as Record<string, any>)
      .map((p) => p?.description)
      .filter((d): d is string => typeof d === 'string' && d.length > 0);
    // The premise: the served member does carry developer prose to leak.
    expect(prose.length).toBeGreaterThan(0);
    openValidation();
    const text = document.body.textContent ?? '';
    for (const d of prose) expect(text, d).not.toContain(d);
  });

  it('control: the inline `index` copy keeps its own authored help', () => {
    render(
      <EmbeddedItemEditor
        parentType="object"
        parentName="sales_order"
        embeddedPath="indexes"
        itemName="idx_email"
        editAs="index"
        initialRaw={{ name: 'idx_email', fields: ['email'] }}
      />,
    );
    const help = (FALLBACK_SCHEMAS.index.schema.properties as Record<string, any>).fields.description;
    expect(screen.getByText(help)).toBeInTheDocument();
  });
});

describe('row 2: the rule kind is a select of the served kinds (objectstack#42402)', () => {
  function kindControl(): HTMLElement {
    return screen.getByRole('combobox', { name: /^Type\b/ });
  }

  it('offers every served rule kind, never a free-text box', () => {
    openValidation();
    const box = control('type');
    expect(box?.tagName).not.toBe('INPUT');
    const trigger = kindControl();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options).toHaveLength(servedRuleMembers().length);
  });

  it('moving the rule to another kind draws that kind\'s rows and saves only its keys', async () => {
    served.parentLayered = { effective: { name: 'sales_order', validations: [RULE] } };
    openValidation();
    const stateMachine = servedRuleMembers().find((m) => m.properties?.type?.const === 'state_machine')!;
    fireEvent.keyDown(kindControl(), { key: 'ArrowDown' });
    const listbox = screen.getByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    const idx = servedRuleMembers().indexOf(stateMachine);
    fireEvent.click(options[idx]);
    // The new member's own row is drawn, the old member's is gone.
    expect(control('transitions')).not.toBeNull();
    expect(control('condition')).toBeNull();
    fireEvent.click(saveButton());
    await waitFor(() => expect(served.saves).toHaveLength(1));
    const saved = (served.saves[0].validations as Array<Record<string, unknown>>)[0];
    expect(saved.type).toBe('state_machine');
    // Every key the rule keeps is one the closed member declares.
    const declared = Object.keys(stateMachine.properties);
    expect(Object.keys(saved).filter((k) => !declared.includes(k))).toEqual([]);
    expect(saved.message).toBe(RULE.message);
  });
});

describe('row 3: a locked parent object is read-only in the drawer (objectstack#42402)', () => {
  it('the parent\'s served write verdict `editable: false` shows the lock and withholds the save', async () => {
    served.parentLayered = { editable: false, lock: 'no-overlay', lockReason: 'Shipped by a code package.' };
    openValidation();
    expect(await screen.findByTestId('embedded-parent-lock-banner')).toBeInTheDocument();
    expect(screen.getByText('Shipped by a code package.')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    expect(control('message')).toBeDisabled();
  });

  it('a read-only package in the Studio area shows the package notice and withholds the save', async () => {
    render(
      <MetadataAreaHostContext.Provider value={{ packageId: 'com.example.sales', readOnly: true, basePath: '/studio/com.example.sales/metadata' }}>
        <EmbeddedItemEditor
          parentType="object"
          parentName="sales_order"
          embeddedPath="validations"
          itemName="amount_positive"
          editAs="validation"
          initialRaw={RULE}
        />
      </MetadataAreaHostContext.Provider>,
    );
    await settle();
    expect(screen.getByTestId('embedded-package-readonly-banner')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('control: an editable parent outside a read-only area keeps the save', async () => {
    served.parentLayered = { editable: true, lock: 'none' };
    openValidation();
    await settle();
    expect(screen.queryByTestId('embedded-parent-lock-banner')).toBeNull();
    expect(screen.queryByTestId('embedded-package-readonly-banner')).toBeNull();
    expect(saveButton()).toBeEnabled();
    expect(control('message')).toBeEnabled();
  });
});
