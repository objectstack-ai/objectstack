/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The attachments drawn in a user's own bubble (objectstack#39249).
 *
 * - A stored image is a thumbnail and any other stored file a chip with its
 *   name; each is a link that opens the stored file's address in a new tab
 *   (the console's storage door, which serves the file to its uploader).
 * - A spreadsheet read in the page is a chip with its name and no link: its
 *   bytes never left the page, so there is nothing stored to open.
 * - A file that was not sent is a muted chip, and under the chips one
 *   sentence per reason says, in the console's language, which files were not
 *   sent and why. The words the agent was given about them are never drawn.
 */
import * as React from 'react';
import { AlertCircle, Paperclip } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { cn } from '@object-ui/components';
import { formatSizeLimit } from './composerNotices';
import type { ChatLocalAttachment, ChatLocalAttachmentState, ChatMessageAttachment } from './userTurn';

/** The file types the chat reads, as the sentence for an unsupported file names them. */
const READABLE_TYPES = 'PNG, JPEG, GIF, WebP, PDF, Excel, CSV';

const CHIP =
  'inline-flex h-8 max-w-[16rem] items-center gap-1.5 rounded-md border border-border bg-background px-2 text-sm font-medium';

/** The reasons a file was not sent or not read, in the order their sentences are drawn. */
const REFUSED: readonly Exclude<ChatLocalAttachmentState, 'read_in_page'>[] = [
  'too_large',
  'unsupported',
  'upload_failed',
  'not_read',
];

export interface UserAttachmentsProps {
  attachments?: readonly ChatMessageAttachment[];
  localAttachments?: readonly ChatLocalAttachment[];
  /** The upload cap the too-large sentence names. */
  maxFileSize: number;
}

export function UserAttachments({ attachments = [], localAttachments = [], maxFileSize }: UserAttachmentsProps) {
  const { t, language } = useObjectTranslation();
  if (attachments.length === 0 && localAttachments.length === 0) return null;

  const namesIn = (state: ChatLocalAttachmentState) =>
    localAttachments.filter((f) => f.state === state).map((f) => f.name);
  const sentence = (state: (typeof REFUSED)[number], names: string[]): string => {
    const files = names.join(', ');
    switch (state) {
      case 'too_large':
        return t('chatbot.composer.fileTooLarge', {
          files,
          limit: formatSizeLimit(maxFileSize, language),
          defaultValue: 'Too large to attach (limit {{limit}}): {{files}}',
        });
      case 'unsupported':
        return t('fields.file.typeNotAccepted', {
          name: files,
          accept: READABLE_TYPES,
          defaultValue: '"{{name}}" is not an accepted file type ({{accept}})',
        });
      case 'upload_failed':
        return t('chatbot.attachment.uploadFailed', {
          files,
          defaultValue: 'Not sent, the upload failed: {{files}}',
        });
      case 'not_read':
        return t('chatbot.attachment.notRead', { files, defaultValue: 'Not read: {{files}}' });
    }
  };
  const refusals = REFUSED.map((state) => ({ state, names: namesIn(state) })).filter((r) => r.names.length > 0);

  return (
    <div className="flex flex-col items-end gap-1.5" data-testid="user-attachments">
      <div className="flex flex-wrap justify-end gap-2">
        {attachments.map((file, i) => {
          const name = file.filename || file.url.split('/').pop() || file.url;
          const isImage = file.mediaType.startsWith('image/');
          return (
            <a
              key={`file-${i}-${file.url}`}
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              title={name}
              data-testid={isImage ? 'user-attachment-image' : 'user-attachment-file'}
              className={isImage ? 'block overflow-hidden rounded-lg border border-border' : cn(CHIP, 'hover:bg-accent')}
            >
              {isImage ? (
                <img src={file.url} alt={name} className="size-24 object-cover" width={96} height={96} />
              ) : (
                <>
                  <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{name}</span>
                </>
              )}
            </a>
          );
        })}
        {localAttachments.map((file, i) => {
          const sent = file.state === 'read_in_page';
          return (
            <span
              key={`local-${i}-${file.name}`}
              title={file.name}
              data-testid="user-attachment-local"
              data-state={file.state}
              className={cn(CHIP, !sent && 'border-dashed text-muted-foreground')}
            >
              {sent ? (
                <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <AlertCircle className="size-3.5 shrink-0" aria-hidden />
              )}
              <span className="truncate">{file.name}</span>
            </span>
          );
        })}
      </div>
      {refusals.map(({ state, names }) => (
        <p
          key={state}
          className="text-xs text-muted-foreground"
          data-testid="user-attachment-refused"
          data-state={state}
        >
          {sentence(state, names)}
        </p>
      ))}
    </div>
  );
}
