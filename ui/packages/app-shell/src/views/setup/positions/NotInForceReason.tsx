// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Why an accepted suggestion to give a set to everyone is not in force
 * (objectstack#45238): one sentence for the cause the server puts on the row
 * (`not_in_force`), drawn by the position page's Everyone tab, by Studio's
 * strip and by the marketplace's package page.
 *
 * The words live in Setup's `setup-access` namespace. Studio draws
 * {@link NotInForceReason} as it is and gets the designer's two languages; a
 * page that speaks every console language and stands outside Setup draws
 * {@link FramedNotInForceReason}, which fetches the words first.
 */

import * as React from 'react';
import { useSetupAccessNamespace } from '@object-ui/i18n/namespaces/setup-access';
import type { AnchorForbiddenBit } from '@objectstack/spec/security';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import type { SuggestedBinding } from '../../../services/suggestedBindingsApi.js';
import { usePositionsCopy, type PositionsTableKey } from './positionsCopy.js';
import { SetupAccessFrame } from './setupAccessWords.js';

export interface NotInForceReasonProps {
  binding: SuggestedBinding;
  /** An app as the page names it; its id where the page reads no names. */
  appName?: (packageId: string) => string;
}

/** The sentence of a bit judged on one object. The `everyone` anchor's gate never answers a `guest_*` bit. */
const OBJECT_BIT_KEY: Partial<Record<AnchorForbiddenBit['kind'], PositionsTableKey>> = {
  view_modify_all: 'sets.withheld.viewModifyAll',
  view_all_fields: 'sets.withheld.viewAllFields',
  delete_transfer: 'sets.withheld.deleteTransfer',
  export: 'sets.withheld.export',
};

/** The cause in words. One this console does not know, or none, points at the server's log. */
export function NotInForceReason({ binding, appName }: NotInForceReasonProps): React.ReactElement {
  const { c } = usePositionsCopy();
  const cause = binding.not_in_force;
  switch (cause?.kind) {
    case 'forbidden_bit': {
      const key = OBJECT_BIT_KEY[cause.bit.kind];
      if (key && 'object' in cause.bit) return <ObjectBitReason sentence={key} object={cause.bit.object} />;
      if (cause.bit.kind === 'system_permissions') return <>{c('sets.withheld.system')}</>;
      break;
    }
    case 'not_default':
      return <>{c('sets.withheld.notDefault')}</>;
    case 'not_served':
      return <>{c('sets.withheld.notServed')}</>;
    case 'other_package':
      return (
        <>
          {cause.package_id === null
            ? c('sets.withheld.noApp')
            : c('sets.withheld.otherApp', { app: appName?.(cause.package_id) ?? cause.package_id })}
        </>
      );
    case 'name_refused':
      return <>{c('sets.withheld.nameRefused')}</>;
  }
  return <>{c('sets.withheld.unknown')}</>;
}

/** Its own component, so the object labels are read only where a sentence names an object. */
function ObjectBitReason({ sentence, object }: { sentence: PositionsTableKey; object: string }): React.ReactElement {
  const { c } = usePositionsCopy();
  const { items } = useMetadataType('object');
  if (object === '*') return <>{c(sentence, { obj: c('ops.allObjects') })}</>;
  const label = (Array.isArray(items) ? items : []).find((o) => o?.name === object)?.label;
  return <>{c(sentence, { obj: typeof label === 'string' && label ? label : object })}</>;
}

/**
 * {@link NotInForceReason} outside Setup's own frame. Nothing is drawn until
 * the words are there: the state line above it stands on its own.
 */
export function FramedNotInForceReason(props: NotInForceReasonProps): React.ReactElement | null {
  if (useSetupAccessNamespace().status !== 'ready') return null;
  return (
    <SetupAccessFrame>
      <NotInForceReason {...props} />
    </SetupAccessFrame>
  );
}
