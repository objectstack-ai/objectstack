// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The line under the title of a Setup list whose other half is designed in
 * Studio (objectstack#47493, ADR-0146): one sentence on what Studio holds, then
 * the way there, which brings the reader back (`setupArrival`). A page that Studio opened (`?studio=`) draws the way back in
 * its place, so the line never holds two.
 *
 * It is a line and not a header button, because a phone draws no header row.
 *
 * A type whose items have an on/off switch is the exception to "in Studio"
 * (objectstack#47125): only its environment-scope list draws the switch and
 * Clone, and that list is a Setup page for whoever may open Setup. The line
 * leads there, and then does not say "App Studio".
 *
 * Two kinds of page draw it:
 * - Assignment Rules, through `installedItemsNote.tsx`, which counts the rules
 *   installed apps have in force;
 * - Approval Requests and Approval History, below: the flows that make them are
 *   designed in Studio. The delegations are left out: they are not a flow's.
 *
 * The sentences that only lead to Studio are the lazy `setup-access`
 * namespace's (`setupAccess.studioCounterpart.*`), because the console's first
 * load pays for every word of the packs. Until they are in, the line stands at
 * its height with no words, so the list under it does not move.
 *
 * @module
 */

import * as React from 'react';
import { Info } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useSetupAccessNamespace } from '@object-ui/i18n/namespaces/setup-access';
import { usePermissions } from '@object-ui/permissions';
import { useInSetupApp } from '../../console/setupApp.js';
import { ENVIRONMENT_SCOPE_QUERY, SETUP_CATALOG_TYPES } from '../metadata-admin/catalog-scope.js';
import { StudioReturnButton, useStudioReturnPath } from '../StudioReturnButton.js';
import { setupArrival } from '../studio-design/setupCounterpart.js';
import { STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataAreaAddress } from '../studio-design/studioAddress.js';
import { accessDirectoryPath, holdsSetupAccess } from './accessDirectory.js';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** The capability the console's `/studio` route admits its reader by. */
export const STUDIO_ENTRY_CAPABILITY = 'studio.access';

/** Whether the reader's loaded permissions open Studio. No answer, or one still loading, opens nothing. */
export function useOpensStudio(): boolean {
  const { isLoaded, systemPermissions } = usePermissions();
  return isLoaded && systemPermissions?.includes(STUDIO_ENTRY_CAPABILITY) === true;
}

/**
 * The list of `type` across packages that offers what can be done with an
 * item. For a type with a switch that is the environment scope's: Setup's own
 * page, or the same scope in Studio for a reader who may not open Setup, as
 * Studio's menu decides it (`studioMenuModel.ts`).
 */
function useTypeList(type: string): { to: string; inSetup: boolean } {
  const { systemPermissions } = usePermissions();
  const switchable = (SETUP_CATALOG_TYPES as readonly string[]).includes(type);
  if (switchable && holdsSetupAccess(systemPermissions)) return { to: accessDirectoryPath(type), inSetup: true };
  const query = switchable ? ENVIRONMENT_SCOPE_QUERY : null;
  return { to: studioMetadataAreaAddress(STUDIO_ALL_PACKAGES_SEGMENT, encodeURIComponent(type), { query }), inSetup: false };
}

export interface StudioCounterpartLineProps {
  /** What the other list holds, in one sentence; `null` while its words load. */
  text: string | null;
  /** The metadata type whose list the link opens, across packages. */
  type: string;
  t: Translate;
  'data-testid': string;
}

/** The line itself; a reader who may not open Studio reads the sentence alone. */
export function StudioCounterpartLine({ text, type, t, 'data-testid': testId }: StudioCounterpartLineProps): React.ReactElement {
  const opensStudio = useOpensStudio();
  const list = useTypeList(type);
  const back = useStudioReturnPath();
  const { pathname, search } = useLocation();
  return (
    <div
      className="flex items-start gap-2 border-b bg-muted/30 px-3 sm:px-4 py-2 text-sm text-muted-foreground"
      data-testid={testId}
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        {text ?? '\u00a0'}
        {text !== null && opensStudio && !back && (
          <>
            {' '}
            <Link
              to={list.to}
              state={list.inSetup ? undefined : setupArrival(`${pathname}${search}`)}
              className="whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline"
              data-testid={`${testId}-link`}
            >
              {t(list.inSetup ? 'list.viewAll' : 'topbar.viewInStudio')}
            </Link>
          </>
        )}
      </p>
      {opensStudio && back && <div className="-my-1.5 shrink-0"><StudioReturnButton to={back} variant="back" /></div>}
    </div>
  );
}

/**
 * The line whose sentence is `setupAccess.studioCounterpart.<sentence>`. When
 * those words cannot be fetched it holds the link alone, never a raw key.
 */
export function StudioSentenceLine({ sentence, ...line }: Omit<StudioCounterpartLineProps, 'text'> & { sentence: 'approvals' | 'assignmentRule' }): React.ReactElement {
  const { status } = useSetupAccessNamespace();
  const text = status === 'loading' ? null : status === 'failed' ? '' : line.t(`setupAccess.studioCounterpart.${sentence}`);
  return <StudioCounterpartLine {...line} text={text} />;
}

/** The Setup lists of what approval flows made. */
const APPROVAL_RECORD_OBJECTS: ReadonlySet<string> = new Set(['sys_approval_request', 'sys_approval_action']);

/**
 * The line of Approval Requests and Approval History, in Setup only: the same
 * objects' lists elsewhere are a member's own. Nothing for a reader who may
 * not open Studio: the sentence is only there to lead to the link.
 */
export function ApprovalFlowsLine({ objectName, t }: { objectName: string; t: Translate }): React.ReactElement | null {
  const inSetup = useInSetupApp();
  const opensStudio = useOpensStudio();
  if (!inSetup || !opensStudio || !APPROVAL_RECORD_OBJECTS.has(objectName)) return null;
  return <StudioSentenceLine sentence="approvals" type="flow" t={t} data-testid="approval-flows-line" />;
}
