// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * form-preview — classifier for rendering form blocks on a design or preview
 * surface (the page-designer canvas).
 *
 * Overlay form types (`drawer` / `modal`) render their body through a portal as
 * a modal Sheet/Dialog. On a preview canvas that overlay escapes the layout and
 * locks the whole editor — Radix sets body `pointer-events:none` and traps focus
 * while open — which reads as a frozen UI. Preview surfaces neutralise overlay
 * types to an inline form before handing the schema to SchemaRenderer.
 *
 * This is the schema-level layer; `DrawerForm`/`ModalForm` also self-guard via
 * `PreviewModeProvider` (rendering inline under preview), so a form rendered live
 * can never lock the page even if a surface forgets to coerce.
 */

/** Form types that render inline (no portalled overlay). */
export const INLINE_FORM_TYPES = new Set(['simple', 'tabbed', 'wizard']);

/** Form types that render as a portalled, page-locking overlay. */
export const OVERLAY_FORM_TYPES = new Set(['drawer', 'modal']);

/** True when `t` is a form type that would mount a page-locking overlay. */
export function isOverlayFormType(t: unknown): boolean {
  return typeof t === 'string' && OVERLAY_FORM_TYPES.has(t);
}
