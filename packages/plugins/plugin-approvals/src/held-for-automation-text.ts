// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sentence an app's automation is refused with while the outcome of an
 * approval is still to land on the document (`app-automation-hold.ts`), in the
 * writer's locale, from the plugin's own catalog (`translations/messages.ts`).
 *
 * A person reads it where a button runs the automation, so it says what the
 * record lock's own sentence does not: that the write can be made again once
 * the approval has taken effect. It names the object by its label and nothing
 * else of the record.
 */

import { interpolate } from './approval-notification-text.js';
import { openingRefusalPack } from './approval-opening-refusal.js';

/** The sentence for a document whose object is labelled `objectLabel`, in `locale`. */
export function heldForAutomationText(objectLabel: string | undefined, locale: string | undefined): string {
  const pack = openingRefusalPack(locale);
  return objectLabel
    ? interpolate(pack.approvalHeldForAutomation, { object: objectLabel })
    : pack.approvalHeldForAutomationUnlabeled;
}
