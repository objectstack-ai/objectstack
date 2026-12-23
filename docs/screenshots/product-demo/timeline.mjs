// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Turn the storyboard, the measured screens and the spoken lines into one timeline of numbers.
// A scene lasts as long as its spoken line, rounded up to the next beat of the music.

import { VIEW } from './capture.mjs';
import { Refusal } from './refusal.mjs';

const LEAD = 0.45;
const TAIL = 0.3;
const TITLE_TAIL = 1.3; // the camera travels between the wall of screens and the first or last screen
const FLAT = { zoom: 1, rx: 0, ry: 0, rz: 0, ox: 0, oy: 0 };

export function buildTimeline({ storyboard, lang, shots, voices }) {
  const box = (ref, scene) => {
    const [shot, name] = ref.split('.');
    const found = shots[shot]?.boxes[name];
    if (!found) throw new Refusal(5, `scene "${scene.id}" aims at "${ref}", which no screen measured`);
    return found;
  };
  const centre = ([x, y, w, h]) => [x + w / 2, y + h / 2];
  /** A lift may show more or less than the measured region: `pad` is [top, right, bottom, left]. */
  const padded = ([x, y, w, h], [t, r, b, l] = [0, 0, 0, 0]) => [x - l, y - t, w + l + r, h + t + b];
  const point = (on, scene) => (Array.isArray(on) ? on : centre(box(on, scene)));

  const beat = 60 / storyboard.bpm;
  let start = 0;
  const scenes = storyboard.scenes.map((scene, i) => {
    const voice = voices[i];
    const last = i === storyboard.scenes.length - 1;
    const lead = scene.kind === 'title' ? (last ? 1.0 : 0.5) : LEAD;
    const tail = scene.kind === 'title' ? TITLE_TAIL : TAIL;
    const dur = Math.ceil((lead + voice.seconds + tail) / beat - 0.05) * beat;
    const out = { id: scene.id, kind: scene.kind, enter: scene.enter ?? 'cut', start, dur, voice: { file: voice.file, at: start + lead }, titles: scene.titles };
    start += dur;
    if (scene.kind === 'title') return out;
    for (const [, name] of scene.states) if (!shots[name]) throw new Refusal(5, `scene "${scene.id}" shows "${name}", which was not captured`);
    out.states = scene.states;
    out.camera = scene.camera.map(([at, { on, dx = 0, dy = 0, ...rest }]) => {
      const [cx, cy] = on === 'full' ? [VIEW.width / 2, VIEW.height / 2] : point(on, scene);
      return [at, { ...FLAT, ...rest, cx: cx + dx, cy: cy + dy }];
    });
    out.lifts = (scene.lifts ?? []).map(({ box: ref, pad, ...rest }) => ({ ...rest, shot: ref.split('.')[0], box: padded(box(ref, scene), pad) }));
    out.cursor = (scene.cursor ?? []).map(([at, on]) => [at, point(on, scene)]);
    out.clicks = scene.clicks ?? [];
    return out;
  });
  return { bpm: storyboard.bpm, lang, total: start, wall: storyboard.wall, shots, scenes };
}
