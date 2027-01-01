/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { useDisplayLocale } from '@object-ui/i18n';
import { missingRequiredParts } from '@object-ui/core';
import type { AddressFieldMetadata } from '@object-ui/types';
import { getCellRenderer } from '../../index.js';
import { AddressField } from '../AddressField.js';
import { formatAddress, readPostalCode, type AddressValue } from '../address-format.js';
import { GridPanelCell } from '../gridCellPanels.js';
import { isImeKey } from '../imeKey.js';
import { useFieldTranslation } from '../useFieldTranslation.js';

/**
 * The parts the field's `requiredParts` lists that a started address leaves
 * blank. A postal code under its old key counts, as it does in the inputs.
 */
export function missingAddressParts(field: AddressFieldMetadata | undefined, value: unknown): string[] {
  if (!field?.requiredParts?.length || typeof value !== 'object' || value === null) return [];
  const address = value as AddressValue;
  return missingRequiredParts(field.requiredParts, { ...address, postalCode: readPostalCode(address) });
}

/** The panel's inputs. Enter on an address that lacks a required part says which, and stays open. */
function AddressPanel({
  field,
  draft,
  setDraft,
  commit,
  error,
  label,
}: {
  field: AddressFieldMetadata;
  draft: AddressValue | null;
  setDraft: (next: AddressValue | null) => void;
  commit: () => void;
  error?: string;
  label: string;
}) {
  const { t } = useFieldTranslation();
  const [refused, setRefused] = React.useState(false);
  const lacksParts = missingAddressParts(field, draft).length > 0;
  const shown =
    draft === null
      ? error
      : lacksParts && (refused || error)
        ? error ?? t('validation.required', { field: label, defaultValue: '{{field}} is required' })
        : undefined;
  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (refused) root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);
  return (
    <div
      ref={root}
      role="group"
      aria-label={label}
      className="w-88 max-w-full p-2"
      onKeyDown={(e) => {
        // The Enter that ends an input method's composition is not a commit.
        if (e.key !== 'Enter' || isImeKey(e)) return;
        // On the country's button Enter opens its list.
        if ((e.target as HTMLElement).closest('button[role="combobox"]')) return;
        e.preventDefault();
        if (!lacksParts) {
          commit();
        } else if (refused) {
          root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        } else {
          setRefused(true);
        }
      }}
    >
      <AddressField value={draft} onChange={setDraft} field={field} error={shown} />
    </div>
  );
}

/**
 * The line grid's address cell: the closed cell shows the address on one line,
 * as a list does, and the record form's own address inputs open in a panel
 * under it. Tab walks the inputs and leaves for the next cell after the last;
 * Enter, or a click outside, writes the address; Esc writes nothing. An address
 * left without a required part is written and its cell marked, as any other cell's.
 */
export function GridAddressCell({
  field,
  value,
  onWrite,
  error,
  ...cell
}: {
  /** The child field's definition, for its required parts. */
  field: AddressFieldMetadata;
  value: AddressValue | null | undefined;
  onWrite: (next: AddressValue | null) => void;
  /** Why the cell is refused; it also marks the cell invalid. */
  error?: string;
  label: string;
  onNavKeyDown: (e: React.KeyboardEvent) => void;
  'data-cell': string;
}) {
  const locale = useDisplayLocale();
  const current = value ?? null;
  return (
    <GridPanelCell<AddressValue | null>
      {...cell}
      value={current}
      onWrite={onWrite}
      invalid={!!error}
      tabWithinPanel
      display={
        current === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="block min-w-0 truncate" title={formatAddress(current, locale) || undefined}>
            {React.createElement(getCellRenderer('address'), { value: current, field: field as never })}
          </span>
        )
      }
      panelTestId="line-items-address-panel"
    >
      {({ draft, setDraft, commit }) => (
        <AddressPanel field={field} draft={draft} setDraft={setDraft} commit={commit} error={error} label={cell.label} />
      )}
    </GridPanelCell>
  );
}
