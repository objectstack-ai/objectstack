// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3, D3.3] The build door of a `permissionExtensions` collection:
 * who may carry it, and the rules an entry shows by itself.
 *
 * Only an app's paired `.custom` package writes a permission extension. A
 * package that is not a pair (`<base>.custom`, ADR-0146 D3) carrying
 * `permissionExtensions` is refused here, at the build — the same refusal the
 * install and the item doors give — so `os validate` / `os build` say it
 * before anything is published. Whether the pair's base ships the targeted set,
 * and whether that set is a platform set, is the install's and the doors'
 * question: the build sees one package.
 *
 * Per entry of a pair, the rules the body shows by itself:
 *
 *  - `package` is the pair's base — the app that ships the set;
 *  - the entry changes at least one cell: an adjustment of nothing is no
 *    adjustment — deleting the entry is what returns the app's set.
 *
 * A malformed entry is the element schema's to refuse; this reads only what
 * it can. Judged per package: the stack's own `manifest.id` for its top
 * level, and each `packages[i].manifest.id` for that body.
 */

import type { z } from 'zod';
import { customizationBasePackageId, isCustomizationPackage } from '../kernel/customization-package';

type Issue = { path: (string | number)[]; message: string };

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Does the entry name at least one cell? */
function changesSomeCell(entry: Record<string, unknown>): boolean {
  const nonEmptyRecord = (value: unknown): boolean => {
    const record = asRecord(value);
    return record !== undefined && Object.keys(record).length > 0;
  };
  if (nonEmptyRecord(entry.objects) || nonEmptyRecord(entry.fields) || nonEmptyRecord(entry.tabPermissions)) return true;
  const system = asRecord(entry.systemPermissions);
  return (Array.isArray(system?.add) && system.add.length > 0)
    || (Array.isArray(system?.remove) && system.remove.length > 0);
}

/** The rules one `permissionExtensions` entry of the pair `pairId` shows by itself (module doc). */
export function permissionExtensionBodyIssues(entry: Record<string, unknown> | undefined, pairId: string): Issue[] {
  if (entry === undefined || typeof entry.extend !== 'string') return [];
  const issues: Issue[] = [];
  const target = entry.extend;
  const base = customizationBasePackageId(pairId);
  if (typeof entry.package === 'string' && base !== null && entry.package !== base) {
    issues.push({
      path: ['package'],
      message: `The permission extension of '${target}' names package '${entry.package}', but '${pairId}' adjusts only `
        + `the sets of its app '${base}' (ADR-0168 D3). Set \`package\` to '${base}', or move the entry into `
        + `'${entry.package}.custom'.`,
    });
  }
  if (!changesSomeCell(entry)) {
    issues.push({
      path: [],
      message: `The permission extension of '${target}' changes no cell. Delete it instead: `
        + 'deleting the extension is what returns the app\'s own permission set.',
    });
  }
  return issues;
}

/**
 * The `ObjectStackDefinitionSchema` refinement (module doc). Called from
 * `stack.zod.ts`, beside the position extension's twin gate.
 */
export function applyPermissionExtensionPairGate(
  config: { manifest?: unknown; permissionExtensions?: unknown; packages?: unknown },
  ctx: z.RefinementCtx,
): void {
  const judge = (body: Record<string, unknown> | undefined, id: unknown, path: (string | number)[]): void => {
    const entries = body?.permissionExtensions;
    if (!Array.isArray(entries) || entries.length === 0) return;
    if (isCustomizationPackage(id)) {
      entries.forEach((entry: unknown, i: number) => {
        for (const issue of permissionExtensionBodyIssues(asRecord(entry), id as string)) {
          ctx.addIssue({ code: 'custom', path: [...path, i, ...issue.path], message: issue.message });
        }
      });
      return;
    }
    const named = typeof id === 'string' && id !== '' ? `package '${id}'` : 'a package with no `manifest.id`';
    ctx.addIssue({
      code: 'custom',
      path,
      message: `\`permissionExtensions\` are written only by an app's paired \`.custom\` package (ADR-0168 D3), and ${named} `
        + 'is not one. Move these entries into the pair of the app that ships each permission set '
        + '(`<app id>.custom`), or delete them.',
    });
  };
  judge(config as Record<string, unknown>, asRecord(config.manifest)?.id, ['permissionExtensions']);
  if (Array.isArray(config.packages)) {
    config.packages.forEach((entry: unknown, i: number) => {
      const body = asRecord(asRecord(entry)?.manifest);
      judge(body, body?.id, ['packages', i, 'manifest', 'permissionExtensions']);
    });
  }
}
