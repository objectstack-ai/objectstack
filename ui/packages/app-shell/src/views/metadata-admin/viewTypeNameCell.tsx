// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useMetadataLocale } from './i18n.js';
import { viewTypeLabel } from './viewTypeLabels.js';

/**
 * The Type cell of the view list: the view type by the name the view
 * inspector's own select gives it, in the reader's language. A type the console
 * has no name for shows as stored.
 */
export function ViewTypeNameCell({ type }: { type: string }) {
  return <>{viewTypeLabel(type, useMetadataLocale())}</>;
}
