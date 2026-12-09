// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { z } from 'zod';

/**
 * [ADR-0109 amendment A4; ADR-0010] The stack parse's refusal of a tool record
 * that carries `_provenance: 'platform'`.
 *
 * ## Why the stack parse judges the stamp
 *
 * `ToolSchema` exempts a record stamped `_provenance: 'platform'` from the
 * authored-record rules (the required `binding`, the reserved names): that is
 * how the platform's own records, registered by the metadata service with the
 * platform origin, stay valid when a stored row is read back and re-parsed.
 * The record schema cannot refuse the stamp itself, or the stored platform
 * rows it exempts would be refused on every read.
 *
 * The stamp is not the author's to write. At the doors that STORE a record it
 * never survives: the save door strips it before its parse, every store write
 * but the platform registration strips it, and the artifact door refuses an
 * item that carries it. A stack, though, is parsed long before any store
 * (`defineStack`, `os validate`, `os build`, the artifact door's own parse),
 * and there the exemption would let a bindingless record, or one under a
 * platform tool's name, validate green and fail only at load. So every tool
 * record a stack carries, at its top level or in a `packages[]` body, is
 * refused here when it carries the stamp, in the artifact door's words
 * (`artifactItemPlatformStampRefusal`, `@objectstack/metadata`), at the
 * record's `_provenance`.
 *
 * What this does not judge: `defineTool` and a bare `ToolSchema` parse judge
 * one record and no stack, and keep the exemption. Code that builds the
 * platform's own tool definitions does not build them through `defineTool`,
 * the authoring constructor: such a definition is a plain object, stamped by
 * the platform registration and by nothing else.
 */

/** The artifact door's sentence for a stamped item, verbatim from its issue text. */
const PLATFORM_STAMP_RULE =
  "'platform' is set only by the metadata service's own platform registration; "
  + 'remove `_provenance` from the item (the door stamps the provenance itself).';

/** Whether an item carries the platform stamp, read where the store reads it. */
function carriesPlatformStamp(item: unknown): boolean {
  return item !== null && typeof item === 'object' && (item as { _provenance?: unknown })._provenance === 'platform';
}

function refuseStampedTools(items: unknown, path: (string | number)[], ctx: z.RefinementCtx): void {
  if (!Array.isArray(items)) return;
  items.forEach((item: unknown, i: number) => {
    if (!carriesPlatformStamp(item)) return;
    const name = (item as { name?: unknown }).name;
    const label = typeof name === 'string' && name !== '' ? name : '(unnamed)';
    ctx.addIssue({
      code: 'custom',
      path: [...path, i, '_provenance'],
      message: `tool '${label}' carries _provenance: 'platform': ${PLATFORM_STAMP_RULE}`,
    });
  });
}

/**
 * Raise every tool record of a stack, top level and `packages[]` bodies, that
 * carries `_provenance: 'platform'` as a Zod issue at that key. Wired as a
 * refinement of `ObjectStackDefinitionSchema`.
 */
export function refuseAuthoredToolPlatformStamp(
  config: { tools?: unknown; packages?: unknown },
  ctx: z.RefinementCtx,
): void {
  refuseStampedTools(config.tools, ['tools'], ctx);
  if (!Array.isArray(config.packages)) return;
  config.packages.forEach((entry: unknown, j: number) => {
    const body = (entry as { manifest?: { tools?: unknown } } | null | undefined)?.manifest;
    if (!body || typeof body !== 'object') return;
    refuseStampedTools(body.tools, ['packages', j, 'manifest', 'tools'], ctx);
  });
}
