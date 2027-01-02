// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/app-settings-reader
 *
 * The values of the settings an app package declares (`manifest.settings`,
 * `system/app-settings.zod.ts`), as one organization set them. The kernel's
 * `settings` service implements it; the script sandbox reads it for
 * `ctx.settings.read()`.
 *
 * ⛔ Every value goes to a script as it is. A later setting type that holds a
 * secret must not be served here: it needs a reader of its own.
 */

/** Whose values a read answers. Both are stamped by the host; neither is ever an input of a script. */
export interface AppSettingsQuery {
  /** The package whose declaration is read. */
  packageId: string;
  /**
   * The organization whose values are read. Absent, the read is answered only
   * where the deployment has one logical tenant, and refused otherwise.
   */
  organizationId?: string;
}

export interface IAppSettingsReader {
  /**
   * One value for each setting the package declares: what the organization
   * saved, or the variable an operator set, or the declared default. A saved
   * value that the declaration no longer admits is answered as an admitted one.
   *
   * Rejects `RESOURCE_NOT_FOUND` / 404 when the package declares no settings,
   * and `VALIDATION_ERROR` / 400 when no organization is named where one is
   * needed.
   */
  readAppSettings(query: AppSettingsQuery): Promise<Record<string, boolean | number>>;
}
