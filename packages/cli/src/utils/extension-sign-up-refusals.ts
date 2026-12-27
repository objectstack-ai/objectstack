// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] `os validate`'s and `os build`'s half of the refusal of an object
 * extension that would stop people from signing up: a field a package adds to
 * a table the sign-in library writes, set so that the library's own row is
 * refused or collides. An owner field declared again beyond its display
 * properties is refused with them.
 *
 * ## One judge, not a second rule
 *
 * The verdict is `@objectstack/metadata-protocol`'s `judgeExtensionSignUp`, the
 * one the marketplace install door asks. What this module owns is the WALK —
 * which package each extension is declared in: every `packages[]` entry under
 * its own id (ADR-0130 D4), or the stack itself under `manifest.id` — and the
 * two things a door hands the judge:
 *
 *   - the managed objects, which no stack carries: the platform's own identity
 *     objects (`@objectstack/platform-objects/identity`), read by their
 *     `managedBy`, never by a list of names kept here, and loaded only when
 *     the stack extends an object at all;
 *   - the insert path's value rules and rule check (`validateInsertValues` and
 *     `evaluateValidationRules`, `@objectstack/objectql`); the seed-record gate
 *     asks the first too.
 */

import {
  judgeExtensionSignUp,
  type ExtensionSignUpFinding,
  type ObjectOwnerDeclaration,
} from '@objectstack/metadata-protocol';
import { evaluateValidationRules, validateInsertValues } from '@objectstack/objectql';

import { artifactPackages } from './artifact-packages.js';

/** One finding as both commands report it: the judge's, with the code the other extension gates carry. */
export interface ExtensionSignUpRow extends ExtensionSignUpFinding {
  code: 'VALIDATION_ERROR';
}

/** The package that owns the identity objects; it names the owner in a re-declared field's sentence. */
const IDENTITY_OWNER = 'com.objectstack.plugin-auth';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

const row = (finding: ExtensionSignUpFinding): ExtensionSignUpRow => ({ ...finding, code: 'VALIDATION_ERROR' });

/** Every extension setting of the parsed stack that stops the sign-in library's writes, and every one that may. */
export async function findExtensionSignUpRefusals(
  parsed: Record<string, unknown>,
): Promise<{ refusals: ExtensionSignUpRow[]; warnings: ExtensionSignUpRow[] }> {
  const entries = artifactPackages(parsed);
  const bodies = (entries.length > 0
    ? entries.map(({ index, id, body }) => ({ id: id as string | undefined, body, at: `packages[${index}].manifest.` }))
    : [{
      id: isRecord(parsed.manifest) && typeof parsed.manifest.id === 'string' ? parsed.manifest.id : undefined,
      body: parsed,
      at: '',
    }]).filter(({ body }) => Array.isArray(body.objectExtensions) && body.objectExtensions.length > 0);
  if (bodies.length === 0) return { refusals: [], warnings: [] };

  const identity = await import('@objectstack/platform-objects/identity');
  const owners = new Map<string, ObjectOwnerDeclaration>();
  for (const definition of Object.values(identity) as unknown[]) {
    if (isRecord(definition) && typeof definition.name === 'string' && definition.managedBy === 'better-auth') {
      owners.set(definition.name, { packageId: IDENTITY_OWNER, definition });
    }
  }

  const verdicts = bodies.map(({ id, body, at }) => judgeExtensionSignUp({
    packageId: id,
    objectExtensions: body.objectExtensions,
    hooks: body.hooks,
    ownerOf: (name) => owners.get(name),
    checkValues: validateInsertValues,
    checkRules: evaluateValidationRules,
    at,
  }));
  return {
    refusals: verdicts.flatMap((v) => v.refusals.map(row)),
    warnings: verdicts.flatMap((v) => v.warnings.map(row)),
  };
}
