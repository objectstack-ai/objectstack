// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39249 — the user's own bubble shows the person's words and the
 * turn's files, never the text the agent alone was given about them.
 *
 * ## Real subjects
 *
 * `userTurnParts` (the parts `useObjectChat` hands the AI SDK), the REAL
 * mapper (`uiMessageToChatMessage`, the UIMessage → bubble message step) and
 * the REAL `<ChatbotEnhanced>` bubble. No stand-ins: each message drawn here
 * is the mapper's output for the parts the send builds.
 *
 * Pins:
 *  - the parts: the files, the words, then the model note as its own text
 *    part carrying the model-note mark (a blank line before it only when
 *    there are words), then the local attachments;
 *  - an image and no words: the bubble draws the thumbnail, opening the
 *    stored file, and none of the model note;
 *  - words and a PDF: the words, and a chip naming the file that opens it;
 *  - files not sent: a chip per file and one readable sentence per reason,
 *    never the model's wording; a spreadsheet read in the page is a chip
 *    with no link;
 *  - CONTROL: a turn with words only draws the words and no attachment row;
 *  - only a stored chat attachment is drawn: a file part without
 *    `providerMetadata.objectstack.fileId`, or whose url is `data:`, `blob:`,
 *    `javascript:`, protocol-relative or another scheme, draws nothing; a
 *    same-origin path and an `https:` url do (control).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { uiMessageToChatMessage } from '../mapMessages';
import {
  LOCAL_ATTACHMENTS_PART_TYPE,
  MODEL_NOTE_PROVIDER_METADATA,
  userTurnParts,
  type ChatFilePart,
  type ChatTurnExtras,
} from '../chat/userTurn';

afterEach(cleanup);

const IMAGE_URL = 'https://console.example.test/api/v1/storage/files/file-receipt';
const PDF_URL = 'https://console.example.test/api/v1/storage/files/file-invoice';
const MODEL_NOTE = '(These attachments failed to upload, and their content was not read: broken.png.)';

const image: ChatFilePart = {
  type: 'file',
  mediaType: 'image/png',
  filename: 'receipt.png',
  url: IMAGE_URL,
  providerMetadata: { objectstack: { fileId: 'file-receipt' } },
};
const pdf: ChatFilePart = {
  type: 'file',
  mediaType: 'application/pdf',
  filename: 'invoice.pdf',
  url: PDF_URL,
  providerMetadata: { objectstack: { fileId: 'file-invoice' } },
};

/** The bubble message for the user turn the send would build. */
function userTurn(text: string, files: ChatFilePart[], extras?: ChatTurnExtras) {
  return uiMessageToChatMessage({ id: 'u1', role: 'user', parts: userTurnParts(text, files, extras) as never });
}

function drawBubble(text: string, files: ChatFilePart[], extras?: ChatTurnExtras): HTMLElement {
  const { container } = render(<ChatbotEnhanced messages={[userTurn(text, files, extras)]} />);
  return container.querySelector('.is-user') as HTMLElement;
}

describe('the parts of a user turn (objectstack#39249)', () => {
  it('sends the files, the words, the marked model note and the local attachments, in that order', () => {
    const parts = userTurnParts('Fill a claim', [image], {
      modelNote: MODEL_NOTE,
      localAttachments: [{ name: 'broken.png', state: 'upload_failed' }],
    });
    expect(parts).toEqual([
      image,
      { type: 'text', text: 'Fill a claim' },
      { type: 'text', text: `\n\n${MODEL_NOTE}`, providerMetadata: MODEL_NOTE_PROVIDER_METADATA },
      { type: LOCAL_ATTACHMENTS_PART_TYPE, data: { files: [{ name: 'broken.png', state: 'upload_failed' }] } },
    ]);
  });

  it('a turn with no words sends no words part, and its note carries no leading blank line', () => {
    expect(userTurnParts('', [image], undefined)).toEqual([image]);
    expect(userTurnParts('', [], { modelNote: `\n\n${MODEL_NOTE}` })).toEqual([
      { type: 'text', text: MODEL_NOTE, providerMetadata: MODEL_NOTE_PROVIDER_METADATA },
    ]);
  });

  it("the server still reads every text part, so the model gets the words and the note", () => {
    // The chat route joins a user message's text parts as they are (cloud
    // `normalizeMessage`); the mark is on the part, and the text is intact.
    const parts = userTurnParts('Fill a claim', [], { modelNote: MODEL_NOTE });
    const joined = parts.map((p) => ('text' in p ? p.text : '')).join('');
    expect(joined).toBe(`Fill a claim\n\n${MODEL_NOTE}`);
  });
});

describe("the user's bubble draws the words and the files, never the model note (objectstack#39249)", () => {
  it('an image and no words: a thumbnail opening the stored file, and no note text', () => {
    const bubble = drawBubble('', [image], { modelNote: 'The user attached receipt.png for the agent.' });

    const link = within(bubble).getByTestId('user-attachment-image');
    expect(link).toHaveAttribute('href', IMAGE_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(within(link).getByRole('img')).toHaveAttribute('src', IMAGE_URL);
    expect(within(link).getByRole('img')).toHaveAttribute('alt', 'receipt.png');
    expect(bubble).not.toHaveTextContent('The user attached');
    expect(bubble).not.toHaveTextContent('agent');
  });

  it('words and a PDF: the words, and a chip naming the file that opens it', () => {
    const bubble = drawBubble('Fill a claim from this', [pdf]);

    expect(bubble).toHaveTextContent('Fill a claim from this');
    const chip = within(bubble).getByTestId('user-attachment-file');
    expect(chip).toHaveTextContent('invoice.pdf');
    expect(chip).toHaveAttribute('href', PDF_URL);
    expect(within(bubble).queryByTestId('user-attachment-image')).toBeNull();
  });

  it('files not sent: a chip each and a readable sentence per reason, never the model wording', () => {
    const bubble = drawBubble('Read these', [image], {
      modelNote: `${MODEL_NOTE}\n\n(These attachments are over the 10 MB cap, were not uploaded, and their content was not read: huge.jpg.)`,
      localAttachments: [
        { name: 'claims.csv', state: 'read_in_page' },
        { name: 'huge.jpg', state: 'too_large' },
        { name: 'notes.docx', state: 'unsupported' },
        { name: 'broken.png', state: 'upload_failed' },
      ],
    });

    const chips = within(bubble).getAllByTestId('user-attachment-local');
    expect(chips.map((c) => [c.textContent, c.getAttribute('data-state')])).toEqual([
      ['claims.csv', 'read_in_page'],
      ['huge.jpg', 'too_large'],
      ['notes.docx', 'unsupported'],
      ['broken.png', 'upload_failed'],
    ]);
    // Read in the page: nothing stored to open.
    expect(chips[0].closest('a')).toBeNull();

    const sentences = within(bubble).getAllByTestId('user-attachment-refused');
    expect(sentences.map((s) => s.getAttribute('data-state'))).toEqual(['too_large', 'unsupported', 'upload_failed']);
    expect(sentences[0]).toHaveTextContent('huge.jpg');
    expect(sentences[0]).toHaveTextContent(/10\s?MB/);
    expect(sentences[1]).toHaveTextContent('notes.docx');
    expect(sentences[2]).toHaveTextContent('broken.png');
    expect(bubble).not.toHaveTextContent('content was not read');
    expect(bubble).not.toHaveTextContent('were not uploaded');
    // The file that was sent is still drawn beside them.
    expect(within(bubble).getByTestId('user-attachment-image')).toHaveAttribute('href', IMAGE_URL);
  });

  it('CONTROL: a turn with words only draws the words and no attachment row', () => {
    const bubble = drawBubble('Hello there', []);
    expect(bubble).toHaveTextContent('Hello there');
    expect(within(bubble).queryByTestId('user-attachments')).toBeNull();
    expect(screen.queryAllByTestId('user-attachment-refused')).toHaveLength(0);
  });
});

describe('only a stored chat attachment with a drawable address is drawn (objectstack#39249)', () => {
  const withUrl = (url: string): ChatFilePart => ({ ...image, url });
  const attachmentsOf = (files: ChatFilePart[]) => userTurn('Look', files).attachments;

  it('a file part without a stored file id draws nothing', () => {
    const { providerMetadata: _dropped, ...bare } = image;
    expect(attachmentsOf([bare])).toBeUndefined();
    expect(attachmentsOf([{ ...image, providerMetadata: { objectstack: { fileId: ' ' } } }])).toBeUndefined();
    const bubble = drawBubble('Look', [bare]);
    expect(within(bubble).queryByTestId('user-attachments')).toBeNull();
  });

  it.each([
    ['data:', 'data:image/png;base64,iVBORw0KGgo='],
    ['blob:', 'blob:https://console.example.test/0b6c1d4e'],
    ['javascript:', 'javascript:alert(1)'],
    ['protocol-relative', '//evil.example.test/file.png'],
    ['backslash protocol-relative', '/\\evil.example.test/file.png'],
    ['another scheme', 'ftp://files.example.test/file.png'],
    ['a bare relative path', 'api/v1/storage/files/file-receipt'],
  ])('a %s url draws nothing', (_label, url) => {
    expect(attachmentsOf([withUrl(url)])).toBeUndefined();
    const bubble = drawBubble('Look', [withUrl(url)]);
    expect(within(bubble).queryByTestId('user-attachments')).toBeNull();
    expect(bubble.querySelector('img')).toBeNull();
    expect(bubble.querySelector('a')).toBeNull();
  });

  it('CONTROL: a same-origin path and an https url, each with its file id, are drawn', () => {
    const path = '/api/v1/storage/files/file-receipt';
    expect(attachmentsOf([withUrl(path), withUrl(IMAGE_URL)])).toEqual([
      { url: path, mediaType: 'image/png', filename: 'receipt.png', fileId: 'file-receipt' },
      { url: IMAGE_URL, mediaType: 'image/png', filename: 'receipt.png', fileId: 'file-receipt' },
    ]);
    const bubble = drawBubble('Look', [withUrl(path)]);
    expect(within(bubble).getByTestId('user-attachment-image')).toHaveAttribute('href', path);
  });
});
