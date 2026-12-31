// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { expect } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

/** Answer the field delete dialog with Delete, once its lookup of what uses the field has settled. */
export async function confirmFieldRemoval(): Promise<void> {
  const dialog = await screen.findByTestId('field-remove-confirm');
  await waitFor(() => expect(within(dialog).getByTestId('field-remove-confirm-action')).toBeEnabled(), { timeout: 8000 });
  fireEvent.click(within(dialog).getByTestId('field-remove-confirm-action'));
}
