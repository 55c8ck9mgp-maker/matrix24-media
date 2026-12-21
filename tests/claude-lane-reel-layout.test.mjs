// Reel layout regressions found in the 2026-12-21 daily Reel review:
// headlines overlapping summaries, "COLOMBIA" label on a Cuba story, subtitles
// running off-frame, and the Ken Burns zoom cropping the logo.
import test from 'node:test';
import assert from 'node:assert/strict';

import { reelCardHtml, displayCategory } from '../claude-lane/render/reel-card-html.mjs';
import {
  buildSubtitleFilters,
  buildSegmentArgs,
  chunkSubtitlePhrase,
  KEN_BURNS_ZOOM,
  SUBTITLE_MAX_CHARS,
  SUBTITLE_Y,
} from '../scripts/claude-lane/daily-reel-video.mjs';

const cuba = {
  category: 'Colombia / Latin America',
  headline: "Cuba's Díaz-Canel warns of 'hell on earth' if attacked, but offers dialogue with US",
  headline_es: "Díaz-Canel advierte de un 'infierno' si Cuba es atacada, pero ofrece diálogo a EE.UU.",
  summary_es: 'El mandatario cubano habló ante el Parlamento.',
  summary_en: "Cuba's leader spoke to parliament.",
  map: { focus: ['Cuba'] },
  created_at: '2026-12-20T19:54:01Z',
};

test('displayCategory: Latin America bucket names Colombia only for Colombia stories', () => {
  assert.equal(displayCategory(cuba), 'Latinoamérica / Latin America');
  assert.equal(displayCategory({ ...cuba, map: { focus: ['Colombia'] } }), 'Colombia / Latin America');
  assert.equal(displayCategory({ ...cuba, map: undefined }), 'Latinoamérica / Latin America');
  assert.equal(displayCategory({ category: 'Security / Geopolitics' }), 'Security / Geopolitics');
  assert.equal(displayCategory({}), 'World');
});

test('reelCardHtml: Cuba story card does not say COLOMBIA', () => {
  const html = reelCardHtml(cuba, { mapSvg: '<svg></svg>' });
  assert.ok(!/Colombia/i.test(html), 'Colombia must not appear on a Cuba card');
  assert.match(html, /Latinoamérica \/ Latin America/);
});

test('reelCardHtml: headlines and summaries share one flowing block (no fixed-y overlap)', () => {
  const html = reelCardHtml(cuba, { mapSvg: '<svg></svg>' });
  assert.match(html, /<div class="content">\s*<div class="heads">/);
  assert.ok(!/\.cols\{[^}]*top:\d+px/.test(html), 'summaries must not be pinned at a fixed y');
  assert.ok(!/right:460px/.test(html), 'headline must not be squeezed beside a map that sits in the hero');
});

test('chunkSubtitlePhrase: every chunk fits the frame and no word is lost', () => {
  const p = "Díaz-Canel advierte de un 'infierno' si Cuba es atacada";
  const chunks = chunkSubtitlePhrase(p);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) assert.ok(c.length <= SUBTITLE_MAX_CHARS, c);
  assert.equal(chunks.join(' '), p);
  assert.deepEqual(chunkSubtitlePhrase(''), []);
});

test('buildSubtitleFilters: long headline yields only frame-width chunks at SUBTITLE_Y', () => {
  const f = buildSubtitleFilters({ esText: cuba.headline_es, wordTimings: null, fontPath: '/f.ttf', totalSec: 14 });
  assert.ok(f.length >= 3);
  for (const x of f) {
    const text = x.match(/text='([^']*)'/)[1];
    assert.ok(text.replace(/\\/g, '').length <= SUBTITLE_MAX_CHARS + 2, text);
    assert.ok(x.includes(`y=${SUBTITLE_Y}:`));
  }
});

test('buildSubtitleFilters: more chunks than spoken words still gives valid bounds', () => {
  const wordTimings = [{ text: 'Hi', offset: 0, duration: 5_000_000 }, { text: 'all', offset: 6_000_000, duration: 4_000_000 }];
  const f = buildSubtitleFilters({ esText: cuba.headline_es, wordTimings, fontPath: '/f.ttf', totalSec: 8 });
  for (const x of f) {
    const [, s, e] = x.match(/between\(t,([\d.]+),([\d.]+)\)/);
    assert.ok(+s >= 0 && +e > +s && +e <= 8, x);
  }
});

test('buildSegmentArgs: Ken Burns zoom is small enough not to crop the logo', () => {
  assert.ok(KEN_BURNS_ZOOM <= 0.03);
  const r = buildSegmentArgs({ imagePath: 'c.jpg', titleEs: 'x', durationSec: 10, storyNumber: 1, totalStories: 4, outPath: 'o.mp4' });
  assert.equal(r.ok, true);
  assert.ok(r.args.join(' ').includes(`z='1+${KEN_BURNS_ZOOM}*on/`));
});
