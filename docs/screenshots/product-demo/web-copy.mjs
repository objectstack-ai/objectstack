#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// web-copy: make the copy of a film that a website serves, from the 4K film that is kept.
//
//   node docs/screenshots/product-demo/web-copy.mjs <film.mp4> <copy.mp4>
//
// Every website uses this one, so that all of them serve films alike: 1080p, about a third of the bytes. A page
// shows a film about 960 pixels wide, so even a 2x screen shows no more. The sound is copied. The film itself is
// not changed: keep it with upload.mjs, and give the copy to the website's own command.
//
// It needs ffmpeg with libx264. Exit codes: 2 for a missing option, file or program, 6 when the copy is not right.

import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Refusal } from './refusal.mjs';

const HEIGHT = 1080;

function run(command, args) {
  const { status, stdout, stderr, error } = spawnSync(command, args, { encoding: 'utf8' });
  if (error) throw new Refusal(2, `${command}: ${error.message}`);
  if (status !== 0) throw new Refusal(6, `${command} failed: ${stderr.trim().split('\n').slice(-5).join('\n')}`);
  return stdout;
}

function probe(file) {
  const { streams, format } = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const picture = streams.find((s) => s.codec_type === 'video');
  if (!picture) throw new Refusal(2, `${file} has no picture`);
  return { height: picture.height, width: picture.width, sound: streams.some((s) => s.codec_type === 'audio'), seconds: Number(format.duration) };
}

function main([film, copy, ...rest]) {
  if (!film || !copy || rest.length) throw new Refusal(2, 'usage: web-copy.mjs <film.mp4> <copy.mp4>');
  if (!existsSync(film)) throw new Refusal(2, `no such file: ${film}`);
  if (existsSync(copy)) throw new Refusal(2, `${copy} is there already`);
  const from = probe(film);
  // A film that is no larger keeps its picture as it is. The index goes to the front, so that playback starts
  // before the download ends.
  const picture = from.height > HEIGHT
    ? ['-vf', `scale=-2:${HEIGHT}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p']
    : ['-c:v', 'copy'];
  run('ffmpeg', ['-v', 'error', '-n', '-i', film, ...picture, '-c:a', 'copy', '-movflags', '+faststart', copy]);
  const to = probe(copy);
  if (to.height > HEIGHT || to.sound !== from.sound || Math.abs(to.seconds - from.seconds) > 0.1) throw new Refusal(6, `${copy} does not match ${film}`);
  const mb = (file) => `${(statSync(file).size / 1e6).toFixed(1)} MB`;
  console.log(`${resolve(copy)}  ${to.width} x ${to.height}  ${to.seconds.toFixed(1)} s  ${mb(copy)}, from ${mb(film)}`);
}

try {
  main(process.argv.slice(2));
} catch (err) {
  console.error(`✗ ${err.message}`);
  process.exit(err instanceof Refusal ? err.code : 1);
}
