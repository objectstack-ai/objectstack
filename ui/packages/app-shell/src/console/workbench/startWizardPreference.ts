// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a person left the workbench's start wizard (objectstack#39874): kept in
 * this browser's `localStorage` under a key that carries the person, as Home's
 * other dismissible cards are (`connectAssistantCardGate.ts`), so on a shared
 * browser one person's choice does not decide the next person's.
 *
 * - `expanded`: they opened it from its collapsed card.
 * - `collapsed`: they closed it.
 * - `hidden`: they asked not to see it again. Honoured only while the
 *   environment holds a product app: an empty environment always shows it,
 *   since it is then the page's one way to add an app.
 * - no record: expanded while the environment has no product app, collapsed
 *   once it has one (an install collapses it).
 *
 * A storage that cannot be read answers "no record"; one that cannot be
 * written keeps the choice for this page only.
 */

export type StartWizardPreference = 'expanded' | 'collapsed' | 'hidden';

export type StartWizardStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PREFIX = 'os:workbench:start-wizard';

export function startWizardKey(userId: string): string {
  return `${PREFIX}:${userId}`;
}

/** The browser's `localStorage`, or `undefined` where reading it throws (a private window). */
export function startWizardStorage(): StartWizardStorage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function readStartWizardPreference(
  storage: StartWizardStorage | undefined,
  userId: string | null,
): StartWizardPreference | null {
  if (!storage || !userId) return null;
  try {
    const value = storage.getItem(startWizardKey(userId));
    return value === 'expanded' || value === 'collapsed' || value === 'hidden' ? value : null;
  } catch {
    return null;
  }
}

export function writeStartWizardPreference(
  storage: StartWizardStorage | undefined,
  userId: string | null,
  value: StartWizardPreference | null,
): void {
  if (!storage || !userId) return;
  try {
    if (value === null) storage.removeItem(startWizardKey(userId));
    else storage.setItem(startWizardKey(userId), value);
  } catch {
    // Not kept: the choice holds for this page only.
  }
}

/** What the wizard draws, from the environment and the person's record. */
export function startWizardFace(
  noProductApp: boolean,
  preference: StartWizardPreference | null,
): 'expanded' | 'collapsed' | null {
  if (preference === 'expanded') return 'expanded';
  if (preference === 'collapsed') return 'collapsed';
  if (preference === 'hidden') return noProductApp ? 'collapsed' : null;
  return noProductApp ? 'expanded' : 'collapsed';
}
