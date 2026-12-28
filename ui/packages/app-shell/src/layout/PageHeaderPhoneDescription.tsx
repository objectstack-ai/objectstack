// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page's description on a phone: a line of its own under the title row,
 * which wraps, so the text is read without a tap (objectstack#44686). It is
 * the line `ColumnPage` draws under its title.
 *
 * `PageHeader` stays in place while the page scrolls, so a text longer than
 * four lines is folded to four, with a button that opens it. Opened, it takes
 * at most 40% of the screen's height and scrolls in it, with the button beside
 * it: a text taller than the screen would otherwise put its own end, and the
 * button, out of reach. The text is in the page either way: assistive
 * technology reads all of it. On paper it is whole and the button is not
 * drawn.
 */

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { Button, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';

export function PageHeaderPhoneDescription({ children }: { children: React.ReactNode }) {
  const { t } = useObjectTranslation();
  const textRef = React.useRef<HTMLParagraphElement>(null);
  const textId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [cut, setCut] = React.useState(false);

  // Read while folded only: an open text is never cut, and keeps its button.
  React.useLayoutEffect(() => {
    const text = textRef.current;
    if (!text || open) return;
    // It folds to its first lines: the browser keeps where the open text was scrolled to.
    text.scrollTop = 0;
    const read = () => setCut(text.scrollHeight > text.clientHeight + 1);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(text);
    return () => observer.disconnect();
  }, [children, open]);

  return (
    <div className="mt-1 flex items-end gap-1">
      <p
        ref={textRef}
        id={textId}
        className={cn(
          'min-w-0 flex-1 text-sm leading-sm-prose text-muted-foreground wrap-anywhere',
          open
            ? 'max-h-[40dvh] overflow-y-auto overscroll-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring print:max-h-none print:overflow-visible'
            : 'line-clamp-4 print:line-clamp-none',
        )}
        // The keyboard scrolls it.
        tabIndex={open ? 0 : undefined}
        data-testid="page-header-description"
      >
        {children}
      </p>
      {cut && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-mb-2.5 -me-3 size-11 shrink-0 text-muted-foreground print:hidden"
          aria-label={t('dashboard.config.field.description', { defaultValue: 'Description' })}
          aria-expanded={open}
          aria-controls={textId}
          onClick={() => setOpen((shown) => !shown)}
          data-testid="page-header-description-toggle"
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
