/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Registers the console's faces for `@object-ui/fields`' widget-hinted
 * reference keys, `object-ref`, `recipient-picker` (objectui#12613) and
 * `recipient-kind` (a sharing rule's recipient type),
 * `queue-ref` and `sharing-rule-ref` (objectstack#39706), `setting-ref`
 * (objectstack#41947), `job-ref` (objectstack#45905), and the columns of
 * Setup's logs, `notification-topic`, `notification-channel` and `approval-note`, the
 * way `record-pointer-card-renderer.tsx` registers the pointer card:
 * `@object-ui/fields` owns the rule and the keys and keeps the stored text as
 * their default face, and this package, imported for its side effect from the
 * package entry (`src/index.ts`), registers the faces that name the value.
 *
 * The faces and their label directory load LAZILY, on the first cell that
 * draws one: a list that shows no such column pays nothing on page load, which
 * is the point of keeping them out of `@object-ui/fields` (see
 * `./refLabelDirectory.ts`). Until the module arrives a cell draws the stored
 * text — exactly what it draws while its label is being read.
 */

import * as React from 'react';
import { FIELD_RECIPIENT_TYPE, SelectCellRenderer, TextCellRenderer, registerFieldRenderer, type CellRendererProps } from '@object-ui/fields';
import { LongTextCell } from './LongTextCell.js';

const loadFaces = () => import('./WidgetRefCellFaces.js');
const LazyObjectRefFace = React.lazy(() => loadFaces().then((m) => ({ default: m.ObjectRefCellFace })));
const LazyRecipientFace = React.lazy(() => loadFaces().then((m) => ({ default: m.RecipientCellFace })));
const LazyRecipientKindFace = React.lazy(() => loadFaces().then((m) => ({ default: m.RecipientKindCellFace })));
const LazyQueueRefFace = React.lazy(() => loadFaces().then((m) => ({ default: m.QueueRefCellFace })));
const LazySharingRuleRefFace = React.lazy(() => loadFaces().then((m) => ({ default: m.SharingRuleRefCellFace })));
const LazySettingRefFace = React.lazy(() => loadFaces().then((m) => ({ default: m.SettingRefCellFace })));
const LazyJobRefFace = React.lazy(() => loadFaces().then((m) => ({ default: m.JobRefCellFace })));
const loadLogFaces = () => import('./SetupLogCellFaces.js');
const LazyNotificationTopicFace = React.lazy(() => loadLogFaces().then((m) => ({ default: m.NotificationTopicCellFace })));
const LazyNotificationChannelFace = React.lazy(() => loadLogFaces().then((m) => ({ default: m.NotificationChannelCellFace })));
const LazyApprovalNoteFace = React.lazy(() => loadLogFaces().then((m) => ({ default: m.ApprovalNoteCellFace })));

/** The `object-ref` key's face: the lazily loaded label face, text until it lands. */
export function ObjectRefCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazyObjectRefFace {...props} />
    </React.Suspense>
  );
}

/** The `recipient-picker` key's face: the lazily loaded label face, text until it lands. */
export function RecipientCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazyRecipientFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('object-ref', ObjectRefCell);
// The sharing-rule object picker stores an object name too: the same face.
registerFieldRenderer('shareable-object-ref', ObjectRefCell);
/** The `queue-ref` key's face: the lazily loaded label face, text until it lands. */
export function QueueRefCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazyQueueRefFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('recipient-picker', RecipientCell);

/**
 * The `recipient-kind` key's face: a sharing rule's recipient type, its option's own
 * badge until the face lands. For the stored `field` nothing until then: its option
 * names a user, and the rule may be for a business unit.
 */
export function RecipientKindCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={props.value === FIELD_RECIPIENT_TYPE ? null : <SelectCellRenderer {...props} />}>
      <LazyRecipientKindFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('recipient-kind', RecipientKindCell);
registerFieldRenderer('queue-ref', QueueRefCell);

/** The `sharing-rule-ref` key's face (objectstack#39706): the lazily loaded label face, text until it lands. */
export function SharingRuleRefCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazySharingRuleRefFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('sharing-rule-ref', SharingRuleRefCell);

/** The `setting-ref` key's face (objectstack#41947): the lazily loaded label face, text until it lands. */
export function SettingRefCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazySettingRefFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('setting-ref', SettingRefCell);

/** The `job-ref` key's face (objectstack#45905): the lazily loaded label face, text until it lands. */
export function JobRefCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazyJobRefFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('job-ref', JobRefCell);

/** The `notification-topic` key's face: the lazily loaded face, text until it lands. */
export function NotificationTopicCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazyNotificationTopicFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('notification-topic', NotificationTopicCell);

/** The `notification-channel` key's face: the lazily loaded face, text until it lands. */
export function NotificationChannelCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<TextCellRenderer {...props} />}>
      <LazyNotificationChannelFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('notification-channel', NotificationChannelCell);

/** The `approval-note` key's face: the lazily loaded face, the stored note until it lands. */
export function ApprovalNoteCell(props: CellRendererProps) {
  return (
    <React.Suspense fallback={<LongTextCell {...props} />}>
      <LazyApprovalNoteFace {...props} />
    </React.Suspense>
  );
}

registerFieldRenderer('approval-note', ApprovalNoteCell);
