// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's ask-AI box: under the greeting, above the today
 * section, the full width of the page (objectstack#39878).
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
 * Under the box, up to four suggested questions from the person's own state
 * (`workbenchAskSuggestions.ts` holds the rules): an overdue task, a pending
 * approval, the questions the installed apps declare, and one building
 * suggestion for an administrator who may build. A chip sends its question
 * the way the box does; the building one opens the build agent instead. No
 * chip on an environment with no product app. The sources are the readers the
 * workbench home already uses: the task column's (`useWorkbenchTasks`) and the
 * shared approvals feed (`useHomeInbox`).
 *
 * Files attached in the box (its paperclip; the drawer composer's accept
 * list and size limit, from `@object-ui/plugin-chatbot/core`) go with the
 * question. A picked file the composer would refuse is refused here in the
 * composer's words, in its amber band. Attached files ride the same handoff,
 * and the drawer's composer sends them with the thread's first message as it
 * sends any message's attachments, naming a file it cannot read in the turn.
 * A chip sends the attached files with its question too.
 *
 * Drawn only where the runtime deploys the `ask` agent; with none the slot
 * collapses (`empty:hidden`), and nothing behind the chips is read. The same
 * slot sits above the workbench's menu on a phone (`PhoneAppHome`).
 *
 * @module
 */

import * as React from 'react';
import { ArrowUp, Paperclip, Sparkles, X } from 'lucide-react';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { Button, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useSpecUiRenderSchemasWhen } from '@object-ui/react';
import {
  AttachmentRefusedNotice,
  CHAT_COMPOSER_ACCEPTED_FILE_TYPES,
  CHAT_COMPOSER_MAX_FILE_SIZE,
  sortComposerFiles,
  useAttachmentRefusalNotice,
} from '@object-ui/plugin-chatbot/core';
import { AssistantIcon } from '../../layout/assistantIcon.js';
import { useOpenAssistant } from '../../layout/chatDockControl.js';
import type { BuilderHandoffState } from '../../layout/chatDockTarget.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { useHomeInbox } from '../../hooks/useHomeInbox.js';
import { useLauncherApps } from '../../hooks/useLauncherApps.js';
import { isProductApp } from '../../utils/homePath.js';
import { useHomeAiAvailability } from '../home/HomePage.js';
import { useWorkbenchTasks, type WorkbenchTasksReading } from './WorkbenchTaskColumn.js';
import {
  appDeclaredAskQuestions,
  appsDeclareAskCopy,
  overdueTaskCount,
  workbenchAskSuggestions,
  type WorkbenchAskSuggestion,
} from './workbenchAskSuggestions.js';

/** Lines the box grows to before it scrolls. */
const MAX_LINES = 6;

/**
 * `tasks` is the reading of a page that already asked `sys_task`
 * (`WorkbenchHomePage`); with none (`PhoneAppHome`) the chips read for
 * themselves.
 */
export function WorkbenchAskSlot({
  className,
  tasks,
}: { className?: string; tasks?: WorkbenchTasksReading } = {}) {
  const { askAvailable, buildAvailable } = useHomeAiAvailability();
  return (
    <section data-testid="workbench-ask-slot" data-workbench-slot="ask-ai" className={cn('empty:hidden', className)}>
      {askAvailable && <WorkbenchAsk buildAvailable={buildAvailable} tasks={tasks} />}
    </section>
  );
}

/**
 * The box and its suggestions: both ask through the drawer, on a new thread,
 * with the files attached in the box, which leave the box with the question.
 */
function WorkbenchAsk({ buildAvailable, tasks }: { buildAvailable: boolean; tasks?: WorkbenchTasksReading }) {
  const openAssistant = useOpenAssistant();
  const suggestions = useWorkbenchAskSuggestions(buildAvailable, tasks);
  const [files, setFiles] = React.useState<File[]>([]);
  const handoff = (prompt: string): BuilderHandoffState => {
    setFiles([]);
    return files.length > 0 ? { handoffPrompt: prompt, files } : { handoffPrompt: prompt };
  };
  const ask = (question: string) => openAssistant({ agent: 'ask', fresh: true }, handoff(question));
  const pick = (suggestion: WorkbenchAskSuggestion) =>
    openAssistant({ agent: suggestion.kind === 'build' ? 'build' : 'ask', fresh: true }, handoff(suggestion.text));
  return (
    <div className="flex flex-col gap-2.5">
      <WorkbenchAskBox onAsk={ask} files={files} onFilesChange={setFiles} />
      <WorkbenchAskSuggestions suggestions={suggestions} onPick={pick} />
    </div>
  );
}

/**
 * The chips for the person's state now: the readers' answers handed to
 * `workbenchAskSuggestions`. A count is used only once its read has answered,
 * and no chip is offered while the launcher's first read is out.
 */
function useWorkbenchAskSuggestions(
  buildAvailable: boolean,
  given: WorkbenchTasksReading | undefined,
): WorkbenchAskSuggestion[] {
  const { t } = useObjectTranslation();
  const { apps } = useMetadata();
  const launcher = useLauncherApps(apps);
  const { isAdmin } = useWorkspaceAdminStatus();
  const canAuthor = useCanAuthorMetadata();
  const { pendingApprovalsCount, pendingApprovalsStatus } = useHomeInbox();
  const own = useWorkbenchTasks({ read: !given });
  const tasks = given ?? own;
  const productApps = launcher.pending ? [] : launcher.apps.filter(isProductApp);
  // The schema the apps' declared questions are judged by, loaded on demand
  // (#40029): suspends only when an app declares them.
  const askCopySchemas = useSpecUiRenderSchemasWhen(appsDeclareAskCopy(productApps));
  return workbenchAskSuggestions(
    {
      hasProductApp: productApps.length > 0,
      overdueTaskCount: overdueTaskCount(tasks),
      pendingApprovalCount: pendingApprovalsStatus === 'ready' ? pendingApprovalsCount : 0,
      appQuestions: appDeclaredAskQuestions(productApps, askCopySchemas),
      mayBuild: isAdmin && canAuthor && buildAvailable,
    },
    t,
  );
}

/** The suggested questions, one chip each; nothing is drawn when there are none. */
function WorkbenchAskSuggestions({
  suggestions,
  onPick,
}: {
  suggestions: readonly WorkbenchAskSuggestion[];
  onPick: (suggestion: WorkbenchAskSuggestion) => void;
}) {
  const { t } = useObjectTranslation();
  if (suggestions.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t('console.ai.suggestionsLabel', { defaultValue: 'Suggested questions' })}
      className="flex flex-wrap gap-2"
      data-testid="workbench-ask-suggestions"
    >
      {suggestions.map((suggestion, index) => (
        <Button
          key={`${index}:${suggestion.text}`}
          type="button"
          variant="outline"
          className={cn(
            'h-auto min-h-8 max-w-full whitespace-normal break-words rounded-full border-border/60 px-3 py-1',
            'text-start text-xs font-normal text-muted-foreground hover:text-foreground max-sm:min-h-11',
          )}
          onClick={() => onPick(suggestion)}
          data-testid="workbench-ask-suggestion"
          data-kind={suggestion.kind}
        >
          {suggestion.kind === 'build' && <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          {suggestion.text}
        </Button>
      ))}
    </div>
  );
}

/**
 * The box itself: a growing text area, its attach button with the files
 * attached so far (each with a way to remove it), and its send button. A
 * question is needed to send; the files go with it. With no `onFilesChange`
 * the box attaches nothing.
 */
export function WorkbenchAskBox({
  onAsk,
  files = [],
  onFilesChange,
}: {
  onAsk: (question: string) => void;
  files?: readonly File[];
  onFilesChange?: (files: File[]) => void;
}) {
  const { t } = useObjectTranslation();
  const [text, setText] = React.useState('');
  const boxRef = React.useRef<HTMLTextAreaElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const question = text.trim();
  const refusal = useAttachmentRefusalNotice({
    acceptedFileTypes: CHAT_COMPOSER_ACCEPTED_FILE_TYPES,
    maxFileSize: CHAT_COMPOSER_MAX_FILE_SIZE,
  });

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
    onAsk(question);
    setText('');
    refusal.dismiss();
  };

  const label = t('home.askAI', { defaultValue: 'Ask AI' });
  const attachLabel = t('chatbot.composer.addAttachment', { defaultValue: 'Add attachment' });
  const removeLabel = t('detail.removeAttachment', { defaultValue: 'Remove attachment' });
  return (
    <div className="flex flex-col gap-1.5">
      <form
        data-testid="workbench-ask-box"
        className={cn(
          'flex flex-col gap-1.5 rounded-xl border bg-card px-3 py-2 shadow-sm transition-shadow',
          'focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20',
        )}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {onFilesChange && files.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 pt-1" data-testid="workbench-ask-attachments">
            {files.map((file, index) => (
              <li
                key={`${index}:${file.name}`}
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border bg-muted/40 py-0.5 pe-0.5 ps-2.5 text-xs text-muted-foreground"
                data-testid="workbench-ask-attachment"
              >
                <span className="truncate" title={file.name}>
                  {file.name}
                </span>
                <button
                  type="button"
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-sm:size-8"
                  aria-label={removeLabel}
                  title={removeLabel}
                  onClick={() => onFilesChange(files.filter((_, at) => at !== index))}
                  data-testid="workbench-ask-attachment-remove"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2">
          <AssistantIcon className="mb-2.5 h-5 w-5 shrink-0 text-muted-foreground max-sm:mb-3" aria-hidden="true" />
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
          {onFilesChange && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={CHAT_COMPOSER_ACCEPTED_FILE_TYPES}
                className="hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  // The picker's accept list is a hint the person can switch off,
                  // so the box sorts the pick the way the drawer composer does.
                  const { accepted, refusals } = sortComposerFiles(Array.from(e.currentTarget.files ?? []), {
                    acceptedFileTypes: CHAT_COMPOSER_ACCEPTED_FILE_TYPES,
                    maxFileSize: CHAT_COMPOSER_MAX_FILE_SIZE,
                  });
                  // Cleared, so picking the same file again is a change too.
                  e.currentTarget.value = '';
                  refusals.forEach(refusal.report);
                  if (accepted.length > 0) onFilesChange([...files, ...accepted]);
                }}
                data-testid="workbench-ask-file-input"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={attachLabel}
                title={attachLabel}
                onClick={() => fileInputRef.current?.click()}
                className="mb-0.5 size-9 shrink-0 rounded-lg text-muted-foreground max-sm:size-11"
                data-testid="workbench-ask-attach"
              >
                <Paperclip className="h-4 w-4" aria-hidden="true" />
              </Button>
            </>
          )}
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
        </div>
      </form>
      {refusal.notice !== null && <AttachmentRefusedNotice text={refusal.notice} onClose={refusal.dismiss} />}
    </div>
  );
}
