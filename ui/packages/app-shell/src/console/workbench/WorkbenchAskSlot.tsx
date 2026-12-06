// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's ask-AI box: under the greeting, above the today
 * section, the full width of the page (objectstack#39878, its first slice).
 *
 * A question typed here and sent (Enter, or the send button) opens the
 * console's right-side drawer on a new `ask` conversation whose first message
 * is that question; the workbench stays where it is (objectstack#34608: AI
 * lives only in the drawer). The question rides the drawer's in-memory
 * handoff (`ChatDockControl.open`), never the address or storage. Under a
 * layout with no drawer, `useOpenAssistant` goes to the pre-drawer address
 * with the handoff in navigation state, which the console routes back into
 * the drawer.
 *
 * The scope is every app: the workbench is a built-in app, so the drawer
 * opened here is app-less (`ambientAppPackage`) and the conversation is filed
 * under no app, i.e. under 「All」 in the history.
 *
 * Drawn only where the runtime deploys the `ask` agent; with none the slot
 * collapses (`empty:hidden`). Suggestions and attachments are later slices.
 *
 * @module
 */

import * as React from 'react';
import { ArrowUp, MessageCircle } from 'lucide-react';
import { Button, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useOpenAssistant } from '../../layout/chatDockControl.js';
import { useHomeAiAvailability } from '../home/HomePage.js';

/** Lines the box grows to before it scrolls. */
const MAX_LINES = 6;

export function WorkbenchAskSlot() {
  const { askAvailable } = useHomeAiAvailability();
  return (
    <section data-testid="workbench-ask-slot" data-workbench-slot="ask-ai" className="empty:hidden">
      {askAvailable && <WorkbenchAskBox />}
    </section>
  );
}

/** The box itself: a growing text area and its send button. */
export function WorkbenchAskBox() {
  const { t } = useObjectTranslation();
  const openAssistant = useOpenAssistant();
  const [text, setText] = React.useState('');
  const boxRef = React.useRef<HTMLTextAreaElement>(null);
  const question = text.trim();

  // Grow with the text, up to MAX_LINES, then scroll.
  React.useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = 'auto';
    const lineHeight = Number.parseFloat(getComputedStyle(box).lineHeight) || 24;
    box.style.height = `${Math.min(box.scrollHeight, lineHeight * MAX_LINES)}px`;
  }, [text]);

  const send = () => {
    if (!question) return;
    openAssistant({ agent: 'ask', fresh: true }, { handoffPrompt: question });
    setText('');
  };

  const label = t('home.askAI', { defaultValue: 'Ask AI' });
  return (
    <form
      data-testid="workbench-ask-box"
      className={cn(
        'flex items-end gap-2 rounded-xl border bg-card px-3 py-2 shadow-sm transition-shadow',
        'focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20',
      )}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <MessageCircle className="mb-2.5 h-5 w-5 shrink-0 text-muted-foreground max-sm:mb-3" aria-hidden="true" />
      <textarea
        ref={boxRef}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter sends, Shift+Enter breaks the line. An Enter that ends an
          // IME composition (pinyin, kana) commits the text and sends nothing.
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          send();
        }}
        aria-label={label}
        placeholder={t('workbench.ask.placeholder', {
          defaultValue: 'Ask about your data, or have AI do something for you…',
        })}
        className={cn(
          'min-h-10 flex-1 resize-none bg-transparent py-2 text-base leading-6 outline-none',
          'placeholder:text-muted-foreground max-sm:min-h-11 max-sm:py-2.5',
        )}
        data-testid="workbench-ask-input"
      />
      <Button
        type="submit"
        size="icon"
        disabled={!question}
        aria-label={t('workbench.ask.send', { defaultValue: 'Ask' })}
        className="mb-0.5 size-9 shrink-0 rounded-lg max-sm:size-11"
        data-testid="workbench-ask-send"
      >
        <ArrowUp className="h-4 w-4" aria-hidden="true" />
      </Button>
    </form>
  );
}
