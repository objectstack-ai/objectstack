/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chat block on a page drawn in a preview (objectstack#46387), or on a page
 * of an app in Design mode (objectstack#46474): shown as on the page, and
 * nothing in it reaches the assistant. A chat sends with a fetch of its own,
 * which the read-only data source and held actions of either do not reach, so
 * the three chat blocks hold themselves. Everywhere else both exports change
 * nothing.
 */
import * as React from 'react';
import { useAppDesignMode, usePreviewMode } from '@object-ui/react';
import { useChatWordsTranslation } from './chatWords';
import { useObjectChat, type UseObjectChatOptions, type UseObjectChatReturn } from './useObjectChat';

const nothing = () => {};

/** Where the chat is held, a preview before Design mode; `null` where it sends. */
function useChatHold(): 'preview' | 'design-mode' | null {
  const previewing = usePreviewMode();
  const designing = useAppDesignMode();
  return previewing ? 'preview' : designing ? 'design-mode' : null;
}

/** `useObjectChat` for a chat block: held, sending, retrying, continuing and clearing do nothing. */
export function useBlockChat(options: UseObjectChatOptions): UseObjectChatReturn {
  const chat = useObjectChat(options);
  if (!useChatHold()) return chat;
  return {
    ...chat,
    sendMessage: nothing,
    reload: nothing,
    resumeTurn: chat.resumeTurn && nothing,
    clear: nothing,
  };
}

/** The chat itself: held, under one sentence that says why, and it cannot be pressed or typed in. */
export function HeldChat({ children }: { children: React.ReactNode }) {
  const hold = useChatHold();
  return hold ? <Held hold={hold}>{children}</Held> : <>{children}</>;
}

function Held({ hold, children }: { hold: 'preview' | 'design-mode'; children: React.ReactNode }) {
  const { t } = useChatWordsTranslation();
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid={`chat-held-in-${hold}`}>
      <p className="px-3 py-1.5 text-xs text-muted-foreground">
        {t(hold === 'preview' ? 'chatWords.notSentInPreview' : 'chatWords.notSentInDesignMode')}
      </p>
      <div inert className="min-h-0 flex-1">
        {children}
      </div>
    </div>
  );
}
