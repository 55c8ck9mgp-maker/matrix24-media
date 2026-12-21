// "El mapa del día" (Justen, 2026-12-21): story selection, record, slides and
// the publish path (daily-Reel engine: claim with slides first, one publish).
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMapaRecord, mapaId, selectMapaStory, slidePath, usedStoryIds, MAPA_ID_RE } from '../scripts/claude-lane/mapa-del-dia.mjs';
import { explainerErrors, validateLaneRecord, composeCaption } from '../scripts/claude-lane/lane-record.mjs';
import { runDailyReelPublish } from '../scripts/claude-lane/daily-reel-publish.mjs';
import { mapaSlidesHtml, SLIDE_COUNT, fmtDateEs } from '../claude-lane/render/mapa-html.mjs';

const NOW = Date.parse('2026-12-21T15:22:00Z');
const explainer = {
  hook_es: '¿Qué tan cerca está Cuba de un choque con EE.UU.?',
  context_es: 'Las tensiones entre La Habana y Washington han subido en las últimas semanas.',
  why_es: 'Una escalada afectaría a la migración y a la estabilidad del Caribe.',
  next_es: 'Cuba dice estar abierta al diálogo; falta la respuesta de la Casa Blanca.',
  share_es: 'Envíaselo a alguien que siga lo que pasa en el Caribe',
};
const draft = (patch = {}) => ({
  lane: 'claude', content_id: 'claude-20261221-cuba-warns', status: 'draft', created_at: '2026-12-21T07:55:00Z',
  category: 'Colombia / Latin America', headline: "Cuba's leader warns of 'hell on earth' if attacked",
  headline_es: "Díaz-Canel advierte de un 'infierno' si Cuba es atacada", caption_es: 'x', caption_en: 'y',
  summary_es: 'El mandatario habló ante el Parlamento.', summary_en: 'He spoke to parliament.',
  source_urls: ['https://www.aljazeera.com/a', 'https://en.cibercuba.com/b'], source_names: ['Al Jazeera', 'CiberCuba'],
  hashtags: ['#MATRIX24', '#Cuba'], map: { focus: ['Cuba'], labels: { Cuba: 'Cuba' } }, explainer, ...patch,
});

test('explainerErrors: valid, missing, too long and unknown keys', () => {
  assert.deepEqual(explainerErrors(undefined), []);
  assert.deepEqual(explainerErrors(explainer), []);
  assert.ok(explainerErrors({ ...explainer, hook_es: '' }).includes('BAD_EXPLAINER_HOOK_ES'));
  assert.ok(explainerErrors({ ...explainer, why_es: 'x'.repeat(301) }).includes('BAD_EXPLAINER_WHY_ES'));
  assert.ok(explainerErrors({ ...explainer, extra: 'x' }).includes('UNKNOWN_EXPLAINER_KEY_extra'));
  assert.deepEqual(explainerErrors([]), ['BAD_EXPLAINER']);
});

test('mapaId and slidePath', () => {
  assert.equal(mapaId(NOW), 'claude-20261221-mapa-del-dia');
  assert.ok(MAPA_ID_RE.test(mapaId(NOW)));
  assert.equal(slidePath('claude-20261221-mapa-del-dia', 0), 'claude-lane/media/mapa/claude-20261221-mapa-del-dia/slide-1.jpg');
  assert.throws(() => slidePath('claude-20261221-daily-reel', 0), /BAD_MAPA_ID/);
});

test('selectMapaStory: needs explainer + map + 2 sources, last 24 h, not used before', () => {
  assert.equal(selectMapaStory([draft()], { now: NOW }).content_id, 'claude-20261221-cuba-warns');
  assert.equal(selectMapaStory([draft({ explainer: undefined })], { now: NOW }), null);
  assert.equal(selectMapaStory([draft({ map: undefined })], { now: NOW }), null);
  assert.equal(selectMapaStory([draft({ source_urls: ['https://a.com/x'] })], { now: NOW }), null);
  assert.equal(selectMapaStory([draft({ created_at: '2026-12-19T07:55:00Z' })], { now: NOW }), null);
  assert.equal(selectMapaStory([draft({ created_at: '2026-12-21T16:00:00Z' })], { now: NOW }), null, 'future draft');
  assert.equal(selectMapaStory([draft()], { now: NOW, used: new Set(['claude-20261221-cuba-warns']) }), null);
  // Breaking outranks a newer normal story.
  const pick = selectMapaStory([draft({ content_id: 'claude-20261221-a', created_at: '2026-12-21T12:00:00Z' }),
    draft({ content_id: 'claude-20261221-b', breaking: true })], { now: NOW });
  assert.equal(pick.content_id, 'claude-20261221-b');
});

test('usedStoryIds reads mapa.story_id from lane records', () => {
  assert.deepEqual([...usedStoryIds([{ record: { mapa: { story_id: 's1' } } }, { record: {} }])], ['s1']);
});

const slideUrls = Array.from({ length: SLIDE_COUNT }, (_, i) =>
  `https://raw.githubusercontent.com/55c8ck9mgp-maker/matrix24-media/main/claude-lane/media/mapa/claude-20261221-mapa-del-dia/slide-${i + 1}.jpg`);

test('buildMapaRecord: schema-valid carousel record with hook-first caption', () => {
  const r = buildMapaRecord({ contentId: 'claude-20261221-mapa-del-dia', createdAt: new Date(NOW).toISOString(), story: draft(), slideUrls });
  assert.deepEqual(validateLaneRecord(r), []);
  assert.equal(r.media_format, 'carousel');
  assert.equal(r.image_url, slideUrls[0]);
  assert.deepEqual(r.carousel_urls, slideUrls);
  assert.deepEqual(r.mapa, { story_id: 'claude-20261221-cuba-warns' });
  assert.ok(r.caption_es.startsWith(`🗺️ ${explainer.hook_es}`));
  assert.match(r.caption_es, /@matrix24global/);
  assert.ok(r.hashtags.includes('#ElMapaDelDia') && r.hashtags.includes('#Cuba'));
  assert.ok(composeCaption(r).length <= 2200);
});

test('mapaSlidesHtml: six slides, escaped text, numbered, map on cover', () => {
  const html = mapaSlidesHtml(draft({ explainer: { ...explainer, hook_es: '<b>x</b>' } }), { big: '<svg id="big"></svg>', inset: '<svg id="inset"></svg>' }, '2026-12-21T15:00:00Z');
  assert.equal(html.length, SLIDE_COUNT);
  assert.match(html[0], /<svg id="big">/);
  assert.match(html[0], /&lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(html[0], /<b>x<\/b>/);
  html.forEach((h, i) => assert.match(h, new RegExp(`>${i + 1}/${SLIDE_COUNT}<`)));
  assert.match(html[2], /<svg id="inset">/);
  assert.match(html[5], /Al Jazeera/);
  assert.equal(fmtDateEs('2026-12-21T15:00:00Z'), '21 DIC 2026');
});

function fakeStore(records = []) {
  const state = new Map(records.map(r => [r.content_id, { record: r, sha: `s-${r.content_id}` }]));
  const writes = [];
  return { writes, state,
    async list() { return [...state.values()].map(e => ({ ...e })); },
    async write(record, sha, message, files = []) {
      const cur = state.get(record.content_id);
      if ((cur?.sha ?? null) !== (sha ?? null)) return { ok: false, conflict: true };
      const n = `s-${writes.length + 1}`; state.set(record.content_id, { record, sha: n });
      writes.push({ status: record.status, message, files: files.map(f => f.path), errors: validateLaneRecord(record) });
      return { ok: true, sha: n };
    } };
}

test('publish: claim committed with the 6 slides, children before parent, one publish', async () => {
  const record = buildMapaRecord({ contentId: 'claude-20261221-mapa-del-dia', createdAt: new Date(NOW).toISOString(), story: draft(), slideUrls });
  const files = slideUrls.map((_, i) => ({ path: slidePath(record.content_id, i), buffer: Buffer.from('x') }));
  const calls = [];
  const ig = {
    async createChildContainer({ imageUrl }) { calls.push(['child', imageUrl]); return { ok: true, containerId: String(100 + calls.length) }; },
    async waitContainer(id) { calls.push(['wait', id]); return { ok: true }; },
    async createCarouselContainer({ childIds }) { calls.push(['parent', childIds.length]); return { ok: true, containerId: '999' }; },
    async publishContainer(id) { calls.push(['publish', id]); return { outcome: 'published', mediaId: '555' }; },
    async getMedia() { return { permalink: 'https://www.instagram.com/p/x/' }; },
  };
  const store = fakeStore();
  const r = await runDailyReelPublish({ mode: 'live', enabled: true, store, ig, readQuota: async () => ({ total: 100, used: 1 }),
    record, files, now: NOW, clock: () => NOW, newAttemptId: () => 'att-m' });
  assert.equal(r.outcome, 'published');
  assert.equal(store.writes[0].status, 'publishing');
  assert.equal(store.writes[0].files.length, SLIDE_COUNT, 'slides committed with the claim');
  assert.equal(calls.filter(c => c[0] === 'child').length, SLIDE_COUNT);
  assert.deepEqual(calls.filter(c => c[0] === 'publish'), [['publish', '999']]);
  for (const w of store.writes) assert.deepEqual(w.errors, []);
  // Same day again: stops in preflight, never a second carousel.
  const again = await runDailyReelPublish({ mode: 'live', enabled: true, store, ig, readQuota: async () => ({ total: 100, used: 1 }),
    record, files, now: NOW + 3 * 3600e3, clock: () => NOW });
  assert.equal(again.outcome, 'already_exists');
});
