// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The services an installed app requires and this server does not run
 * (objectstack#48202), read from the `advisories` of an install-local answer:
 * the elements whose `rule` is {@link MISSING_CAPABILITY_RULE}. The door
 * decides which they are and which edition has each, and says where someone
 * else hosts the environment, who can turn on each; ⛔ nothing here does.
 */

/** The door's rule id (`marketplace-install-local-missing-capabilities.ts`, `@objectstack/cloud-connection`). */
export const MISSING_CAPABILITY_RULE = 'required-capability-not-running';

export interface MissingCapabilities {
  /** Those the server turns on by itself at its next start. */
  restart: string[];
  /** Those whoever runs the server can turn on. */
  turnOn: string[];
  /** Those this edition does not have. */
  notInEdition: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What `answer` (an install answer) says is missing; `undefined` for nothing. */
export function missingCapabilitiesOf(answer: unknown): MissingCapabilities | undefined {
  const advisories = isRecord(answer) && Array.isArray(answer.advisories) ? answer.advisories : [];
  const out: MissingCapabilities = { restart: [], turnOn: [], notInEdition: [] };
  for (const advisory of advisories) {
    if (!isRecord(advisory) || advisory.rule !== MISSING_CAPABILITY_RULE || !Array.isArray(advisory.capabilities)) continue;
    for (const entry of advisory.capabilities) {
      if (!isRecord(entry) || typeof entry.capability !== 'string') continue;
      (entry.atRestart === true ? out.restart : advisory.hosted === true || entry.edition === 'open' ? out.turnOn : out.notInEdition).push(entry.capability);
    }
  }
  return out.restart.length + out.turnOn.length + out.notInEdition.length > 0 ? out : undefined;
}
