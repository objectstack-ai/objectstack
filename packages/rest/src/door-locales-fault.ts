// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { logWarn } from './log.js';

/** The i18n services already reported. Weak: an entry lives no longer than its service. */
const told = new WeakSet<object>();

/**
 * Says that the i18n service could not list its locales, so the public form
 * door words its own refusals in the visitor's tag as sent instead of the
 * nearest locale the deployment holds. The refusal is still answered, so
 * without this line nothing says why it came out in the wrong language.
 *
 * `warn`: a functional degradation. Once per service instance: the door asks on
 * EVERY anonymous submission, refused or not. The line carries the service's
 * error and nothing of the request: no tag, no header, no submitted value.
 */
export function warnDoorLocalesUnreadable(i18n: object, error: unknown): void {
    if (told.has(i18n)) return;
    told.add(i18n);
    logWarn(
        '[REST] Public form door could not read the i18n service\'s locales, so its refusals are asked for in the '
            + 'visitor\'s language as sent. Reported once for this service:',
        error,
    );
}
