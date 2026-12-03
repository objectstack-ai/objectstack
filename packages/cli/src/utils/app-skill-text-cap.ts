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
 * The apps are the ones the boot registers skills under:
 *
 * - a stack with no `packages[]` is one app, under `artifactPackageId` of its
 *   manifest (`@objectstack/core`, the id every seam names a package by);
 * - an artifact's `packages[]` bodies are one app each, under the id the
 *   registry installs them by (`artifactPackages`);
 * - beside `packages[]`, only the top-level skills NO body declares are
 *   registered under the stack's own id — `@objectstack/metadata`'s
 *   `unclaimedTopLevel`, the answer the boot registers from, and never
 *   re-derived here. `composeStacks(…, { manifest: 'preserve' })` keeps every
 *   input's skills flattened at the top level when it cannot drop the
 *   flattened half, so counting the whole top level would sum different apps'
 *   skills into one total. The residual is summed with the body of the same id
 *   when one exists (the registry holds them as one package).
 *
 * Skills no package or manifest id owns belong to no app and are not judged,
 * as at the save door.
 */

import {
  PACKAGE_SKILL_TEXT_CAP,
  packageSkillTextCapMessage,
  packageSkillTextTotal,
  type PackageSkillTextSource,
} from '@objectstack/spec/ai';
import { artifactPackageId } from '@objectstack/core';
import { unclaimedTopLevel } from '@objectstack/metadata';
import { artifactPackages } from './artifact-packages.js';

/** One app over the cap, located. */
export interface AppSkillTextCapRefusalRow {
  /** The app's package id, as the registry installs it. */
  packageId: string;
  /** The app's total, in characters (`packageSkillTextTotal`). */
  total: number;
  /** The cap (`PACKAGE_SKILL_TEXT_CAP`). */
  cap: number;
  /** The refusal, in the shared sentence. */
  message: string;
}

const skillsOf = (body: Record<string, unknown>): PackageSkillTextSource[] =>
  Array.isArray(body.skills) ? (body.skills as PackageSkillTextSource[]) : [];

const asRec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** Each app's skills, keyed by the package id the boot registers them under. */
function appSkills(parsed: Record<string, unknown>): Map<string, PackageSkillTextSource[]> {
  const apps = new Map<string, PackageSkillTextSource[]>();
  const add = (id: string | undefined, skills: PackageSkillTextSource[]) => {
    if (id === undefined || skills.length === 0) return;
    apps.set(id, [...(apps.get(id) ?? []), ...skills]);
  };
  if (!Array.isArray(parsed.packages)) {
    const manifest = asRec(parsed.manifest);
    add(artifactPackageId(manifest ? { ...manifest, ...parsed } : parsed), skillsOf(parsed));
    return apps;
  }
  for (const { id, body } of artifactPackages(parsed)) add(id, skillsOf(body));
  const residual = unclaimedTopLevel(parsed);
  add(
    typeof residual?.ownerId === 'string' && residual.ownerId !== '' ? residual.ownerId : undefined,
    (residual?.items ?? []).filter((entry) => entry.type === 'skill').map((entry) => entry.item as PackageSkillTextSource),
  );
  return apps;
}

/**
 * Every app of this stack whose `ask` skill text exceeds the cap, under the id
 * the boot registers its skills by. `[]` for a stack every app of which is
 * within it.
 */
export function findAppSkillTextCapRefusals(parsed: Record<string, unknown>): AppSkillTextCapRefusalRow[] {
  const apps = appSkills(parsed);
  const rows: AppSkillTextCapRefusalRow[] = [];
  for (const [packageId, skills] of apps) {
    const total = packageSkillTextTotal(skills);
    if (total <= PACKAGE_SKILL_TEXT_CAP) continue;
    rows.push({
      packageId,
      total,
      cap: PACKAGE_SKILL_TEXT_CAP,
      message: packageSkillTextCapMessage(packageId, total),
    });
  }
  return rows;
}
