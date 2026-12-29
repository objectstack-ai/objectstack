/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39752 (ruling C) — the crop dialog can keep a square box and
 * shrink its output, so the profile page stores a small square avatar from
 * any photo. Without the two props the dialog behaves as before (the image
 * field's crop): the centred 80% box, the crop's own size.
 *
 * The geometry is two exported functions, measured directly; the dialog's
 * words are read through the field translator, measured on a render.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@object-ui/i18n';
import { ImageCropperDialog, initialCropRect, outputDimensions } from './ImageCropperDialog.js';

/**
 * jsdom has no image decoder and no canvas: a stand-in `Image` "loads" a
 * 2000 × 1000 photo as soon as its `src` is set, and the canvas answers a
 * no-op 2-D context and a `toBlob` that records the size of the canvas it was
 * called on — the output the dialog hands to `onConfirm`.
 */
function stubImageAndCanvas() {
  const outputs: Array<{ width: number; height: number; type: string | undefined }> = [];
  class LoadedImage {
    naturalWidth = 2000;
    naturalHeight = 1000;
    crossOrigin = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', LoadedImage);
  const ctx = new Proxy({}, { get: () => () => {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
  ) {
    outputs.push({ width: this.width, height: this.height, type });
    callback(new Blob(['x'], { type: type ?? 'image/png' }));
  });
  return outputs;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ImageCropperDialog — square box and bounded output (objectstack#39752)', () => {
  it('without an aspect ratio the box is the centred 80% of the image, as before', () => {
    expect(initialCropRect(1000, 500)).toEqual({ x: 100, y: 50, width: 800, height: 400 });
  });

  it('a square box on a landscape photo is the full 80% height, centred', () => {
    expect(initialCropRect(1000, 500, 1)).toEqual({ x: 300, y: 50, width: 400, height: 400 });
  });

  it('a square box on a portrait photo is the full 80% width, centred', () => {
    expect(initialCropRect(500, 1000, 1)).toEqual({ x: 50, y: 300, width: 400, height: 400 });
  });

  it('without a cap the output keeps the crop size, as before', () => {
    expect(outputDimensions(3000, 2000)).toEqual({ width: 3000, height: 2000 });
  });

  it('a crop larger than the cap is scaled down so its longest edge is the cap', () => {
    expect(outputDimensions(2400, 2400, 256)).toEqual({ width: 256, height: 256 });
    expect(outputDimensions(1000, 500, 256)).toEqual({ width: 256, height: 128 });
  });

  it('a crop already within the cap is not enlarged', () => {
    expect(outputDimensions(120, 120, 256)).toEqual({ width: 120, height: 120 });
  });

  it('confirming a crop larger than the cap hands back a square no larger than the cap', async () => {
    const outputs = stubImageAndCanvas();
    const onConfirm = vi.fn();
    render(
      <ImageCropperDialog
        open
        onOpenChange={() => {}}
        src="blob:photo"
        aspectRatio={1}
        maxOutputSize={256}
        outputType="image/jpeg"
        onConfirm={onConfirm}
      />,
    );
    const apply = await screen.findByTestId('image-cropper-confirm');
    await waitFor(() => expect(apply).not.toBeDisabled());
    fireEvent.click(apply);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    // The square box on a 2000 × 1000 photo is 800 × 800; the cap brings it to 256.
    expect(outputs).toEqual([{ width: 256, height: 256, type: 'image/jpeg' }]);
  });

  it('without the props, confirming hands back the crop at its own size, as before', async () => {
    const outputs = stubImageAndCanvas();
    const onConfirm = vi.fn();
    render(<ImageCropperDialog open onOpenChange={() => {}} src="blob:photo" onConfirm={onConfirm} />);
    const apply = await screen.findByTestId('image-cropper-confirm');
    await waitFor(() => expect(apply).not.toBeDisabled());
    fireEvent.click(apply);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(outputs).toEqual([{ width: 1600, height: 800, type: 'image/png' }]);
  });

  it('reads its words in the reader\'s language (zh)', () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ImageCropperDialog open onOpenChange={() => {}} src="" onConfirm={() => {}} />
      </I18nProvider>,
    );
    expect(screen.getByText('裁剪与旋转图片')).toBeTruthy();
    expect(screen.getByText('正在加载图片…')).toBeTruthy();
    expect(screen.getByRole('button', { name: /旋转 90°/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /应用裁剪/ })).toBeTruthy();
    expect(screen.queryByText('Crop & rotate image')).toBeNull();
    expect(screen.queryByRole('button', { name: /Apply crop/ })).toBeNull();
  });

  it('draws its words through the field translator (English defaults without a provider)', () => {
    render(<ImageCropperDialog open onOpenChange={() => {}} src="" onConfirm={() => {}} />);
    expect(screen.getByText('Crop & rotate image')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Rotate 90°/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Apply crop/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByText('Loading image…')).toBeTruthy();
  });
});
