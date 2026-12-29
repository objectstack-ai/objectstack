/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
 *
 * A failed read says two different things to two readers (objectstack#45350).
 * The person who USES the page reads the sentence the server marked for them
 * (`userMessage`), word for word, else one in the page's language for the
 * failure's kind. The line that names the endpoint and its status is for the
 * person who BUILDS the page: it is in the console log, and on a design or
 * preview surface ({@link usePreviewMode}) it is drawn after that sentence.
 */

import * as React from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePreviewMode } from '../context/PreviewModeContext.js';
import { ElementDataSourceErrorPanel } from './ElementDataSourceGate.js';
import type { ElementApiFailure } from './useElementApiDataSource.js';

interface ApiFailureProps {
  /** The spec's refusal, or the failed read's line for the developer. */
  message?: string;
  /** What a failed read tells the person; a refused binding has none. */
  failure?: ElementApiFailure;
}

/** What stands beside the title for this reader, or `undefined` when the title says it all. */
function useFailureText({ message, failure }: ApiFailureProps): string | undefined {
  const { t } = useObjectTranslation();
  const designing = usePreviewMode();
  const said = ((): string | undefined => {
    if (!failure) return message;
    if (failure.userMessage) return failure.userMessage;
    switch (failure.kind) {
      case 'unauthorized':
        return t('element.component.apiUnauthorized', {
          defaultValue: 'Your session has expired or you are signed out. Sign in again to view this data.',
        });
      case 'forbidden':
        return t('element.component.apiForbidden', { defaultValue: 'You don’t have permission to view this data.' });
      case 'not-found':
        return t('element.component.apiNotFound', {
          defaultValue: 'This data doesn’t exist, or you don’t have access to it.',
        });
      case 'unreachable':
        return t('element.component.apiUnreachable', {
          defaultValue: 'This data can’t be reached right now. Check your connection and try again.',
        });
      // The title already says all the person can be told.
      case 'unreadable':
        return undefined;
    }
  })();
  const detail = failure && designing ? message : undefined;
  return [said, detail].filter(Boolean).join(' ') || undefined;
}

export interface ElementApiDataSourcePanelProps extends ApiFailureProps {
  /** `data-testid` stem — the node's registry key. */
  testId: string;
  /** `refused`: the spec's schema refused the binding. `error`: the read failed. */
  state: 'refused' | 'error';
}

export function ElementApiDataSourcePanel({
  testId,
  state,
  message,
  failure,
}: ElementApiDataSourcePanelProps): React.ReactElement {
  const { t } = useObjectTranslation();
  const text = useFailureText({ message, failure });
  const title = state === 'refused'
    ? t('element.component.apiRefused', { defaultValue: 'This component’s API data source is refused' })
    : t('element.component.apiUnreadable', { defaultValue: 'This component’s API data source could not be read' });
  return <ElementDataSourceErrorPanel testId={testId} title={title} message={text} />;
}

export interface ElementApiDataSourceQuietFaceProps extends ApiFailureProps {
  /** `data-testid` stem — the node's registry key. */
  testId: string;
  /** The binding's non-final state. */
  state: 'loading' | 'refused' | 'error';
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
  /**
   * Why, on `refused` and `error`, for the developer: the spec's refusal, or the
   * line naming the endpoint and its status. Never draw it: what the person
   * reads is on `face`.
   */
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
 * text the panel draws under it as its hover `title` and as screen-reader
 * text, read in the page's language from the keys the panel reads. While
 * the read is in flight the dash is a polite busy status whose screen-reader
 * text is the bundle's "Loading…". The translation hook lives here for the
 * reason {@link ElementApiDataSourcePanel} gives: it mounts only on this path.
 */
export function ElementApiDataSourceQuietFace({
  testId,
  state,
  message,
  failure,
}: ElementApiDataSourceQuietFaceProps): React.ReactElement {
  const { t } = useObjectTranslation();
  const text = useFailureText({ message, failure });
  const said = state === 'loading'
    ? t('common.loading', { defaultValue: 'Loading…' })
    : (() => {
        const title = state === 'refused'
          ? t('element.component.apiRefused', { defaultValue: 'This component’s API data source is refused' })
          : t('element.component.apiUnreadable', { defaultValue: 'This component’s API data source could not be read' });
        return text ? `${title}: ${text}` : title;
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
