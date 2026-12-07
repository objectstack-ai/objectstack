// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * view-variant-model — resolves a View draft into its editable body.
 *
 * The framework exposes exactly ONE canonical, first-class shape for a view:
 * the independent **ViewItem** (ADR-0017, "Object has-many View"):
 *
 *   { name, object, viewKind: 'list', label, config: { type, … } }
 *
 * `config` is the single view body, a ListView. From `@objectstack/spec` 19 a
 * `view` holds lists only: a form is its own `form` item (ADR-0159 D7), edited
 * by that item's designer, never here.
 * The legacy aggregated container ({ list, form, listViews }) is authoring
 * sugar that the backend expands into ViewItems at registration time and no
 * longer surfaces through metadata reads — so the editor consumes the ViewItem
 * shape directly, with no shape adaptation.
 *
 * A "binding" pairs the draft key the body lives under (`config`, used for
 * `onPatch` + column selection ids like `config.columns[i]`) with the body
 * itself.
 */

export interface VariantBinding {
  /** Draft key the body is stored under — always `config` for a ViewItem. */
  storeKey: string;
  /** The view body object (`draft.config`). */
  schema: Record<string, unknown>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Resolve the editable binding for a View draft. Returns a single-element
 * array (the ViewItem `config` body) or empty when the draft carries no body
 * yet (e.g. a not-yet-built create draft).
 */
export function resolveVariantBindings(
  draft: Record<string, unknown>,
): VariantBinding[] {
  const config = draft.config;
  if (isPlainObject(config)) {
    return [{ storeKey: 'config', schema: config }];
  }
  return [];
}

/** The view's single editable body, or undefined when none exists yet. */
export function primaryVariantBinding(
  draft: Record<string, unknown>,
): VariantBinding | undefined {
  return resolveVariantBindings(draft)[0];
}

/**
 * Resolve the binding addressed by a store key (a selection id's prefix).
 * A ViewItem has a single body, so this collapses to the primary binding.
 */
export function bindingForStoreKey(
  draft: Record<string, unknown>,
  _storeKey: string | undefined,
): VariantBinding | undefined {
  return primaryVariantBinding(draft);
}
