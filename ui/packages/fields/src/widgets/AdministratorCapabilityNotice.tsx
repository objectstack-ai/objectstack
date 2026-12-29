/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { cn } from '@object-ui/components';
import { useCapabilityLabel } from './CapabilityMultiSelectField.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/**
 * The platform capability whose holder counts as an administrator: a holder
 * writes the environment's metadata, permission sets and positions included
 * (ADR-0131 D3), so what the holder may do is what they choose to grant.
 */
export const ADMINISTRATOR_CAPABILITY = 'manage_metadata';

/** Whether a permission set's `systemPermissions` carries {@link ADMINISTRATOR_CAPABILITY}. */
export function carriesAdministratorCapability(systemPermissions: unknown): boolean {
  return Array.isArray(systemPermissions) && systemPermissions.includes(ADMINISTRATOR_CAPABILITY);
}

/**
 * The short notice a screen shows before it saves a grant that carries
 * {@link ADMINISTRATOR_CAPABILITY}: turning the capability on in a permission
 * set, or giving a person or a position a set that carries it.
 *
 * It informs and never blocks: the caller keeps its save enabled and asks for
 * no confirmation. The caller decides when the grant on screen carries the
 * capability; this component holds the one wording.
 */
export function AdministratorCapabilityNotice({ className }: { className?: string }): React.ReactElement {
  const { t } = useFieldTranslation();
  const label = useCapabilityLabel();
  return (
    <p
      role="status"
      className={cn(
        'rounded-md border border-warning/30 bg-warning-subtle px-3 py-2 text-sm text-warning-subtle-foreground',
        className,
      )}
      data-testid="administrator-capability-notice"
    >
      {t('capability.administratorNotice', { capability: label(ADMINISTRATOR_CAPABILITY) })}
    </p>
  );
}
