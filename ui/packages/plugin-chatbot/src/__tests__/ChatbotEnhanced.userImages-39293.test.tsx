/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39293 — how a user turn's images are drawn.
 *
 * - An image is drawn whole, at its own proportions (never cropped to a fixed
 *   square): one image large, several as a row of smaller tiles.
 * - The files sit above the bubble, not inside it; a turn that was only files
 *   draws no (empty) bubble.
 * - A plain click on an image opens a preview over the page; a modified click
 *   is left to the browser (a new tab). Other files keep opening in a tab.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { uiMessageToChatMessage } from '../mapMessages';
import { userTurnParts, type ChatFilePart } from '../chat/userTurn';

afterEach(cleanup);

const fileUrl = (id: string) => `https://console.example.test/api/v1/storage/files/${id}`;
const imagePart = (id: string, name: string): ChatFilePart => ({
  type: 'file',
  mediaType: 'image/png',
  filename: name,
  url: fileUrl(id),
  providerMetadata: { objectstack: { fileId: id } },
});
const pdf: ChatFilePart = {
  type: 'file',
  mediaType: 'application/pdf',
  filename: 'invoice.pdf',
  url: fileUrl('file-invoice'),
  providerMetadata: { objectstack: { fileId: 'file-invoice' } },
};

function drawTurn(text: string, files: ChatFilePart[]): HTMLElement {
  const message = uiMessageToChatMessage({ id: 'u1', role: 'user', parts: userTurnParts(text, files, undefined) as never });
  const { container } = render(<ChatbotEnhanced messages={[message]} />);
  return container.querySelector('.is-user') as HTMLElement;
}

/** The user bubble: the message content element that carries the bubble's background. */
const bubbleOf = (turn: HTMLElement) => turn.querySelector('[class*="group-[.is-user]:bg-secondary"]') as HTMLElement;

describe("a user turn's images (objectstack#39293)", () => {
  it('draws one image whole and large, never cropped to a fixed square', () => {
    const turn = drawTurn('What does this say?', [imagePart('a', 'form.png')]);
    const img = within(turn).getByRole('img', { name: 'form.png' });
    expect(img).toHaveClass('object-contain', 'max-h-60', 'max-w-full');
    expect(img).not.toHaveClass('object-cover');
    expect(img).not.toHaveAttribute('width');
    expect(img).not.toHaveAttribute('height');
  });

  it('draws several images as smaller tiles', () => {
    const turn = drawTurn('', [imagePart('a', 'one.png'), imagePart('b', 'two.png'), imagePart('c', 'three.png')]);
    const imgs = within(turn).getAllByRole('img');
    expect(imgs).toHaveLength(3);
    for (const img of imgs) expect(img).toHaveClass('object-contain', 'max-h-28');
  });

  it('puts the files above the bubble, not inside it', () => {
    const turn = drawTurn('What does this say?', [imagePart('a', 'form.png')]);
    const bubble = bubbleOf(turn);
    expect(bubble).toHaveTextContent('What does this say?');
    expect(bubble).not.toContainElement(within(turn).getByTestId('user-attachments'));
  });

  it('draws no bubble for a turn that was only files', () => {
    const turn = drawTurn('', [imagePart('a', 'form.png')]);
    expect(bubbleOf(turn)).toHaveClass('hidden');
    expect(within(turn).getByRole('img', { name: 'form.png' })).toBeVisible();
  });

  it('a plain click on an image opens a preview over the page', async () => {
    const turn = drawTurn('', [imagePart('a', 'form.png')]);
    const link = within(turn).getByTestId('user-attachment-image');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      link.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(true);
    const preview = await screen.findByTestId('user-attachment-preview');
    expect(within(preview).getByRole('img', { name: 'form.png' })).toHaveAttribute('src', fileUrl('a'));
  });

  it('a modified click is left to the browser, and other files still open in a tab', () => {
    const turn = drawTurn('', [imagePart('a', 'form.png'), pdf]);
    const link = within(turn).getByTestId('user-attachment-image');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true });
    act(() => {
      link.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(false);
    expect(screen.queryByTestId('user-attachment-preview')).toBeNull();

    const chip = within(turn).getByTestId('user-attachment-file');
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('target', '_blank');
    expect(screen.queryByTestId('user-attachment-preview')).toBeNull();
  });
});
