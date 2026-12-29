/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `record:approvals` — schema-addressable wrapper around
 * `RecordApprovalsPanel` (objectui#3461), mirroring how `record:attachments`
 * wraps `RecordAttachmentsPanel`.
 *
 * Two data paths, host-first:
 *
 *  1. **Synthesized record page** — RecordDetailView threads its LIVE
 *     `useRecordApprovals` result through the node (`schema.approvals`).
 *     The same read drives the record page's declared decision actions
 *     (objectui#3055 — the pending row IS the record those actions run
 *     against), so the tab content and the decision bar can never disagree,
 *     and a decision re-renders the tab through the host's refresh — no
 *     second fetch, no drift.
 *  2. **Authored page without the payload** — the renderer self-fetches via
 *     the RecordContext identity, so `record:approvals` stays usable as a
 *     plain schema node. The self-fetch hook is passed `undefined` names
 *     when the host payload exists, which keeps it inert (no request).
 *
 * Registered in app-shell rather than plugin-detail because the panel and
 * its hook depend on `@object-ui/auth` (Bearer fetch), which plugin-detail
 * deliberately does not pull in. The side-effect registration is imported
 * from the app-shell barrel (`src/index.ts`).
 *
 * The registration is eager and its body is lazy (objectstack#39937): the
 * panel loads on the first node that draws it, so a page with no approvals
 * tab pays nothing for it on first load. The body is
 * `./RecordApprovalsRendererBody.tsx`.
 */

import * as React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { RecordApprovalsRendererProps } from './RecordApprovalsRendererBody.js';

export type { RecordApprovalsRendererProps } from './RecordApprovalsRendererBody.js';

const LazyRecordApprovalsBody = React.lazy(() => import('./RecordApprovalsRendererBody.js'));

/** `record:approvals`: the lazily loaded panel, nothing until it lands. */
export const RecordApprovalsRenderer: React.FC<RecordApprovalsRendererProps> = (props) => (
  <React.Suspense fallback={null}>
    <LazyRecordApprovalsBody {...props} />
  </React.Suspense>
);

ComponentRegistry.register('approvals', RecordApprovalsRenderer, {
  namespace: 'record',
  skipFallback: true,
  category: 'record',
  label: 'Approvals',
  icon: 'Stamp',
  inputs: [{ name: 'className', type: 'string' }],
});

export default RecordApprovalsRenderer;
