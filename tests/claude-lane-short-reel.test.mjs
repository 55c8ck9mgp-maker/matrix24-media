import test from 'node:test';
import assert from 'node:assert/strict';

import {
  headlineTokens, isSameStory, previousReelContext, selectShortReelStories, spokenTextEs,
  planShortDurations, buildCtaFilters, buildShortReelCaptionFields, chunkSubtitle, buildShortSubtitleFilters,
  SHORT_REEL_MAX_SECONDS, SHORT_REEL_MAX_TAGS,
} from '../scripts/claude-lane/short-reel.mjs';
import { composeCaption } from '../scripts/claude-lane/lane-record.mjs';

const NOW = new Date('2026-12-17T20:00:00Z');
const draft = (id, en, es, extra = {}) => ({
  content_id: id, created_at: '2026-12-17T12:00:00Z', headline_en: en, headline: en, headline_es: es,
  summary_es: 'Primera frase corta. Segunda frase que no se lee.', hashtags: ['#matrix24', '#Chile', '#Economy'], ...extra,
});

test('headlineTokens drops accents, short words and filler', () => {
  const t = headlineTokens('El Banco Central de Chile sube la tasa, la primera alza en cuatro años');
  assert.ok(t.has('banco') && t.has('chile') && t.has('anos'));
  assert.ok(!t.has('de') && !t.has('cuatro'));
});

test('isSameStory matches a reworded repeat and rejects a different story', () => {
  assert.equal(isSameStory(
    "Man faces 29 manslaughter charges over New Zealand's 2010 Pike River mine disaster",
    "Man charged with 29 counts of manslaughter for New Zealand's Pike River mine disaster"), true);
  assert.equal(isSameStory(
    "Man faces 29 manslaughter charges over New Zealand's 2010 Pike River mine disaster",
    'ECB raises its key interest rate to 2.75%, its third hike of 2026'), false);
  assert.equal(isSameStory('Big news', 'Big news'), false, 'fewer than 3 distinctive words never match');
});

test('previousReelContext reads the newest non-discarded daily Reel before a time', () => {
  const recs = [
    { content_id: 'a', created_at: '2026-12-15T00:00:00Z', status: 'published', daily_reel: { story_ids: ['x'] }, caption_es: 'Resumen del día:\n1️⃣ Viejo', caption_en: '' },
    { content_id: 'b', created_at: '2026-12-16T00:00:00Z', status: 'published', daily_reel: { story_ids: ['p1', 'p2'] },
      caption_es: 'Resumen del día:\n1️⃣ Acusan a un hombre por Pike River', caption_en: "Today's summary:\n1️⃣ Man faces charges over Pike River mine" },
    { content_id: 'c', created_at: '2026-12-17T00:00:00Z', status: 'discarded', daily_reel: { story_ids: ['z'] }, caption_es: '', caption_en: '' },
    { content_id: 'd', created_at: '2026-12-18T00:00:00Z', status: 'published', daily_reel: { story_ids: ['future'] }, caption_es: '', caption_en: '' },
    { content_id: 'single', created_at: '2026-12-16T10:00:00Z', status: 'published' },
  ];
  const ctx = previousReelContext(recs, { before: '2026-12-17T12:00:00Z' });
  assert.deepEqual(ctx.ids, ['p1', 'p2']);
  assert.deepEqual(ctx.texts, ['Acusan a un hombre por Pike River', 'Man faces charges over Pike River mine']);
  assert.deepEqual(previousReelContext([]), { ids: [], texts: [] });
});

test('selectShortReelStories skips stories from the previous Reel by id and by headline', () => {
  const drafts = [
    draft('old-id', 'Iran warns of attacks on US ships in Hormuz', 'Irán advierte'),
    draft('new-id-same-story', "Man faces 29 manslaughter charges over New Zealand's Pike River mine disaster", 'Pike River'),
    draft('fresh-1', 'Chile central bank raises key rate to 4.75 percent', 'Chile sube la tasa'),
    draft('fresh-2', 'Earthquake shakes southern Mexico, alarms in Mexico City', 'Sismo en México'),
  ];
  const previous = { ids: ['old-id'], texts: ["Man faces 29 manslaughter charges over New Zealand's 2010 Pike River mine disaster"] };
  const picked = selectShortReelStories(drafts, { now: NOW, previous });
  assert.deepEqual(picked.map(s => s.content_id).sort(), ['fresh-1', 'fresh-2']);
  assert.equal(selectShortReelStories(drafts, { now: NOW, previous, n: 1 }).length, 1);
});

test('spokenTextEs keeps headline plus first sentence within the word limit', () => {
  const s = draft('a', 'x', 'El BCE sube su tipo de interés al 2,75%');
  assert.equal(spokenTextEs(s), 'El BCE sube su tipo de interés al 2,75%. Primera frase corta.');
  assert.equal(spokenTextEs(s, 9), 'El BCE sube su tipo de interés al 2,75%.');
  const long = draft('b', 'x', Array.from({ length: 30 }, (_, i) => `p${i}`).join(' '));
  assert.equal(spokenTextEs(long, 24).split(' ').length, 24);
  assert.equal(spokenTextEs({}), '');
});

test('planShortDurations keeps the Reel at or under 30 s and adds the end card', () => {
  const p = planShortDurations([9.4, 10.2]);
  assert.deepEqual(p, { keep: 2, durations: [11, 14], totalSec: 25 });
  const tooLong = planShortDurations([14, 15, 12]);
  assert.equal(tooLong.keep, 1);
  assert.ok(tooLong.totalSec <= SHORT_REEL_MAX_SECONDS);
  const single = planShortDurations([40]);
  assert.equal(single.totalSec, SHORT_REEL_MAX_SECONDS);
  for (const v of [[3, 3], [20, 1], [12.5, 12.5]]) assert.ok(planShortDurations(v).totalSec <= SHORT_REEL_MAX_SECONDS);
});

test('buildCtaFilters shows Spanish and English at the same size, timed to the end', () => {
  const f = buildCtaFilters({ startSec: 12, endSec: 14 });
  assert.equal(f.length, 3);
  for (const x of f) {
    assert.match(x, /fontsize=46/);
    assert.match(x, /between\(t,12\.00,14\.00\)/);
    assert.ok(!x.slice(x.indexOf("text='") + 6).split("':")[0].includes("'"));
  }
  assert.deepEqual(buildCtaFilters({ startSec: 5, endSec: 5 }), []);
});

test('caption opens with the first headline, closes with a follow line, max 5 hashtags', () => {
  const stories = [
    draft('a', 'Chile raises rates', 'Chile sube la tasa', { hashtags: ['#matrix24', '#worldnews', '#Chile', '#Economía', '#BancoCentral'] }),
    draft('b', 'Quake in Mexico', 'Sismo en México', { hashtags: ['#noticias', '#Mexico', '#Sismo'] }),
  ];
  const fields = buildShortReelCaptionFields(stories);
  assert.deepEqual(fields.hashtags, ['#matrix24', '#noticias', '#worldnews', '#Chile', '#Mexico']);
  assert.ok(fields.hashtags.length <= SHORT_REEL_MAX_TAGS);
  const caption = composeCaption({ ...fields, source_names: ['AP', 'Reuters'] });
  assert.ok(caption.startsWith('🇪🇸 1️⃣ Chile sube la tasa'), caption.slice(0, 40));
  assert.match(caption, /Síguenos para el resumen diario/);
  assert.match(caption, /Follow for the daily brief/);
  assert.match(caption, /Fuentes \/ Sources: AP, Reuters/);
  assert.equal((caption.match(/#/g) || []).length, 5);
});

test('chunkSubtitle keeps every line within 30 characters', () => {
  const lines = chunkSubtitle('US judge bars the government from holding immigration detainees at Guantanamo Bay');
  assert.ok(lines.length >= 3);
  for (const l of lines) assert.ok(l.length <= 30, l);
  assert.equal(lines.join(' '), 'US judge bars the government from holding immigration detainees at Guantanamo Bay');
  assert.deepEqual(chunkSubtitle(''), []);
});

test('buildShortSubtitleFilters times lines in order, inside the segment', () => {
  const wt = Array.from({ length: 12 }, (_, i) => ({ text: `w${i}`, offset: i * 5_000_000, duration: 4_000_000 }));
  const f = buildShortSubtitleFilters({ text: 'Floods kill at least 11 in western Ecuador as 12 people remain missing', wordTimings: wt, totalSec: 8 });
  assert.ok(f.length >= 2);
  const spans = f.map(x => x.match(/between\(t,([\d.]+),([\d.]+)\)/).slice(1).map(Number));
  assert.equal(spans[0][0], 0);
  for (let i = 0; i < spans.length; i++) {
    assert.ok(spans[i][1] > spans[i][0] && spans[i][1] <= 8);
    if (i) assert.ok(spans[i][0] >= spans[i - 1][0]);
  }
  const even = buildShortSubtitleFilters({ text: 'one two three four five six seven eight nine ten eleven', totalSec: 6 });
  assert.ok(even.length >= 2 && even.every(x => x.includes('fontsize=44')));
  assert.deepEqual(buildShortSubtitleFilters({ text: '', totalSec: 5 }), []);
});

// Reel card: a long headline next to a map must never cover the summaries.
import { reelCardHtml } from '../claude-lane/render/reel-card-html.mjs';

test('reel card: headlines use the full width even with a map', () => {
  const html = reelCardHtml({ headline: 'A', headline_es: 'B', created_at: '2026-12-19T00:00:00Z' }, { mapSvg: '<svg></svg>' });
  assert.ok(!/right:460px/.test(html), 'headline column is not squeezed beside the map');
  assert.match(html, /\.body\{[^}]*left:60px;right:60px/);
});

test('reel card: summaries flow after the headlines in one block, with a fit step', () => {
  const html = reelCardHtml({ headline: 'A', headline_es: 'B', summary_es: 'x', summary_en: 'y', created_at: '2026-12-19T00:00:00Z' });
  const body = html.indexOf('<div class="body">');
  assert.ok(body > 0 && body < html.indexOf('<div class="heads">') && html.indexOf('<div class="heads">') < html.indexOf('<div class="cols">'));
  assert.ok(!/\.cols\{[^}]*position:absolute/.test(html), 'summaries are not pinned to a fixed spot');
  assert.match(html, /function fitText\(\)/);
  assert.match(html, /document\.fonts\.ready\.then\(fitText\)/);
});
