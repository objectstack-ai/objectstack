/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The error panel of a page element's API binding (objectui#12197), titled in
 * the page's language.
 *
 * `SchemaRenderer` draws it in place of a node whose binding the spec refused
 * or whose read failed. The translation hook lives HERE, not in
 * `SchemaRenderer`'s body: that body runs for every node on every page, and a
 * language subscription there would re-render the whole tree on a language
 * change. This component mounts only on the error path, so only it subscribes.
 * The panel itself is {@link ElementDataSourceErrorPanel}; the inline
 * `defaultValue`s are the `en` pack's values (`pnpm check:i18n-keys`).
 */

import * as React from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { ElementDataSourceErrorPanel } from './ElementDataSourceGate.js';

export interface ElementApiDataSourcePanelProps {
  /** `data-testid` stem — the node's registry key. */
  testId: string;
  /** `refused`: the spec's schema refused the binding. `error`: the read failed. */
  state: 'refused' | 'error';
  /** Why — the spec's refusal, or the failed read's sentence. */
  message?: string;
}

export function ElementApiDataSourcePanel({
  testId,
  state,
  message,
}: ElementApiDataSourcePanelProps): React.ReactElement {
  const { t } = useObjectTranslation();
  const title = state === 'refused'
    ? t('element.component.apiRefused', { defaultValue: 'This component’s API data source is refused' })
    : t('element.component.apiUnreadable', { defaultValue: 'This component’s API data source could not be read' });
  return <ElementDataSourceErrorPanel testId={testId} title={title} message={message} />;
}

export interface ElementApiDataSourceQuietFaceProps {
  /** `data-testid` stem — the node's registry key. */
  testId: string;
  /** The binding's non-final state. */
  state: 'loading' | 'refused' | 'error';
  /** Why — the spec's refusal, or the failed read's sentence. */
  message?: string;
}

/**
 * What `SchemaRenderer` hands a block whose registration declares
 * `drawsQuietFace` (`@object-ui/core`), as its `elementApiPending` prop, while
 * the node's quiet API binding is loading, refused or failed (objectstack#41762).
 * The block is drawn unevaluated then, and draws `face` where its bound figure
 * goes. A block that declares the flag types its prop with this.
 */
export interface ElementApiPending {
  /** The binding's non-final state. */
  state: ElementApiDataSourceQuietFaceProps['state'];
  /** Why, on `refused` and `error`: the spec's refusal, or the failed read's sentence. */
  message?: string;
  /** The renderer's dash for this state, carrying the failure as its title and screen-reader text. */
  face: React.ReactNode;
}

/**
 * The quiet face of a page element's API binding (objectstack#41762): an inline
 * muted dash in place of the node, in every non-final state, with no loading
 * block and no alert.
 *
 * A failure is not dropped: the dash carries the panel's own title and the
 * failure's sentence as its hover `title` and as screen-reader text, read in
 * the page's language from the keys the panels read, so no key is added. While
 * the read is in flight the dash is a polite busy status whose screen-reader
 * text is the bundle's "Loading…". The translation hook lives here for the
 * reason {@link ElementApiDataSourcePanel} gives: it mounts only on this path.
 */
export function ElementApiDataSourceQuietFace({
  testId,
  state,
  message,
}: ElementApiDataSourceQuietFaceProps): React.ReactElement {
  const { t } = useObjectTranslation();
  const said = state === 'loading'
    ? t('common.loading', { defaultValue: 'Loading…' })
    : (() => {
        const title = state === 'refused'
          ? t('element.component.apiRefused', { defaultValue: 'This component’s API data source is refused' })
          : t('element.component.apiUnreadable', { defaultValue: 'This component’s API data source could not be read' });
        return message ? `${title}: ${message}` : title;
      })();
  return (
    <span
      className="text-muted-foreground"
      data-testid={`${testId}-datasource-quiet`}
      data-state={state}
      {...(state === 'loading'
        ? { role: 'status', 'aria-live': 'polite' as const, 'aria-busy': true }
        : { title: said })}
    >
      <span aria-hidden="true">{'\u2014'}</span>
      <span className="sr-only">{said}</span>
    </span>
  );
}
