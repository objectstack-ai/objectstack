// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → upgrade notices (objectstack#41804, scope 2): the same findings
 * where the administrator already is — a banner on an adjusted permission
 * set's or position's page and a line on an object's row in the access
 * overview — each
 * linking to the notices page. The banner draws nothing when there is no
 * finding about the row, or the findings were not read (a caller who cannot
 * manage metadata).
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { Alert, AlertDescription } from '@object-ui/components';
import { UPGRADE_NOTICES_PATH } from '../accessDirectoryRef.js';
import { useUpgradeNoticesCopy } from './upgradeNoticesCopy.js';
import { findingsFor, type AdjustmentRowType, type UpgradeFindingsAnswer } from './upgradeNoticesModel.js';
import { useUpgradeFindings } from './useUpgradeFindings.js';

/** A page's banner for one row: reads the findings itself. */
export function UpgradeNoticeBanner(props: {
  type: 'permission_extension' | 'position_extension';
  name: string;
  enabled: boolean;
}): React.ReactElement | null {
  const { c } = useUpgradeNoticesCopy();
  const { read } = useUpgradeFindings(props.enabled);
  const answer = read.state === 'ready' ? read.answer : null;
  const n = findingsFor(answer, props.type, props.name).length;
  if (n === 0) return null;
  return (
    <Alert data-testid="upgrade-notice-banner" data-name={props.name}>
      <AlertDescription>
        {c(props.type === 'position_extension' ? 'banner.position' : 'banner.set', { n })}{' '}
        <Link to={UPGRADE_NOTICES_PATH} className="text-primary hover:underline" data-testid="upgrade-notice-banner-link">
          {c('banner.open')}
        </Link>
      </AlertDescription>
    </Alert>
  );
}

/** A table row's line, over findings the page read once for every row. */
export function UpgradeNoticeLink(props: {
  answer: UpgradeFindingsAnswer | null;
  type: AdjustmentRowType;
  name: string;
}): React.ReactElement | null {
  const { c } = useUpgradeNoticesCopy();
  const n = findingsFor(props.answer, props.type, props.name).length;
  if (n === 0) return null;
  return (
    <Link
      to={UPGRADE_NOTICES_PATH}
      className="mt-1 block text-xs text-warning hover:underline"
      data-testid="upgrade-notice-link"
      data-name={props.name}
    >
      {c('banner.object', { n })}
    </Link>
  );
}
