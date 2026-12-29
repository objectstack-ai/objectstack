/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { Upload } from 'lucide-react';
import { useDetailTranslation } from './useDetailTranslation';

/**
 * A related list's Import (objectstack#42538), drawn beside its New. One
 * component for every face of the list, so the faces cannot name it
 * differently. On a phone it is its icon alone, so the list's title keeps its
 * room beside the two actions; its accessible name is the same everywhere.
 */
export const RelatedImportButton: React.FC<{
  onImport: () => void;
  disabled?: boolean;
  variant?: 'outline' | 'ghost';
  /** The icon alone at every width, for a line that names several lists. */
  iconOnly?: boolean;
  className?: string;
}> = ({ onImport, disabled, variant = 'ghost', iconOnly = false, className }) => {
  const { t } = useDetailTranslation();
  const label = t('common.import');
  return (
    <Button
      type="button"
      variant={variant}
      size="sm"
      disabled={disabled}
      aria-label={label}
      title={label}
      data-testid="related-list-import"
      onClick={(event) => { event.stopPropagation(); onImport(); }}
      className={cn(
        'h-11 w-11 shrink-0 gap-1 p-0 text-xs shadow-none sm:h-7',
        iconOnly ? 'sm:w-7 text-muted-foreground' : 'sm:w-auto sm:px-3',
        className,
      )}
    >
      <Upload className="h-3.5 w-3.5" aria-hidden />
      {!iconOnly && <span className="hidden sm:inline">{label}</span>}
    </Button>
  );
};
