// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { isManifestPackageId } from '../kernel/address-grammar';
import { CUSTOMIZATION_PACKAGE_SUFFIX } from '../kernel/customization-package-suffix';
import { SettingsManifestSchema, SpecifierSchema, type SettingsManifest } from './settings-manifest.zod';

/**
 * The settings an app package declares (`manifest.settings`): one page of
 * switches and numbers that an administrator of each organization changes and
 * the package's own script bodies read with `ctx.settings.read()`.
 *
 * It is a strict part of {@link SettingsManifestSchema} (ADR-0007), not a
 * second form: the platform turns it into a settings manifest
 * ({@link appSettingsManifestOf}) when the package is registered, and the one
 * resolver, the one page and `sys_setting` serve it from there.
 *
 * What an author cannot write, the platform decides: the namespace comes from
 * the package id ({@link appSettingsNamespace}), every value belongs to the
 * organization, and the rights are the ones of every other settings page.
 */

const HISTORY = 'Declared closed from its first day: an unrecognized key is refused, never dropped.';

/** The setting key: also half of the variable an operator pins it with, so it has no `__` ({@link appSettingsNamespace}). */
const appSettingKey = () => z.string()
  .min(2)
  .max(128)
  .regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/, 'A setting key is lowercase words joined by single underscores, like `auto_close_days`.')
  .describe('Name of the setting, as `ctx.settings.read()` answers it');

const appSettingText = () => ({
  label: z.string().min(1).describe('Display label'),
  description: SpecifierSchema.shape.description,
});

const WHOLE_PAGE_GUIDANCE = {
  scope: 'The value of an app setting always belongs to the organization. Remove `scope`.',
  encrypted: 'An app setting is handed to the app\'s scripts, so it cannot hold a secret. Remove `encrypted`.',
  readPermission: 'The page opens to who may open Setup. Remove `readPermission`.',
  writePermission: 'The page is saved by who may save in Setup. Remove `writePermission`.',
};

const AppToggleSettingSchema = lazySchema(() => strictObject(
  { surface: 'this `toggle` setting of the app', history: HISTORY, guidance: WHOLE_PAGE_GUIDANCE },
  {
    type: z.literal('toggle'),
    key: appSettingKey(),
    ...appSettingText(),
    default: z.boolean().describe('The value while nobody has saved one'),
  },
));

const AppNumberSettingSchema = lazySchema(() => strictObject(
  { surface: 'this `number` setting of the app', history: HISTORY, guidance: WHOLE_PAGE_GUIDANCE },
  {
    type: z.literal('number'),
    key: appSettingKey(),
    ...appSettingText(),
    default: z.number().describe('The value while nobody has saved one'),
    min: z.number().optional().describe('Smallest value allowed'),
    max: z.number().optional().describe('Largest value allowed'),
    step: z.number().positive().optional().describe('Distance between two allowed values, counted from `min`, or from 0 without one'),
  },
));

/** One setting of an app: a switch (`toggle`) or a `number`. */
export const AppSettingSchema = lazySchema(() => z.discriminatedUnion('type', [
  AppToggleSettingSchema,
  AppNumberSettingSchema,
], {
  error: (issue) => (issue.code === 'invalid_union'
    ? 'An app setting is a `toggle` or a `number`. The other types of a platform settings page are not open to an app.'
    : undefined),
}).describe('One setting of an app: a switch or a number'));
export type AppSetting = z.input<typeof AppSettingSchema>;
/** Post-parse shape of {@link AppSetting} — defaults applied, transforms run (ADR-0122). */
export type AppSettingParsed = z.infer<typeof AppSettingSchema>;

/** Slack for a decimal `step`: `0.7 / 0.1` is not 7 in floating point. */
const GRID_TOLERANCE = 1e-9;

/** The limits of a number setting; `step` counts from `min`, or from 0 without one. */
export interface AppNumberLimits {
  min?: number;
  max?: number;
  step?: number;
}

/**
 * The allowed value nearest to `value`: inside `min` and `max` and on the grid
 * of `step`. Halfway between two, the lower one. `undefined` when the limits
 * allow no value at all.
 */
export function nearestAllowedAppNumber(value: number, { min, max, step }: AppNumberLimits): number | undefined {
  const inWindow = Math.min(Math.max(value, min ?? -Infinity), max ?? Infinity);
  if (step === undefined) return inWindow;
  const anchor = min ?? 0;
  const at = (k: number) => Number((anchor + k * step).toPrecision(15));
  const slack = GRID_TOLERANCE * Math.max(Math.abs(inWindow), Math.abs(anchor), step);
  const inside = (n: number) => n >= (min ?? -Infinity) - slack && n <= (max ?? Infinity) + slack;
  const below = Math.floor((inWindow - anchor) / step + GRID_TOLERANCE);
  const candidates = [at(below), at(below + 1)].filter(inside);
  if (candidates.length === 0) return undefined;
  if (Math.abs(candidates[0] - inWindow) <= slack) return candidates[0];
  return candidates.length === 2 && candidates[1] - inWindow < inWindow - candidates[0] - slack
    ? candidates[1]
    : candidates[0];
}

/** Is `value` one that the limits allow? */
export function isAllowedAppNumber(value: number, limits: AppNumberLimits): boolean {
  const nearest = nearestAllowedAppNumber(value, limits);
  return nearest !== undefined
    && Math.abs(nearest - value) <= GRID_TOLERANCE * Math.max(Math.abs(value), Math.abs(limits.min ?? 0), limits.step ?? 0);
}

/**
 * The `settings` of a package manifest: one page, in the order written.
 *
 * @example
 * ```ts
 * export const helpDeskSettings = defineAppSettings({
 *   label: 'Help Desk',
 *   specifiers: [
 *     { type: 'toggle', key: 'auto_close', label: 'Close solved tickets by themselves', default: false },
 *     { type: 'number', key: 'auto_close_days', label: 'Days until a solved ticket closes', default: 7, min: 1, max: 90, step: 1 },
 *   ],
 * });
 * ```
 */
export const AppSettingsSchema = lazySchema(() => strictObject(
  {
    surface: 'the `settings` of this app',
    history: HISTORY,
    guidance: {
      ...WHOLE_PAGE_GUIDANCE,
      namespace: 'The platform makes the namespace from the package id. Remove `namespace`.',
      category: 'The platform places the page. Remove `category`.',
      order: 'The platform places the page. Remove `order`.',
    },
  },
  {
    label: z.string().min(1).describe('Title of the page'),
    description: SettingsManifestSchema.shape.description,
    icon: SettingsManifestSchema.shape.icon,
    specifiers: z.array(AppSettingSchema).min(1).describe('The settings, in the order the page shows them'),
  },
).superRefine((settings, ctx) => {
  const seen = new Set<string>();
  settings.specifiers.forEach((spec, index) => {
    const refuse = (key: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: ['specifiers', index, key], message });
    if (seen.has(spec.key)) refuse('key', `The setting '${spec.key}' is declared twice.`);
    seen.add(spec.key);
    if (spec.type !== 'number') return;
    if (spec.min !== undefined && spec.max !== undefined && spec.min > spec.max) {
      refuse('min', '`min` must not be larger than `max`.');
    } else if (!isAllowedAppNumber(spec.default, spec)) {
      refuse('default', `The default ${spec.default} is not a value that \`min\`, \`max\` and \`step\` allow.`);
    }
  });
}).describe('The settings page of an app: switches and numbers, one value for each organization'));
export type AppSettings = z.input<typeof AppSettingsSchema>;
/** Post-parse shape of {@link AppSettings} — defaults applied, transforms run (ADR-0122). */
export type AppSettingsParsed = z.infer<typeof AppSettingsSchema>;

/** Type-safe factory for the `settings` of a package manifest. */
export function defineAppSettings(config: z.input<typeof AppSettingsSchema>): AppSettingsParsed {
  return AppSettingsSchema.parse(config);
}

/** What every namespace of an app's settings starts with. No other settings manifest may use it. */
export const APP_SETTINGS_NAMESPACE_PREFIX = 'app_';

/** The longest namespace a saved value can carry (`sys_setting.namespace`). */
export const APP_SETTINGS_NAMESPACE_MAX_LENGTH = 64;

/**
 * The settings namespace of a package, made from its id: `app_`, the id with
 * `-` as `__` and `.` as `_`, and a closing `_`.
 *
 * Two ids never give one namespace: a dot is always followed by a letter or a
 * digit, so a run of underscores can be read back. The closing `_` keeps the
 * variables apart too (`OS_<NAMESPACE>_<KEY>`): it puts `__` before the key,
 * and a key has none. Without it, `crm_days` of `com.example` and `days` of
 * `com.example.crm` would be one variable.
 */
export function appSettingsNamespace(packageId: string): string {
  return `${APP_SETTINGS_NAMESPACE_PREFIX}${packageId.replace(/-/g, '__').replace(/\./g, '_')}_`;
}

/**
 * The settings manifest the platform registers for a package: what its author
 * declared, under its own namespace, one value for each organization, with the
 * rights of every settings page.
 */
export function appSettingsManifestOf(packageId: string, settings: AppSettingsParsed): SettingsManifest {
  return {
    namespace: appSettingsNamespace(packageId),
    scope: 'tenant',
    readPermission: 'setup.access',
    writePermission: 'setup.write',
    category: 'Apps',
    label: settings.label,
    ...(settings.description !== undefined ? { description: settings.description } : {}),
    ...(settings.icon !== undefined ? { icon: settings.icon } : {}),
    specifiers: settings.specifiers.map((spec) => ({ ...spec })),
  } as SettingsManifest;
}

/** One reason a package cannot carry its `settings`, with the place inside them. */
export interface AppSettingsFinding {
  path: PropertyKey[];
  message: string;
}

/**
 * Why a package of this id cannot carry `settings`; empty when it can. The part
 * no schema of the settings alone can judge.
 */
export function appSettingsIdFindings(packageId: unknown): AppSettingsFinding[] {
  if (typeof packageId !== 'string') return [];
  // The namespace is made from the id, and is its own only under this grammar.
  if (!isManifestPackageId(packageId)) {
    return [{ path: [], message: 'The id of a package with `settings` must follow the grammar for package ids.' }];
  }
  const findings: AppSettingsFinding[] = [];
  if (packageId.endsWith(CUSTOMIZATION_PACKAGE_SUFFIX)) {
    findings.push({ path: [], message: 'A customization package cannot declare `settings`. Declare them in the app.' });
  }
  const over = appSettingsNamespace(packageId).length - APP_SETTINGS_NAMESPACE_MAX_LENGTH;
  if (over > 0) {
    findings.push({
      path: [],
      message: `The package id '${packageId}' is ${over} character(s) too long for a package with \`settings\`, `
        + 'whose saved values carry it. Shorten the id; a hyphen counts twice.',
    });
  }
  return findings;
}

/**
 * Every reason a package cannot carry the `settings` it declares; empty when it
 * can, or declares none. The engine asks it as it registers a package, so an
 * install and a start refuse what `defineStack` refuses.
 */
export function appSettingsFindings(packageId: unknown, settings: unknown): AppSettingsFinding[] {
  if (settings === undefined) return [];
  const parsed = AppSettingsSchema.safeParse(settings);
  return [
    ...appSettingsIdFindings(packageId),
    ...(parsed.success ? [] : parsed.error.issues.map((issue) => ({ path: [...issue.path], message: issue.message }))),
  ];
}
