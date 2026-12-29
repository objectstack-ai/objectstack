/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { FieldWidgetComponentProps } from './types.js';
import { useRecipientPicker } from './RecipientPickerField.js';
import { QUEUE_RECIPIENT_TYPE } from './recipientKinds.js';

/**
 * QueueRefField — a text field that names ONE queue by its machine name,
 * reached through `widget: 'queue-ref'` (resolved as `field:queue-ref`).
 * `sys_queue_member.queue` is the field it exists for.
 *
 * It is the recipient picker with its kind fixed to `queue`
 * ({@link QUEUE_RECIPIENT_TYPE}), not a picker of its own. A queue has two
 * sources (ADR-0142 D1/D7), a package's declared queue and an organization's
 * own `sys_queue` row, and the picker's `queue` kind already lists both through
 * `mergeQueueCandidates`, labels each by its label, and stores the name. What
 * that kind cannot do on its own is find its kind on a form with no
 * `recipient_type` sibling naming it: on `sys_queue_member` that sibling is
 * the MEMBER's kind. So this widget hands the picker the kind as an argument
 * (`useRecipientPicker`), never as a prop.
 *
 * Not re-exported from the package entry: the registry loads it lazily, and a
 * static re-export there would pull it back into the eager chunk.
 *
 * Everything else is the picker's, unchanged:
 *
 *  - the value written is the queue's machine name, never its label;
 *  - a stored name the list does not hold (a deleted queue, a failed read, a
 *    queue past the 500-row read) stays on screen as its own option, so
 *    saving the form keeps it;
 *  - without both readers (the console's metadata store and a data source
 *    that can `find`) the field is the plain text box it was before, and takes
 *    any typed name.
 */
export function QueueRefField(props: FieldWidgetComponentProps<string>) {
  return useRecipientPicker(props, QUEUE_RECIPIENT_TYPE);
}

export default QueueRefField;
