// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The note `os g object` prints after it writes an object: which permission
 * set must grant the new object before anyone but an administrator opens it.
 *
 * ## Why a note, and not an edit
 *
 * A new object is granted by nothing. The project's members open an object
 * only through a permission set that names it, and a set every member holds
 * (`isDefault: true`, bound to every signed-in member when the app boots) is
 * how a project scaffolded by `npm create objectstack` grants its own objects.
 * So the object is unusable for members until a set names it.
 *
 * `os g` never edits a file the author owns: not the config, not an app's
 * navigation (it prints the entry instead), and not a permission set. A
 * permission set is a security decision — which objects every member may read
 * and write — so the command says what is missing and prints the entry to
 * add, and the author decides.
 *
 * ## What it names
 *
 *  - a set already granting the object (by name, or through a `'*'`
 *    wildcard): nothing is printed;
 *  - the stack's `isDefault` sets: the entry to add to them;
 *  - otherwise the stack's other sets, to pick from;
 *  - no set at all: the command that writes one.
 *
 * The entry is the `os g permission` scaffold's grant — read, create and edit,
 * no delete, `readScope: 'own'` — because the `os g object` scaffold declares
 * `sharingModel: 'private'`, and a read grant with no depth on a private object
 * is what `security-private-no-readscope` reports.
 *
 * Pure halves ({@link objectPermissionNote}) and one printing half
 * ({@link reportObjectPermissionNote}), like `generate-locale-hint.ts`.
 */

import chalk from 'chalk';
import { CLI_ALIAS, printWarning } from './format.js';
import { authoringRuleUnionStack } from './stack-collections.js';

/** The note's text, uncoloured: a headline, the lines under it, and the entry to add (if any). */
export interface ObjectPermissionNote {
  headline: string;
  lines: string[];
  entry?: string;
}

interface DeclaredSet {
  name: string;
  isDefault: boolean;
  objects: string[];
}

/** The permission sets a loaded stack declares, by name, with what each names. */
function declaredSets(config: unknown): DeclaredSet[] {
  if (!config || typeof config !== 'object') return [];
  const stack = authoringRuleUnionStack(config as Record<string, unknown>) as Record<string, unknown>;
  const collection = stack.permissions;
  const items = Array.isArray(collection)
    ? collection
    : collection && typeof collection === 'object' ? Object.values(collection as Record<string, unknown>) : [];
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const set = item as { name?: unknown; isDefault?: unknown; objects?: unknown };
    if (typeof set.name !== 'string' || set.name.length === 0) return [];
    const objects = set.objects && typeof set.objects === 'object' ? Object.keys(set.objects as object) : [];
    return [{ name: set.name, isDefault: set.isDefault === true, objects }];
  });
}

/** `'a', 'b' and 'c'`. */
function listed(names: readonly string[]): string {
  const quoted = names.map((n) => `'${n}'`);
  return quoted.length <= 1 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

/**
 * The note for an object just written, or `undefined` when a set the stack
 * declares already grants it. Pure: it prints nothing.
 *
 * @param objectName the object's machine name, as the scaffold wrote it
 * @param config     the project's loaded config, with the scaffold in place;
 *                   `undefined` when it did not load
 * @param syncable   the id of the syncable package the object went into
 */
export function objectPermissionNote(objectName: string, config: unknown, syncable?: string): ObjectPermissionNote | undefined {
  const sets = declaredSets(config);
  if (sets.some((s) => s.objects.includes(objectName) || s.objects.includes('*'))) return undefined;

  const headline = `No permission set grants ${objectName} yet: only an administrator can open it`;
  const entry = `${objectName}: { allowRead: true, allowCreate: true, allowEdit: true, readScope: 'own' },`;
  const memberSets = sets.filter((s) => s.isDefault).map((s) => s.name);
  if (memberSets.length > 0) {
    const which = memberSets.length === 1 ? `set ${listed(memberSets)}` : `one of the sets ${listed(memberSets)}`;
    return {
      headline,
      lines: [
        syncable
          ? `Every member holds ${which} once an administrator accepts it in Setup (\`isDefault: true\`). Add this entry to its \`objects\``
          : `Every signed-in member holds ${which} (\`isDefault: true\`). Add this entry to its \`objects\``,
        `(\`${CLI_ALIAS} g\` never edits a permission set):`,
      ],
      entry,
    };
  }
  if (sets.length > 0) {
    return {
      headline,
      lines: [
        `Add this entry to the \`objects\` of the set that should grant it, ${sets.length === 1 ? '' : 'one of '}${listed(sets.map((s) => s.name))}`,
        `(\`${CLI_ALIAS} g\` never edits a permission set):`,
      ],
      entry,
    };
  }
  return {
    headline,
    lines: [
      `This stack declares no permission set. \`${CLI_ALIAS} g permission NAME --object ${objectName}${syncable ? ` --package ${syncable}` : ''}\` writes one`,
      'that grants it; an administrator then grants that set in Setup, or mark it `isDefault: true` ' + (syncable ? 'to propose it for every member.' : 'for every member.'),
    ],
  };
}

/** Print {@link objectPermissionNote}'s note, when there is one. */
export function reportObjectPermissionNote(objectName: string, config: unknown, syncable?: string): void {
  const note = objectPermissionNote(objectName, config, syncable);
  if (!note) return;
  printWarning(note.headline);
  for (const line of note.lines) console.log(chalk.dim(`    ${line}`));
  if (note.entry) console.log(chalk.white(`      ${note.entry}`));
  console.log('');
}
