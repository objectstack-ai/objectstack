/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the chat composer takes as an attachment, and how it tells the user
 * about a file it refuses. One implementation for every box that starts or
 * continues a chat: `ChatbotEnhanced`'s composer, and a host's own first
 * question box built from the same `PromptInput` (objectstack#39239: the app
 * AI page's home state), so both accept the same files and refuse the rest in
 * the same words.
 */
import * as React from 'react';
import { useObjectTranslation, useSafeTranslate } from '@object-ui/i18n';
import type { PromptInputMessage } from '../elements/prompt-input';
import { ComposerNotice, formatSizeLimit } from './composerNotices';

/**
 * The files the composer attaches, in the HTML `accept` grammar. Spreadsheets
 * are included (cloud#797 WS3): the chat parses .xlsx/.xlsm/.csv/.tsv
 * attachments locally and briefs the agent, and an accept list without them
 * made that whole flow unreachable (the type filter refused the file first).
 * Images are the only files uploaded and sent to the model; PDF and Word are
 * not offered, and a dropped or pasted one is refused by this filter.
 */
export const CHAT_COMPOSER_ACCEPTED_FILE_TYPES = 'image/*,.txt,.csv,.tsv,.xlsx,.xlsm';

/** The composer's per-file size limit: 10 MiB. */
export const CHAT_COMPOSER_MAX_FILE_SIZE = 10 * 1024 * 1024;

/** A refusal `PromptInput` reports through its `onError`. */
export interface ComposerAttachmentRefusal {
  code: string;
  message: string;
  files?: File[];
}

/**
 * A pick made outside `PromptInput` (a host's native file input) sorted the
 * way `PromptInput` sorts one: a file whose type `acceptedFileTypes` does not
 * admit is refused with the code `accept`, an admitted file over `maxFileSize`
 * with `max_file_size`, and the rest are `accepted`. Each refusal names its
 * files, so it goes straight to {@link useAttachmentRefusalNotice}'s `report`.
 * `acceptedFileTypes` is read in the HTML `accept` grammar the picker uses: a
 * `.ext` token matches the end of the file name, a `type/*` token the MIME
 * prefix, any other token the MIME type exactly, all case-insensitive; an
 * empty list admits every type.
 */
export function sortComposerFiles(
  files: readonly File[],
  { acceptedFileTypes, maxFileSize }: { acceptedFileTypes: string; maxFileSize: number },
): { accepted: File[]; refusals: ComposerAttachmentRefusal[] } {
  const tokens = acceptedFileTypes
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const admits = (file: File) => {
    if (tokens.length === 0) return true;
    const name = file.name.toLowerCase();
    const mime = (file.type || '').toLowerCase();
    return tokens.some((token) =>
      token.startsWith('.') ? name.endsWith(token) : token.endsWith('/*') ? mime.startsWith(token.slice(0, -1)) : mime === token,
    );
  };
  const wrongType = files.filter((f) => !admits(f));
  const admitted = files.filter(admits);
  const oversized = admitted.filter((f) => f.size > maxFileSize);
  const refusals: ComposerAttachmentRefusal[] = [];
  if (wrongType.length > 0) {
    refusals.push({ code: 'accept', message: 'Some files do not match the accepted types.', files: wrongType });
  }
  if (oversized.length > 0) {
    refusals.push({ code: 'max_file_size', message: 'Some files exceed the maximum size.', files: oversized });
  }
  return { accepted: admitted.filter((f) => f.size <= maxFileSize), refusals };
}

/** The original `File`s of a submitted `PromptInput` message, in the order they were attached. */
export function promptMessageFiles(message: PromptInputMessage): File[] {
  return message.files
    .map((part) => (part as unknown as { file?: File }).file)
    .filter((file): file is File => Boolean(file));
}

/**
 * objectstack#34463, objectstack#35276 — a picked, pasted or dropped file the
 * composer refuses is named to the user: over the size limit with the limit,
 * of a type `acceptedFileTypes` does not admit with the accepted list.
 * Refusals reported by ONE pick (a wrong-type file and an over-size one) all
 * show: the sentences of the same tick are joined. A later refusal replaces
 * the notice; `dismiss` clears it (the next send, or the notice's close).
 *
 * `report` is `PromptInput`'s `onError`; `notice` is the text to draw with
 * {@link AttachmentRefusedNotice}, `null` when there is none.
 */
export function useAttachmentRefusalNotice({
  acceptedFileTypes,
  maxFileSize,
}: {
  acceptedFileTypes: string;
  maxFileSize: number;
}): { notice: string | null; report: (refusal: ComposerAttachmentRefusal) => void; dismiss: () => void } {
  const { t, language } = useObjectTranslation();
  const [notice, setNotice] = React.useState<string | null>(null);
  const tickRef = React.useRef<string[] | null>(null);
  const report = React.useCallback(
    (e: ComposerAttachmentRefusal) => {
      let sentence: string | null = null;
      if (e.code === 'max_file_size' && e.files?.length) {
        sentence = t('chatbot.composer.fileTooLarge', {
          files: e.files.map((f) => f.name).join(', '),
          limit: formatSizeLimit(maxFileSize, language),
          defaultValue: 'Too large to attach (limit {{limit}}): {{files}}',
        });
      } else if (e.code === 'accept' && e.files?.length) {
        // The any-picture wildcard is an internal pattern, so it reads as the
        // word the picture and file fields use; every other token is shown as
        // declared.
        const allowed = acceptedFileTypes
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((token) =>
            token.toLowerCase() === 'image/*' ? t('fields.file.acceptImages', { defaultValue: 'images' }) : token,
          )
          .join(', ');
        sentence = t('fields.file.typeNotAccepted', {
          name: e.files.map((f) => f.name).join(', '),
          accept: allowed,
          defaultValue: '"{{name}}" is not an accepted file type ({{accept}})',
        });
      }
      if (sentence === null) {
        console.warn('[plugin-chatbot] prompt-input error', e);
        return;
      }
      if (tickRef.current === null) {
        const tick: string[] = [];
        tickRef.current = tick;
        queueMicrotask(() => {
          if (tickRef.current === tick) tickRef.current = null;
        });
      }
      tickRef.current.push(sentence);
      setNotice(tickRef.current.join(' '));
    },
    [t, maxFileSize, language, acceptedFileTypes],
  );
  const dismiss = React.useCallback(() => setNotice(null), []);
  return { notice, report, dismiss };
}

/** The amber band that names the refused files, with a close button. */
export function AttachmentRefusedNotice({ text, onClose }: { text: string; onClose: () => void }) {
  const tt = useSafeTranslate();
  return (
    <ComposerNotice
      text={text}
      testId="chat-attachment-refused"
      closeLabel={tt('common.close', 'Close')}
      onClose={onClose}
    />
  );
}
