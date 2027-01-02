// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx.settings.read` (capability `settings.read`): the settings the body's own
 * package declares (`manifest.settings`), one value for each declared key. It
 * only reads.
 *
 * Neither the package nor the organization is an input. The package is the one
 * that shipped the body, so a script never reads another package's settings; a
 * customized action reads those of the app whose action it replaces, and any
 * other body that no package shipped has none. The organization is the one the host
 * resolved: the record's own in a hook, the caller's in an action, the declared
 * one in a job. The `settings` service reads in it elevated, so a member who
 * cannot open Setup is still answered.
 */

import type { IAppSettingsReader } from '@objectstack/spec/contracts';
import { doorError, kernelService, refuseWhereReadCannotBeAwaited, type ReadingDoorPlace } from './body-doors.js';

const DOOR = 'ctx.settings.read';

/** What the body runner hands {@link buildSettingsDoor} for one invocation. */
export interface SettingsDoorOptions extends ReadingDoorPlace {
  /** Kernel service lookup, read at call time; `undefined` when the runner was built without one. */
  getService?: (name: string) => unknown;
  /** The package that shipped the body, or whose action it customizes; `undefined` for a body with neither. */
  packageId: string | undefined;
  /** The organization whose values are read, as the host resolved it; `undefined` when the call has none. */
  organizationId: string | undefined;
}

/** The host seam installed on the body's `ctx`. */
export interface SettingsDoor {
  read(input?: unknown): Promise<Record<string, boolean | number>>;
}

/** Build the settings door for one body invocation. */
export function buildSettingsDoor(opts: SettingsDoorOptions): SettingsDoor {
  return {
    async read(input) {
      if (input !== undefined && input !== null) {
        throw doorError('VALIDATION_ERROR', `${DOOR} takes no argument: it answers every setting of this app, by key.`);
      }
      if (opts.packageId === undefined) {
        throw doorError(
          'VALIDATION_ERROR',
          `${DOOR}: this script belongs to no installed app, so there are no settings to read.`,
        );
      }
      refuseWhereReadCannotBeAwaited(DOOR, { reads: 'the settings', answer: 'the settings' }, opts);
      const service = kernelService<IAppSettingsReader>(opts.getService, 'settings');
      if (!service || typeof service.readAppSettings !== 'function') {
        throw doorError('NOT_IMPLEMENTED', `${DOOR}: this deployment has no settings service.`);
      }
      return service.readAppSettings({
        packageId: opts.packageId,
        ...(opts.organizationId !== undefined ? { organizationId: opts.organizationId } : {}),
      });
    },
  };
}
