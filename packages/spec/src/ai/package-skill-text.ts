// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app skill text cap: how much skill text one app (package) may put in
 * front of the `ask` agent, and the one measure every reader counts it with.
 *
 * The hosted `ask` runtime composes every skill an app binds on the `ask`
 * surface into its system prompt, one section per skill, and caps the sum per
 * app (cloud ADR-0118 D5; the value is cloud's `PACKAGE_SKILL_TEXT_CAP`). Four
 * readers judge the same sum — `os validate` / `os build`, the metadata save
 * door, Studio's Skills page and the cloud runtime — so the cap and the
 * measure are declared HERE, once, and each reader calls them. A second copy
 * of the measure is how an app passes `os validate` and still reads over in
 * Studio.
 *
 * ## The measure
 *
 * One skill counts as the length of its composed prompt section, the string
 * cloud's `SkillRegistry.composeSkillSection` builds: the lines
 *
 * ```text
 * \n### {label} ({name})
 * {description}
 * {instructions}
 * Tools: {tools joined by ", "}
 * ```
 *
 * joined with `\n`, an absent or empty line left out. It is a pure function of
 * `SkillSchema` fields, so build time, save time and Studio count the
 * characters the runtime counts for the same skills.
 *
 * ⚠️ Two bounds, stated rather than hidden, both keeping the doors' total at or
 * above the runtime's, so a total these doors accept is one the runtime
 * accepts too:
 *
 * - the runtime measures a skill after narrowing its `tools` to the `ask`
 *   allow-set, while build and save time see the DECLARED `tools`, so the
 *   `Tools:` line here is never shorter than the runtime's;
 * - the doors count every active skill unconditionally: `triggerConditions`
 *   (cloud-runtime routing on client context) are not evaluated here.
 *
 * ## What counts
 *
 * An ACTIVE skill whose `surface` is `ask` or `both` — and an active skill
 * with no `surface`, which `SkillSchema` defaults to `ask`. A `build` skill
 * never reaches the `ask` agent and counts nothing; neither does a skill with
 * `active: false`, which the cloud skill registry drops before any prompt is
 * composed (`SkillSchema.active`). Skills bound to no package belong to no app
 * and are not summed.
 *
 * This module measures; it refuses nothing. The refusals are the doors'.
 */

/** The most skill text, in characters, one app may bind on the `ask` surface. */
export const PACKAGE_SKILL_TEXT_CAP = 8_000;

/** The skill `surface` values whose text the `ask` agent reads. */
export const PACKAGE_SKILL_TEXT_SURFACES = ['ask', 'both'] as const;

/**
 * The fields of a skill the measure reads. Loose on purpose: a door measures
 * a stored row or an authored body before or without a parse, so every field
 * is read defensively and a non-string value counts as absent.
 */
export interface PackageSkillTextSource {
  readonly name?: unknown;
  readonly label?: unknown;
  readonly description?: unknown;
  readonly instructions?: unknown;
  readonly tools?: unknown;
  readonly surface?: unknown;
  readonly active?: unknown;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The prompt section the `ask` runtime composes for one skill — the string
 * whose length is the skill's share of its app's total.
 */
export function composeSkillSection(skill: PackageSkillTextSource): string {
  const lines = [`\n### ${text(skill.label)} (${text(skill.name)})`];
  const description = text(skill.description);
  if (description !== '') lines.push(description);
  const instructions = text(skill.instructions);
  if (instructions !== '') lines.push(instructions);
  const tools = Array.isArray(skill.tools) ? skill.tools.filter((t): t is string => typeof t === 'string') : [];
  if (tools.length > 0) lines.push(`Tools: ${tools.join(', ')}`);
  return lines.join('\n');
}

/**
 * Whether a skill's text counts toward its app's total: it is not
 * `active: false`, and its `surface` is `ask` or `both`, or it has none (the
 * schema default is `ask`).
 */
export function countsTowardPackageSkillText(skill: PackageSkillTextSource): boolean {
  if (skill.active === false) return false;
  const surface = skill.surface ?? 'ask';
  return (PACKAGE_SKILL_TEXT_SURFACES as readonly unknown[]).includes(surface);
}

/** One skill's share of its app's total: 0 for a skill that does not count. */
export function packageSkillTextLength(skill: PackageSkillTextSource): number {
  return countsTowardPackageSkillText(skill) ? composeSkillSection(skill).length : 0;
}

/** The total of one app's skills: the sum of {@link packageSkillTextLength}. */
export function packageSkillTextTotal(skills: Iterable<PackageSkillTextSource>): number {
  let total = 0;
  for (const skill of skills) total += packageSkillTextLength(skill);
  return total;
}

/** A count as every door prints it: `8,520`. */
export function formatPackageSkillTextCount(count: number): string {
  return count.toLocaleString('en-US');
}

/**
 * The sentence every door refuses an over-cap app with, so the build, the
 * save door and their tests word the same fact the same way: the app, its
 * total, the cap, and the ways out.
 */
export function packageSkillTextCapMessage(packageId: string, total: number): string {
  return `App "${packageId}" binds ${formatPackageSkillTextCount(total)} characters of skill text on the ask surface; `
    + `the cap is ${formatPackageSkillTextCount(PACKAGE_SKILL_TEXT_CAP)} (${formatPackageSkillTextCount(total)} / `
    + `${formatPackageSkillTextCount(PACKAGE_SKILL_TEXT_CAP)}). Each active skill whose surface is 'ask' or 'both' (or unset) `
    + 'counts its heading, description, instructions and Tools line. Shorten those skills\' description or '
    + 'instructions, drop tools they do not need, set surface: \'build\' on a skill the ask agent does not need, '
    + 'or set active: false on a skill the app does not need.';
}
