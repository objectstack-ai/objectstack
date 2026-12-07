/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ImageCropperDialog, initialCropRect, outputDimensions } from './ImageCropperDialog.js';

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

  it('draws its words through the field translator (English defaults without a provider)', () => {
    render(<ImageCropperDialog open onOpenChange={() => {}} src="" onConfirm={() => {}} />);
    expect(screen.getByText('Crop & rotate image')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Rotate 90°/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Apply crop/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByText('Loading image…')).toBeTruthy();
  });
});
