// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { FieldNameKeySchema } from '../data/field-name-key';

/** What a refused key is answered with, in place of zod's "Invalid key in record". */
const FIELD_NAME_REFUSED =
  'A `handlerReads` key is the bare name of a field of the action\'s object, in lowercase snake_case: write '
  + '`last_stocktake`, not `warehouse.last_stocktake`.';

/**
 * `ActionSchema.handlerReads` — the fields of the action's object that its
 * handler names, that a permission set hides, and whose author has checked
 * that the handler's answer shows nothing of them (#47065).
 *
 * A handler runs as the system: it reads every field, and what it returns is
 * its author's decision (ADR-0106, amendment "an action's handler"). The build
 * cannot tell what the answer carries, so it warns
 * (`security-action-handler-reads-hidden-field`), and this map is where the
 * author writes down that the question was answered, field by field and with
 * the reason:
 *
 *   handlerReads: {
 *     last_stocktake: 'The posting routine keeps it. The answer does not name it.',
 *   }
 *
 * ## What it changes, and what it never does
 *
 * - It settles that one warning for this action and this field, whichever
 *   permission set hides the field. A hidden field with no entry still warns.
 * - An entry that settles no warning is itself reported
 *   (`security-action-handler-reads-unmatched`), so a mark does not outlive
 *   what it was written for.
 * - It is the author's word for the whole handler, code it shares with other
 *   actions included. A later change of the handler is not checked again.
 * - It grants nothing and hides nothing. The runtime does not read it.
 * - It names a hidden field, so it is served with the handler's source, to
 *   callers who may author metadata, and to nobody else
 *   (`handler-source-read.ts`, `@objectstack/metadata-core`).
 *
 * Lives in its own module beside `action.zod.ts`, which is past the size this
 * repository lets a new concern grow into.
 */
export const ActionHandlerReadsSchema = z.record(
  FieldNameKeySchema,
  z.string()
    .max(500)
    .regex(/\S/, {
      message: 'A `handlerReads` entry says why the handler\'s answer shows nothing of the field, and this reason is blank. '
        + 'Write what the answer carries in its place, such as "The answer is a yes or no.", or drop the entry.',
    }),
  { error: (issue) => (issue.code === 'invalid_key' ? FIELD_NAME_REFUSED : undefined) },
);
export type ActionHandlerReads = z.infer<typeof ActionHandlerReadsSchema>;

/** The key's describe, read by authors and agents from the JSON Schema. */
export const ACTION_HANDLER_READS_DESCRIBE =
  'Hidden fields the handler was checked for: field name to the reason the handler\'s answer shows nothing of it. Each '
  + 'entry settles the build warning `security-action-handler-reads-hidden-field` for this action and that field, '
  + 'whichever permission set hides it; an entry that settles no warning is reported as '
  + '`security-action-handler-reads-unmatched`. Write one only after reading what the whole handler returns, shared code included: a later change of the handler is not checked again. A note for the '
  + 'build: it grants nothing and the runtime does not read it. Served only to callers who may read the handler\'s source.';
