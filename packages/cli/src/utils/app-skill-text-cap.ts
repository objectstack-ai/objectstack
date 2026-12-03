// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os validate`'s and `os build`'s half of the app skill text cap (cloud
 * ADR-0118 D5): an app (package) whose skills on the `ask` surface add up to
 * more than `PACKAGE_SKILL_TEXT_CAP` characters fails the command, and the
 * message names the app, its total and the cap.
 *
 * ## One measure, not a second rule
 *
 * The cap, the measure of one skill and the sentence are `@objectstack/spec`'s
 * (`PACKAGE_SKILL_TEXT_CAP`, `packageSkillTextTotal`,
 * `packageSkillTextCapMessage`) — the same exports the metadata save door and
 * Studio's Skills page read, and the measure the hosted `ask` runtime counts.
 * What this module owns is the WALK: which skills belong to which app.
 *
 * ## The walk
 *
 * An artifact's `packages[]` bodies are one app each, under the id the
 * registry installs them by (`artifactPackages`). The stack's own top-level
 * `skills` are the stack's app, under its `manifest.id`. A stack with no
 * `packages[]` is that one app.
 */

import {
  PACKAGE_SKILL_TEXT_CAP,
  packageSkillTextCapMessage,
  packageSkillTextTotal,
  type PackageSkillTextSource,
} from '@objectstack/spec/ai';
import { artifactPackages } from './artifact-packages.js';

/** One app over the cap, located. */
export interface AppSkillTextCapRefusalRow {
  /** The app's package id, as the registry installs it. */
  packageId: string;
  /** The ADR-0112 code the save door refuses the same app with. */
  code: 'INVALID_METADATA';
  /** The app's total, in characters (`packageSkillTextTotal`). */
  total: number;
  /** The cap (`PACKAGE_SKILL_TEXT_CAP`). */
  cap: number;
  /** The refusal, in the shared sentence. */
  message: string;
}

const skillsOf = (body: Record<string, unknown>): PackageSkillTextSource[] =>
  Array.isArray(body.skills) ? (body.skills as PackageSkillTextSource[]) : [];

const stackAppId = (parsed: Record<string, unknown>): string => {
  const manifest = parsed.manifest as { id?: unknown; name?: unknown } | undefined;
  if (typeof manifest?.id === 'string' && manifest.id !== '') return manifest.id;
  if (typeof manifest?.name === 'string' && manifest.name !== '') return manifest.name;
  return 'this stack';
};

/**
 * Every app of this stack whose `ask` skill text exceeds the cap. `[]` for a
 * stack every app of which is within it.
 */
export function findAppSkillTextCapRefusals(parsed: Record<string, unknown>): AppSkillTextCapRefusalRow[] {
  const apps: Array<{ packageId: string; skills: PackageSkillTextSource[] }> = [
    { packageId: stackAppId(parsed), skills: skillsOf(parsed) },
    ...artifactPackages(parsed).map(({ id, body }) => ({ packageId: id, skills: skillsOf(body) })),
  ];
  const rows: AppSkillTextCapRefusalRow[] = [];
  for (const { packageId, skills } of apps) {
    const total = packageSkillTextTotal(skills);
    if (total <= PACKAGE_SKILL_TEXT_CAP) continue;
    rows.push({
      packageId,
      code: 'INVALID_METADATA',
      total,
      cap: PACKAGE_SKILL_TEXT_CAP,
      message: packageSkillTextCapMessage(packageId, total),
    });
  }
  return rows;
}
