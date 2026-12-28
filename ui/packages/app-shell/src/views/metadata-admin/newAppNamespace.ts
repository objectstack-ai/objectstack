// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The namespace the two create dialogs (`PackageFormDialog`,
 * `NewBlankAppDialog`) propose for a new package (objectstack#46286). It
 * prefixes every object name, formula and API path of the package and cannot
 * be changed later, so it is short and taken from the app's name:
 *
 * | Name | Namespace |
 * |:--|:--|
 * | Chinese: each character's pinyin initial | `维保复测` → `wbfc` |
 * | one word, or one Chinese character: the word | `CRM` → `crm` |
 * | several words: each one's initial | `Equipment Maintenance Management` → `emm` |
 * | both: each character and each word gives one | `维保复测 B` → `wbfcb` |
 *
 * A number stays as written (`CRM 2` → `crm2`).
 *
 * A proposal is always one the install door accepts and one that can be
 * customized later: at most {@link MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH}
 * characters (a longer one has no `.custom` pair, objectstack#46228), not
 * reserved by the platform and not a literal of the address grammar.
 *
 * ⛔ Proposals only. `deriveNamespaceFromPackageId` keeps its own answer: the
 * install, copy and marketplace doors read it for a package that declares no
 * namespace, and the dialogs always declare one.
 */

import { NAMESPACE_PATTERN, deriveNamespaceFromPackageId } from '@objectstack/spec/browser-safe';
import {
  MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH,
  PLATFORM_RESERVED_NAMESPACES,
  validateNamespaceNotAddressLiteral,
} from '@objectstack/spec/kernel';
import { fetchListedPackageSummaries } from '../studio-design/packageSummaryRead.js';
import { romanizeHanByCharacter } from './romanizeHan.js';

const MAX_LENGTH = MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH;

/** What a proposal ends in when its own text is no namespace, as the scaffolder's does (`system` → `system_app`). */
const LAST_RESORT_SUFFIX = '_app';

function isProposable(namespace: string): boolean {
  return (
    NAMESPACE_PATTERN.test(namespace) &&
    namespace.length <= MAX_LENGTH &&
    !PLATFORM_RESERVED_NAMESPACES.has(namespace) &&
    validateNamespaceNotAddressLiteral(namespace) === null
  );
}

/** `text` within `max` characters, with no underscore at the end. */
function cut(text: string, max: number): string {
  return text.slice(0, max).replace(/_+$/, '');
}

/** `text` within the limit: cut at the end of a word when what is left is a namespace, else inside one. */
function fit(text: string): string {
  if (text.length <= MAX_LENGTH) return text;
  const words = text.slice(0, MAX_LENGTH + 1).replace(/_+[^_]*$/, '');
  return isProposable(words) ? words : cut(text, MAX_LENGTH);
}

/** The first of `texts` that fits as a namespace, else the first with the suffix; `null` when all are empty. */
function firstProposable(texts: readonly string[]): string | null {
  const spelled = texts.filter(Boolean);
  const proposable = spelled.map(fit).find(isProposable);
  if (proposable) return proposable;
  return spelled.length > 0 ? `${cut(spelled[0], MAX_LENGTH - LAST_RESORT_SUFFIX.length)}${LAST_RESORT_SUFFIX}` : null;
}

/** The initials of `name`, or its one word whole. Empty when nothing in it can be spelled. */
function initialsOf(name: string): string {
  const parts =
    romanizeHanByCharacter(name)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f'\u2019]/g, '')
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? [];
  const isWord = (part: string): boolean => /[a-z]/.test(part);
  const oneWord = parts.filter(isWord).length === 1;
  return parts
    .map((part) => (isWord(part) && !oneWord ? part.replace(/^[0-9]+/, '').charAt(0) : part))
    .join('')
    .replace(/^[^a-z]+/, '');
}

/** The namespace a package id suggests: its last segment, within the limits every proposal keeps. */
export function proposeNamespaceFromId(packageId: string): string | null {
  return firstProposable([deriveNamespaceFromPackageId(packageId) ?? '']);
}

/**
 * The namespace an app's name suggests, or `null` when the name spells none.
 * `packageId` is the id the same name derived: its last segment stands in when
 * the initials are no namespace (one character, or a word the platform keeps).
 */
export function proposeNamespace(name: string, packageId: string): string | null {
  return firstProposable([initialsOf(name), deriveNamespaceFromPackageId(packageId) ?? '']);
}

/** `namespace`, or the first of `namespace2`, `namespace3`, … that is not in `taken`. */
export function freeNamespace(namespace: string, taken: ReadonlySet<string>): string {
  let free = namespace;
  for (let n = 2; taken.has(free); n += 1) {
    const number = String(n);
    free = `${cut(namespace, MAX_LENGTH - number.length)}${number}`;
  }
  return free;
}

/**
 * The namespaces the environment's packages hold, kernel packages included.
 * Empty when the list cannot be read: the proposal then carries no number, and
 * the server refuses a taken one as it refuses any (`422 NAMESPACE_CONFLICT`).
 */
export async function readTakenNamespaces(): Promise<ReadonlySet<string>> {
  try {
    const packages = await fetchListedPackageSummaries();
    return new Set([...packages.values()].flatMap(({ manifest }) => manifest.namespace || []));
  } catch {
    return new Set();
  }
}
