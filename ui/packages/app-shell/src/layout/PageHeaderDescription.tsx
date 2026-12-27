// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page's description behind an info icon beside its title, where the page
 * bar has no room for a second line and the page has no `⋮` menu to put it in
 * (objectstack#43766). `PageHeader` draws it in its row posture from 768px up.
 *
 * It opens on hover, on keyboard focus and on a tap or click, and closes on
 * Escape, on a press or a focus elsewhere, and when the mouse has left both
 * the icon and the text. Focus stays on the icon: the open text is its
 * accessible description, so a screen reader reads it there.
 *
 * It is a popover and not a tooltip because a tooltip never opens on touch,
 * and because the text must stay open while the pointer moves onto it.
 */

import * as React from 'react';
import { Info } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';

/** How long a mouse rests on the icon before the text opens, and is away before it closes. */
const HOVER_DELAY_MS = 150;

export function PageHeaderDescription({ children }: { children: React.ReactNode }) {
  const { t } = useObjectTranslation();
  const [open, setOpen] = React.useState(false);
  const contentId = React.useId();
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);

  const setNow = (next: boolean) => {
    clearTimeout(timer.current);
    setOpen(next);
  };
  // A touch also sends pointer enter and leave; its tap is the click below.
  const onHover = (next: boolean) => (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), HOVER_DELAY_MS);
  };

  return (
    <Popover open={open} onOpenChange={setNow}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={t('dashboard.config.field.description', { defaultValue: 'Description' })}
          aria-haspopup={undefined}
          aria-controls={undefined}
          aria-describedby={open ? contentId : undefined}
          data-testid="page-header-info"
          onPointerEnter={onHover(true)}
          onPointerLeave={onHover(false)}
          onFocus={() => setNow(true)}
          onClick={(event) => {
            // Open, never toggle: hover or focus has usually opened it already.
            event.preventDefault();
            setNow(true);
          }}
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        id={contentId}
        role="tooltip"
        align="start"
        className="w-auto max-w-80 px-3 py-2 text-sm leading-5 break-words"
        data-testid="page-header-description"
        onPointerEnter={onHover(true)}
        onPointerLeave={onHover(false)}
        onOpenAutoFocus={(event) => event.preventDefault()}
        // Closing would focus the icon, whose focus opens the text again.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
