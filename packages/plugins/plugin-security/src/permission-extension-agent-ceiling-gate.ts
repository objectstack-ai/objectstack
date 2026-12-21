// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3, ADR-0168 D3.3] An adjustment of an installed app's permission
 * set is never saved above the agent ceiling while an AI service account
 * holds the set: the `permission_extension` door's refusal, the same one the
 * `permission` door answers (`agent-held-permission-set-edit-gate.ts`).
 *
 * ## Why this door needs its own gate
 *
 * A permission set an app ships is locked at the `permission` door, so the
 * customer adjusts it in place: Setup → Permission sets stores the cells that
 * differ from the app's set as one `permission_extension` row of the app's
 * paired `.custom` package, and the security catalog composes the two at read
 * (ADR-0168 D3.3). The `permission` gate never sees that save. Without this
 * gate an administrator who ticks View All on an app's set an AI service
 * account holds is answered with a save, and the read-time clamp
 * (`agent-ceiling-clamp.ts`) then clears the bit for the account in silence.
 * The maintainer's ruling for that edit is a refusal that explains itself:
 * the holding accounts, the breaching items, and `readScope: 'org'` as the way
 * to let an account read every record; a set people and accounts share is
 * split first.
 *
 * ## What it judges
 *
 * The set as the save would leave it served: the app's own set, read through
 * the security catalog (ADR-0168 R1: the entry's `adjustment.original` when
 * the set is adjusted now, else its definition, which is then the app's own),
 * composed with the body's cells by the catalog's own composition
 * (`composePermissionSetDefinition`), measured with `agentCeilingBreaches`. So
 * a breaching cell the body adds is refused, and so is one the app ships that
 * the body leaves standing, as the `permission` door judges a held set whole;
 * a body that turns the app's breaching cell off (`viewAllRecords: false`) is
 * admitted. Every save the protocol runs its authoring gate for on this type:
 * the draft save, the active save (the Setup door's own write among them) and
 * the restore. The protocol's item judges run before it, so a body that does
 * not parse, names another package's set or composes into a contradiction is
 * refused there with their sentence, and this gate passes over it.
 *
 * Deleting the row (restoring every cell to the app's) is never judged here:
 * the delete door runs no authoring gate. Changes a package upgrade brings to
 * the app's set do not pass through this door; they stay on the clamp.
 *
 * ## Holders, failed reads and the envelope
 *
 * Exactly the `permission` gate's, through `refuseAgentHeldBreaches`: the AI
 * service accounts that hold the app's set (its package, the pair's base)
 * directly or through a position; what was read is judged whatever failed;
 * `400 VALIDATION_FAILED` with one `invalid_value` entry per breaching item
 * and a `userMessage` in the caller's language ladder when the write door
 * states one (`MetadataAuthoringGateContext.userTextLocales`).
 */

import { composePermissionSetDefinition, securityCatalogReaderOf } from '@objectstack/core';
import { isPlainRecord } from '@objectstack/spec/data';
import { customizationBasePackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import { PermissionExtensionSchema, type PermissionExtensionParsed } from '@objectstack/spec/security';
import { agentCeilingBreaches } from './agent-ceiling-clamp.js';
import { refuseAgentHeldBreaches, type LabelsIn } from './agent-held-permission-set-edit-gate.js';

/** The metadata type this gate registers on (ADR-0168 D3.3). */
const PERMISSION_EXTENSION_TYPE = 'permission_extension';

/** The keys of a body `PermissionExtensionSchema` reads; the envelope a read or a loader stamps is left out. */
const EXTENSION_KEYS = ['extend', 'package', 'basedOn', 'objects', 'fields', 'systemPermissions', 'tabPermissions'] as const;

/** Context subset of the protocol's `MetadataAuthoringGateContext` this gate consumes. */
export interface PermissionExtensionAgentCeilingGateContext {
  type?: string;
  name: string;
  body: unknown;
  userTextLocales?: readonly string[];
  /** [ADR-0150 D2] The package the write is addressed to: the app's paired `.custom` package. */
  packageId?: string | null;
}

type GateEngine = Parameters<typeof refuseAgentHeldBreaches>[0];
type Logger = Parameters<typeof refuseAgentHeldBreaches>[2];

/**
 * The app package an adjustment written into `packageId` belongs to (the
 * pair's base), with the body's cells parsed, or `undefined` when the body is
 * not one this gate judges: no pair, or a body the item judges refuse (it
 * does not parse, or names another set or another app). Pure.
 */
export function adjustmentOf(
  name: string,
  body: unknown,
  packageId: string | null | undefined,
): { base: string; extension: PermissionExtensionParsed } | undefined {
  if (!isPlainRecord(body) || typeof packageId !== 'string' || !isCustomizationPackage(packageId)) return undefined;
  const base = customizationBasePackageId(packageId);
  if (typeof base !== 'string' || base === '') return undefined;
  const picked = Object.fromEntries(EXTENSION_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  const parsed = PermissionExtensionSchema.safeParse(picked);
  if (!parsed.success || parsed.data.extend !== name || parsed.data.package !== base) return undefined;
  return { base, extension: parsed.data };
}

/**
 * What the app's own set `app` would carry above the agent ceiling with
 * `extension` stored as its adjustment; `[]` when nothing, or when the
 * composition contradicts itself (the item judge refuses that body). Pure.
 */
export function composedAgentCeilingBreaches(
  app: Readonly<Record<string, unknown>>,
  extension: PermissionExtensionParsed,
): string[] {
  const composed = composePermissionSetDefinition(app, extension);
  return composed.ok ? agentCeilingBreaches(composed.definition) : [];
}

/** The app's own set `name` of `base`, through the security catalog; `undefined` when the app ships none. */
async function appSetOf(engine: GateEngine, name: string, base: string): Promise<Readonly<Record<string, unknown>> | undefined> {
  const catalog = securityCatalogReaderOf(engine);
  if (!catalog) return undefined;
  const entry = await catalog.resolve('permission', name, { packageId: base });
  if (!entry || entry.packageId !== base) return undefined;
  return entry.adjustment?.original ?? entry.definition;
}

/**
 * The gate for `permission_extension` saves: refuse an adjustment that leaves
 * the app's set above the agent ceiling while an AI service account holds the
 * set (module note).
 */
export function permissionExtensionAgentCeilingGate(engine: GateEngine | null | undefined, logger?: Logger, labelsIn?: LabelsIn) {
  return async (ctx: PermissionExtensionAgentCeilingGateContext): Promise<void> => {
    if (!engine || typeof ctx?.name !== 'string' || ctx.name === '') return;
    const adjustment = adjustmentOf(ctx.name, ctx.body, ctx.packageId);
    if (!adjustment) return;
    let app: Readonly<Record<string, unknown>> | undefined;
    try {
      app = await appSetOf(engine, ctx.name, adjustment.base);
    } catch (e) {
      // The app's set cannot be read, so the composed set cannot be judged:
      // the save proceeds unjudged, said once; the clamp still holds.
      logger?.warn?.(
        `[security] the app's permission set '${ctx.name}' could not be read, so its adjustment was NOT checked ` +
          "against the agent ceiling for AI service accounts — it proceeds; the ceiling is still held when an " +
          "account's sets are evaluated",
        { name: ctx.name, error: (e as Error)?.message ?? String(e) },
      );
      return;
    }
    if (!app) return;
    const breaches = composedAgentCeilingBreaches(app, adjustment.extension);
    if (breaches.length === 0) return;
    await refuseAgentHeldBreaches(engine, {
      name: ctx.name,
      // The holders of the app's set: grants and positions name it at the app's package.
      target: adjustment.base,
      breaches,
      ...(ctx.userTextLocales !== undefined ? { userTextLocales: ctx.userTextLocales } : {}),
    }, logger, labelsIn);
  };
}

/**
 * Wire the gate onto the metadata protocol's pre-persistence seam for
 * `permission_extension`. No other gate is registered on the type, and the
 * protocol keeps one gate per type, so this registration is the type's whole
 * gate. Feature-detected, as the sibling gates are: a protocol without the
 * seam keeps its behavior, and the call answers `false`.
 */
export function registerPermissionExtensionAgentCeilingGate(protocol: any, ql: any, logger?: Logger, labelsIn?: LabelsIn): boolean {
  if (!protocol || typeof protocol.registerAuthoringGate !== 'function') return false;
  protocol.registerAuthoringGate(PERMISSION_EXTENSION_TYPE, permissionExtensionAgentCeilingGate(ql, logger, labelsIn));
  return true;
}
