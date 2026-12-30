// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the user a sample record is written as may write (#45083).
 *
 * `deriveCrudCases` reads an object alone, so its record carries every field it
 * has a value for. A field that declares `requiredPermissions` is refused on
 * write to a caller who holds none of them, the platform administrator verify
 * signs in as included, and that refusal is what the app declares.
 *
 * The security service answers which fields a caller may write
 * (`getWritableFields`, the exact complement of what the write gate refuses).
 * ⛔ Not `/auth/me/permissions`: its field map does not name a field that only
 * `requiredPermissions` withholds to a caller whose definition leaves it out,
 * nor one that is served masked.
 */

import type { ISecurityService } from '@objectstack/spec/contracts';

import type { VerifyStack } from './harness.js';
import type { CrudCase } from './derive.js';

export interface WritableCase {
  /** The case with every field its writer may not write taken out. */
  case: CrudCase;
  /** The fields taken out. */
  leftOut: string[];
  /** Set when one of them is required: no record of this writer's can be admitted. */
  blocked?: string;
}

/** Cuts `c` down to the fields the user `token` is signed in as may write. */
export type SampleWriter = (c: CrudCase, objectDef: any) => Promise<WritableCase>;

/**
 * The {@link SampleWriter} for one signed-in user. A stack that serves no
 * answer leaves each case as it is, and the create says what is refused.
 */
export async function sampleWriterFor(stack: Pick<VerifyStack, 'contextFor' | 'kernel'>, token: string): Promise<SampleWriter> {
  let writable: (object: string) => Promise<string[] | undefined> = async () => undefined;
  try {
    const context = await stack.contextFor(token);
    const security = await stack.kernel.getServiceAsync<ISecurityService>('security');
    if (typeof security?.getWritableFields === 'function') {
      writable = (object) => security.getWritableFields!(object, context);
    }
  } catch {
    // No signed-in user or no security service: nobody answers.
  }
  return async (c, objectDef) => {
    const fields: Record<string, any> = objectDef?.fields ?? {};
    const allowed = await writable(c.object).catch(() => undefined);
    if (allowed === undefined) return { case: c, leftOut: [] };
    const refused = (name: string): boolean => name in fields && !allowed.includes(name);
    const refs = c.relationalRefs ?? [];
    const leftOut = [...Object.keys(c.body ?? {}), ...refs.map((r) => r.field)].filter(refused);
    if (leftOut.length === 0) return { case: c, leftOut };
    const required = leftOut.find((name) => fields[name].defaultValue == null
      && (fields[name].required === true || refs.some((r) => r.field === name && r.required)));
    return {
      case: {
        ...c,
        body: Object.fromEntries(Object.entries(c.body ?? {}).filter(([name]) => !leftOut.includes(name))),
        asserts: c.asserts?.filter((a) => !leftOut.includes(a.field)),
        ...(refs.length > 0 ? { relationalRefs: refs.filter((r) => !leftOut.includes(r.field)) } : {}),
      },
      leftOut,
      ...(required === undefined ? {} : { blocked: `required field "${required}": ${mayNotWrite(fields[required])}` }),
    };
  };
}

/** What a verified row says of the fields its record left out. */
export function leftOutNote(leftOut: string[], objectDef: any): string {
  return leftOut.map((name) => `field "${name}" not written: ${mayNotWrite(objectDef?.fields?.[name])}`).join('; ');
}

function mayNotWrite(def: any): string {
  const needs: unknown[] = Array.isArray(def?.requiredPermissions) ? def.requiredPermissions : [];
  return `the user verify signs in as may not write it${needs.length > 0 ? ` (requiredPermissions: ${needs.join(', ')})` : ''}`;
}
