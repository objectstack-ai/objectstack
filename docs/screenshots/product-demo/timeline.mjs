// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Turn the storyboard, the measured screens and the spoken lines into one timeline of numbers.
// A scene lasts as long as its spoken line, rounded up to the next beat of the music.

import { VIEW } from './screens.mjs';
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
  /**
   * A moment in a scene: a share of its length, or `"@word"` for when the voice reaches that word, with an
   * optional shift in seconds (`"@word-0.3"`) and `!` to move it to the nearest half beat of the music. A film in
   * several languages names its moments once, and says under `cues` which words of each language they are.
   */
  const moment = (when, scene, { say, cues = {} }, voiceAt, seconds, dur) => {
    if (typeof when === 'number') return when * dur;
    const [, word, shift, snap] = /^@(.+?)([+-]\d[\d.]*)?(!)?$/.exec(when) ?? [];
    const at = word === undefined ? -1 : say.toLowerCase().indexOf((cues[word] ?? word).toLowerCase());
    if (at < 0) throw new Refusal(5, `scene "${scene.id}" waits for "${when}", which its line does not say`);
    const t = voiceAt + (seconds * at) / say.length + Number(shift ?? 0);
    return Math.min(Math.max(snap ? Math.round(t / (beat / 2)) * (beat / 2) : t, 0), dur);
  };
  let start = 0;
  const scenes = storyboard.scenes.map((scene, i) => {
    const voice = voices[i];
    const last = i === storyboard.scenes.length - 1;
    const lead = scene.kind === 'title' ? (last ? 1.0 : 0.5) : LEAD;
    const tail = scene.tail ?? (scene.kind === 'title' ? TITLE_TAIL : TAIL);
    const dur = Math.ceil((lead + voice.seconds + tail) / beat - 0.05) * beat;
    const seconds = (when) => moment(when, scene, scene.text[lang], lead, voice.seconds, dur);
    const share = (when) => (typeof when === 'number' ? when : seconds(when) / dur);
    const spoken = (when) => (Array.isArray(when) ? when.map(spoken) : typeof when === 'string' ? seconds(when) : when);
    for (const t of scene.titles) for (const key of ['at', 'until']) if (t[key] !== undefined) t[key] = spoken(t[key]);
    const out = { id: scene.id, kind: scene.kind, enter: scene.enter ?? 'cut', start, dur, voice: { file: voice.file, at: start + lead }, titles: scene.titles };
    start += dur;
    if (scene.snap !== undefined) out.snap = seconds(scene.snap);
    if (scene.gather) out.gather = true;
    if (scene.kind === 'title') return out;
    /** What a screen and a card beside it have in common: what they show, from where, and when. */
    const staged = (item) => {
      for (const [, name] of item.states) if (!shots[name]) throw new Refusal(5, `scene "${scene.id}" shows "${name}", which was not captured`);
      const [w, h] = shots[item.states[0][1]].size ?? [VIEW.width, VIEW.height];
      const placed = {
        states: item.states.map(([at, name]) => [share(at), name]),
        camera: item.camera.map(([at, { on, dx = 0, dy = 0, ...rest }]) => {
          const [cx, cy] = on === 'full' ? [w / 2, h / 2] : point(on, scene);
          return [share(at), { ...FLAT, ...rest, cx: cx + dx, cy: cy + dy }];
        }),
      };
      if (item.show) placed.show = item.show.map(share);
      if (item.shake !== undefined) placed.shake = share(item.shake);
      for (const key of ['enters', 'turn']) if (item[key]) placed[key] = item[key];
      return placed;
    };
    Object.assign(out, staged(scene));
    if (scene.panels) out.panels = scene.panels.map(staged);
    if (scene.dim !== undefined) out.dim = scene.dim;
    if (scene.threads) {
      out.threads = scene.threads.map(({ from, to, at, ...rest }) => ({ seconds: 1.6, ...rest, at: share(at), from: [from[0], point(from[1], scene)], to: [to[0], point(to[1], scene)] }));
    }
    if (scene.mood) out.mood = { ...scene.mood, at: share(scene.mood.at), until: share(scene.mood.until) };
    out.lifts = (scene.lifts ?? []).map(({ box: ref, pad, from, to, ...rest }) => ({
      ...rest, from: share(from), to: share(to), shot: ref.split('.')[0], box: padded(box(ref, scene), pad),
    }));
    out.cursor = (scene.cursor ?? []).map(([at, on]) => [share(at), point(on, scene)]);
    out.clicks = (scene.clicks ?? []).map(share);
    return out;
  });
  return { bpm: storyboard.bpm, lang, total: start, wall: storyboard.wall, theme: storyboard.theme, music: storyboard.music, shots, scenes };
}
