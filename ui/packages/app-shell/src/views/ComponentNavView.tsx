// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ComponentNavView — route target for `<Route path="component/:ns/:name/*">`.
 *
 * Phase 3b: resolves the colon-joined registry key (e.g. `metadata:resource`)
 * from `:ns/:name` URL segments, looks it up in the ComponentRegistry,
 * and renders the matching component. Props are the union of the URL
 * query string and any extra props passed by the parent route element.
 *
 * If no component is registered for the ref, we render a structured empty
 * state that tells the operator which plugin is likely missing — much
 * better than a blank screen or a thrown error.
 */

import React from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Empty, EmptyTitle, EmptyDescription } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { getAppComponent } from '../services/componentRegistry.js';

export interface ComponentNavViewProps {
  /** Extra props injected by the parent route element (typically empty). */
  extraProps?: Record<string, unknown>;
}

/** Stands where a `<code>` chip goes, so each language places the chip in its own sentence. */
const CHIP = ['\uE000', '\uE001'] as const;

export function ComponentNavView({ extraProps }: ComponentNavViewProps = {}) {
  const params = useParams();
  const [search] = useSearchParams();
  const { t } = useObjectTranslation();

  // URL: /apps/:appName/component/:ns/:name (sub-routes via /*)
  const ns = params.ns;
  const name = params.name;
  const ref = ns && name ? `${ns}:${name}` : (ns ?? '');

  const entry = getAppComponent(ref);

  if (!entry) {
    const chips = [ref || t('detail.activityEmptyValue', { defaultValue: '(empty)' }), 'registerAppComponent()'];
    const description = t('empty.componentNotRegisteredDescription', {
      defaultValue:
        'No component is registered for {{ref}}. Ensure the plugin that provides this surface is installed and has called {{call}}.',
      ref: CHIP[0],
      call: CHIP[1],
    });
    return (
      <div className="h-full flex items-center justify-center p-8">
        <Empty>
          <EmptyTitle>{t('empty.componentNotRegistered', { defaultValue: 'Component not registered' })}</EmptyTitle>
          <EmptyDescription>
            {description.split(/([\uE000\uE001])/u).map((part, i) => {
              const at = (CHIP as readonly string[]).indexOf(part);
              return at === -1 ? part : <code key={i} className="font-mono">{chips[at]}</code>;
            })}
          </EmptyDescription>
        </Empty>
      </div>
    );
  }

  // Merge query string into props. Strings only at this layer — the
  // component can coerce as needed. Nav-metadata `params` (the
  // `{ type: 'object' }` from setup.app.ts) are forwarded by the
  // sidebar URL builder as query string, so this merge captures them.
  const queryProps: Record<string, string> = {};
  for (const [k, v] of search.entries()) queryProps[k] = v;

  const Component = entry.component;
  return <Component {...queryProps} {...(extraProps ?? {})} />;
}

export default ComponentNavView;
