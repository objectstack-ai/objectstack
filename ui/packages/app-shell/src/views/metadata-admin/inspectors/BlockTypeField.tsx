// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page block inspector's Type field (objectstack#43572): a searchable pick
 * over the blocks the add-block palette offers, by the names the palette shows,
 * with the technical name beside each.
 *
 * The stored value is never dropped: one the list lacks (a plugin's own block,
 * or a slip) shows as it is written until the author picks or types another.
 * When it is a slip of a known block, one line under the field names that block.
 */

import * as React from 'react';
import { t, tFormat, type SupportedLocale } from '../i18n.js';
import {
  BLOCK_TYPE_META,
  CATEGORY_LABEL_KEY,
  TYPES_BY_CATEGORY,
  type BlockTypeId,
} from '../previews/block-types.js';
import { useNearestKnownBlockType } from '../previews/blockTypeNearMiss.js';
import { InspectorComboField } from './InspectorComboField.js';

export interface BlockTypeFieldProps {
  value: string;
  onCommit: (type: string) => void;
  disabled?: boolean;
  locale: SupportedLocale;
}

export function BlockTypeField({ value, onCommit, disabled, locale }: BlockTypeFieldProps) {
  const options = React.useMemo(
    () => TYPES_BY_CATEGORY.flatMap(({ category, types }) => types.map((id) => ({
      value: id,
      label: t(BLOCK_TYPE_META[id].labelKey, locale),
      group: t(CATEGORY_LABEL_KEY[category], locale),
    }))),
    [locale],
  );
  const nearest = useNearestKnownBlockType(value);
  const offered = nearest === undefined ? undefined : BLOCK_TYPE_META[nearest as BlockTypeId];
  return (
    <div className="space-y-1">
      <InspectorComboField
        label={t('engine.inspector.pageBlock.type', locale)}
        value={value}
        options={options}
        onCommit={onCommit}
        disabled={disabled}
        mono
      />
      {nearest !== undefined && (
        <p
          role="status"
          data-testid="block-type-near-miss"
          className="break-words text-xs text-warning-subtle-foreground"
        >
          {tFormat('engine.inspector.pageBlock.typeNearMiss', locale, {
            name: offered ? `${t(offered.labelKey, locale)} (${nearest})` : nearest,
          })}
        </p>
      )}
    </div>
  );
}
