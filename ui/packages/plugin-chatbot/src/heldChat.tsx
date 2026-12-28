/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chat block on a page drawn in a preview (objectstack#46387): shown as on
 * the page, and nothing in it reaches the assistant. A chat sends with a fetch
 * of its own, which the preview's read-only data source and held actions do not
 * reach, so the three chat blocks hold themselves. Outside a preview both
 * exports change nothing.
 */
import * as React from 'react';
import { usePreviewMode } from '@object-ui/react';
import { useChatWordsTranslation } from './chatWords';
import { useObjectChat, type UseObjectChatOptions, type UseObjectChatReturn } from './useObjectChat';

const nothing = () => {};

/** `useObjectChat` for a chat block: in a preview, sending, retrying, continuing and clearing do nothing. */
export function useBlockChat(options: UseObjectChatOptions): UseObjectChatReturn {
  const chat = useObjectChat(options);
  if (!usePreviewMode()) return chat;
  return {
    ...chat,
    sendMessage: nothing,
    reload: nothing,
    resumeTurn: chat.resumeTurn && nothing,
    clear: nothing,
  };
}

/** The chat itself: in a preview, under one sentence that says why, and it cannot be pressed or typed in. */
export function HeldChat({ children }: { children: React.ReactNode }) {
  return usePreviewMode() ? <Held>{children}</Held> : <>{children}</>;
}

function Held({ children }: { children: React.ReactNode }) {
  const { t } = useChatWordsTranslation();
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="chat-held-in-preview">
      <p className="px-3 py-1.5 text-xs text-muted-foreground">{t('chatWords.notSentInPreview')}</p>
      <div inert className="min-h-0 flex-1">
        {children}
      </div>
    </div>
  );
}
