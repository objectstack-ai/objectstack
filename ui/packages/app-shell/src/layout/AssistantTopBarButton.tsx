/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#34608 (ui ADR-0057 as amended) — the AI assistant's ONE standing
 * entry: it opens and closes the right-side drawer without leaving the page.
 * The floating bottom-right button it replaces is gone; what that button
 * carried moved here:
 *  - objectui#11666 — while something the AI proposed awaits the user's
 *    approval (since ui ADR-0057 A5, a write parked as a pending action) the
 *    entry carries a marker, so a user who closed the chat still sees the
 *    assistant is waiting on them. Read off the assistant bus; only a change
 *    of that approval's state clears it, never opening the chat.
 *
 * objectstack#37858 — the entry is an outlined button that says what it does,
 * 「Ask AI」, beside the assistant's icon (`assistantIcon.ts`,
 * objectstack#43759), on every page: the
 * page header's button group, the record page's navigation row, the phone's
 * top bar, Home's bar, and the corner button of a route with no shell header.
 * The words are the platform's — no app renames them — and they are Home's
 * 「Ask AI」 string (`home.askAI`): Home's button opens the same entry
 * (`useAskAiEntry`), so the one entry has one string in every pack. Two faces:
 *  - with its text, the text is the accessible name (no `aria-label`);
 *  - icon only — a phone (a 44 px target), or a header that ran out of room
 *    and asked for it (`iconOnly`) — `aria-label` carries the same words.
 * The tooltip names the ⌘⇧I shortcut on a Mac only: on other platforms
 * Ctrl+Shift+I opens the browser's developer tools first, so no shortcut is
 * advertised there and `aria-keyshortcuts` is not set.
 *
 * Under a layout with no drawer it is a link to the pre-drawer address, which
 * the console routes back into the drawer. On an app's AI inquiry page it is
 * not drawn (ui ADR-0057 Amendment A4).
 */
import * as React from 'react';
import { Link } from 'react-router-dom';
import { Button, Kbd, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePlanApprovalPending } from '../assistant/assistantBus.js';
import { AssistantIcon } from './assistantIcon.js';
import { useChatDockControl, useOpenAssistant } from './chatDockControl.js';
import type { ChatDockTarget } from './chatDockTarget.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';

/** The drawer's shortcut in `aria-keyshortcuts` syntax; advertised on a Mac only. */
export const ASK_AI_MAC_KEY_SHORTCUTS = 'Meta+Shift+I';
/** The same shortcut as the tooltip's keycaps. */
const ASK_AI_MAC_KEYCAPS = ['⌘', '⇧', 'I'] as const;

/** Whether this browser runs on a Mac, where ⌘⇧I is free for the drawer. */
function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    '';
  return /mac/i.test(platform);
}

/**
 * The Ask AI entry's opening, for a button elsewhere on a page that asks the
 * assistant the way the standing entry does — Home's 「Ask AI」, the record
 * pane's. With the drawer closed it is an opening from the entry (ui ADR-0057
 * Amendment A5, the host's `openEntry`): a new conversation after the user's
 * own close, else as A5's table says; a target's `agent` is the agent the
 * entry asks. With the drawer open, a target opens on it as before and no
 * target leaves the drawer as it is. Under no drawer host it goes to the
 * pre-drawer address.
 */
export function useAskAiEntry(): (target?: ChatDockTarget) => void {
  const control = useChatDockControl();
  const openAssistant = useOpenAssistant();
  return React.useCallback(
    (target?: ChatDockTarget) => {
      if (control && !control.expanded) {
        if (control.openEntry) control.openEntry(target?.agent);
        else if (target === undefined) control.toggle();
        else control.open(target);
        return;
      }
      if (control && target === undefined) return;
      openAssistant(target);
    },
    [control, openAssistant],
  );
}

export interface AssistantTopBarButtonProps {
  className?: string;
  /**
   * Draw the icon alone, named by `aria-label`: the header placing the button
   * measured that its own content no longer fits beside the words. A phone
   * draws the icon alone whatever this says.
   */
  iconOnly?: boolean;
}

export function AssistantTopBarButton({ className, iconOnly = false }: AssistantTopBarButtonProps) {
  const { t } = useObjectTranslation();
  const control = useChatDockControl();
  const planPending = usePlanApprovalPending();
  const phone = usePhoneViewport();
  const mac = React.useMemo(() => isMacPlatform(), []);
  const markerId = React.useId();
  // ui ADR-0057 Amendment A4 — hidden on the app's AI inquiry page, which is
  // that page's one ask conversation. After every hook, so the hook order
  // holds whichever way the page turns.
  if (control?.askPageActive) return null;
  const label = t('home.askAI', { defaultValue: 'Ask AI' });
  const iconAlone = iconOnly || phone;
  // `aria-hidden` keeps the marker's words out of the name a text face takes
  // from its content; the button still reads them as its description, which
  // names the marker by id.
  const marker = planPending ? (
    <span
      aria-hidden="true"
      className={cn('absolute flex size-2.5', phone ? 'right-1 top-1' : 'right-0.5 top-0.5')}
      data-testid="topbar-ai-assistant-plan-pending"
    >
      <span className="size-2.5 rounded-full bg-amber-500 ring-2 ring-background" />
      <span id={markerId} className="sr-only">
        {t('console.ai.dock.planAwaitingApproval')}
      </span>
    </span>
  ) : null;
  const face = (
    <>
      <AssistantIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {!iconAlone && (
        <span className="whitespace-nowrap" data-testid="topbar-ai-assistant-text">
          {label}
        </span>
      )}
      {marker}
    </>
  );
  const shared = {
    variant: 'outline' as const,
    size: 'sm' as const,
    className: cn(
      'relative shrink-0',
      // 28 px from 768 px up, as the group's other buttons (objectstack#43759).
      phone ? 'size-11 p-0' : iconAlone ? 'size-7 p-0' : 'h-7 gap-1.5 px-2.5',
      control?.expanded && 'bg-accent text-accent-foreground',
      className,
    ),
    'aria-label': iconAlone ? label : undefined,
    'aria-keyshortcuts': mac ? ASK_AI_MAC_KEY_SHORTCUTS : undefined,
    'data-icon-only': iconAlone ? 'true' : 'false',
  };
  const button = control ? (
    <Button
      {...shared}
      // Opening is `useAskAiEntry`'s no-target arm, the drawer's own toggle;
      // read straight off the handle so the button needs no router.
      onClick={control.toggle}
      aria-pressed={control.expanded}
      aria-describedby={planPending ? markerId : undefined}
      data-testid="topbar-ai-assistant"
    >
      {face}
    </Button>
  ) : (
    <Button {...shared} asChild>
      <Link to="/ai" data-testid="topbar-ai-assistant" aria-describedby={planPending ? markerId : undefined}>
        {face}
      </Link>
    </Button>
  );
  // The tooltip adds what the face does not show: the words, when the icon
  // stands alone, and the shortcut, on a Mac. With neither there is none.
  if (!iconAlone && !mac) return button;
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="bottom" className="flex items-center gap-2" data-testid="topbar-ai-assistant-tooltip">
          <span>{label}</span>
          {mac && (
            <span className="inline-flex items-center gap-1" data-testid="topbar-ai-assistant-shortcut">
              {ASK_AI_MAC_KEYCAPS.map((cap) => (
                <Kbd key={cap}>{cap}</Kbd>
              ))}
            </span>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
