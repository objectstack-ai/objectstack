/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import type { GetTargetScrollTop, StickToBottomContext } from 'use-stick-to-bottom';

/**
 * An empty conversation is read from its top; one with messages follows its end.
 *
 * Both are drawn in the same `<Conversation>`, whose `StickToBottom` scrolls to
 * its target when it opens and whenever its content grows. This returns that
 * target: the top while the conversation is empty, the library's own target
 * (the end) once it has a message. The scroll area is the same element
 * throughout, so nothing remounts at the first message.
 *
 * `StickToBottom` keeps the function of its FIRST render, so what it answers
 * comes from a ref.
 */
export function useEmptyConversationAtTop(
  isEmpty: boolean,
  conversationRef: React.RefObject<StickToBottomContext | null>,
): GetTargetScrollTop {
  const isEmptyRef = React.useRef(isEmpty);

  React.useLayoutEffect(() => {
    const wasEmpty = isEmptyRef.current;
    isEmptyRef.current = isEmpty;
    // A conversation cleared in place still has the thread's scroll position.
    // Set through the library's own state, so it is not read as the user
    // scrolling up, which would stop the next answer from being followed.
    const conversation = conversationRef.current;
    if (isEmpty && !wasEmpty && conversation) conversation.state.scrollTop = 0;
  }, [isEmpty, conversationRef]);

  return React.useCallback<GetTargetScrollTop>(
    (endOfContent) => (isEmptyRef.current ? 0 : endOfContent),
    [],
  );
}
