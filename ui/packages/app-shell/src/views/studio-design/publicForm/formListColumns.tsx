// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The columns of Studio's `form` list (objectstack#37087, item 4): name,
 * label, object, public address, and whether it is on. The server serves no
 * list layout for `form` (`METADATA_LIST_REGISTRY` has no row), so these are
 * the console's own `listColumns`; each header is looked up as
 * `engine.list.col.<key>`.
 *
 * - The name cell shows the form's `title` where it has no `label`, so a row
 *   reads the form's own words before its name.
 * - "On" is the served `sharing` opening the form to anonymous intake
 *   (`anonymousFormIntakeSlug`), the rule both anonymous doors apply. A form
 *   with no public address shows none and is neither on nor off.
 */

import * as React from 'react';
import { anonymousFormIntakeSlug, publicFormSlug } from '@objectstack/spec/ui';
import { t, useMetadataLocale } from '../../metadata-admin/i18n.js';
import type { MetadataResourceConfig } from '../../metadata-admin/registry.js';

type Row = Record<string, unknown>;

const isDoc = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' && v.trim() ? v : '');

/** The slug a form's `sharing.publicLink` names, or `''`. */
export function formListAddress(item: Row): string {
  const sharing = isDoc(item.sharing) ? item.sharing : {};
  return typeof sharing.publicLink === 'string' && sharing.publicLink ? publicFormSlug(sharing.publicLink) : '';
}

/** `'on'`, `'off'`, or `null` for a form with no public address. */
export function formListState(item: Row): 'on' | 'off' | null {
  if (!formListAddress(item)) return null;
  return anonymousFormIntakeSlug(item.sharing) !== null ? 'on' : 'off';
}

function FormStateCell({ item }: { item: Row }): React.ReactElement {
  const locale = useMetadataLocale();
  const state = formListState(item);
  if (state === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span data-testid={`form-list-state-${String(item.name)}`} data-on={state === 'on' ? 'true' : 'false'}>
      {t(state === 'on' ? 'engine.studio.publicForms.stateOn' : 'engine.studio.publicForms.stateOff', locale)}
    </span>
  );
}

export const FORM_LIST_COLUMNS: NonNullable<MetadataResourceConfig['listColumns']> = [
  {
    key: 'name',
    label: 'Name',
    // Where the form has no label, its title, then the name.
    render: (value, item) => (!text(item.label) && text(item.title) ? text(item.title) : String(value ?? '')),
  },
  { key: 'label', label: 'Label' },
  { key: 'object', label: 'Object', width: '18%' },
  {
    key: 'publicAddress',
    label: 'Public address',
    width: '20%',
    render: (_value, item) => {
      const slug = formListAddress(item);
      return slug ? <span className="font-mono text-xs">/f/{slug}</span> : <span className="text-muted-foreground">—</span>;
    },
  },
  { key: 'publicState', label: 'On', width: '10%', render: (_value, item) => <FormStateCell item={item} /> },
];
