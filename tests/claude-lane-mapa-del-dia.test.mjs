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

// ── Narrated slides (Justen, 2026-12-22) ─────────────────────────────────────
import { mapaNarrations, slideSeconds, slideVideoArgs, buildNarratedSlides, MIN_SLIDE_SEC, MAX_SLIDE_SEC } from '../scripts/claude-lane/mapa-audio.mjs';
import { slideAssets } from '../scripts/claude-lane/mapa-del-dia.mjs';
import { createMedia } from '../scripts/claude-lane/publisher.mjs';
import { mkdtempSync, writeFileSync as wf } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('mapaNarrations: one Spanish text per slide, in slide order', () => {
  const t = mapaNarrations(draft());
  assert.equal(t.length, SLIDE_COUNT);
  assert.equal(t[0], explainer.hook_es);
  assert.ok(t[1].startsWith('Qué pasó.') && t[1].includes('Díaz-Canel'));
  assert.ok(t[2].startsWith('El contexto.') && t[3].startsWith('Por qué importa.') && t[4].startsWith('Qué viene ahora.'));
  assert.match(t[5], /Sigue a MATRIX 24/);
});

test('slideSeconds: voice + tail, clamped to the carousel video limits', () => {
  assert.equal(slideSeconds(2), MIN_SLIDE_SEC);
  assert.equal(slideSeconds(10.3), 12);
  assert.equal(slideSeconds(200), MAX_SLIDE_SEC);
  assert.equal(slideSeconds(0), null);
  assert.equal(slideSeconds('x'), null);
});

test('slideVideoArgs: H.264/AAC 1080x1350, zoom only when asked, input checks', () => {
  const ok = slideVideoArgs({ imagePath: 'a.jpg', audioPath: 'v.mp3', durationSec: 10, outPath: 'o.mp4' });
  assert.equal(ok.ok, true);
  const s = ok.args.join(' ');
  assert.match(s, /libx264/); assert.match(s, /-c:a aac/); assert.match(s, /scale=1080:1350/); assert.match(s, /-t 10/);
  assert.doesNotMatch(s, /zoompan/);
  assert.match(slideVideoArgs({ imagePath: 'a.jpg', audioPath: 'v.mp3', durationSec: 10, outPath: 'o.mp4', zoom: true }).args.join(' '), /zoompan/);
  assert.equal(slideVideoArgs({ imagePath: 'a.png', audioPath: 'v.mp3', durationSec: 10, outPath: 'o.mp4' }).ok, false);
  assert.equal(slideVideoArgs({ imagePath: 'a.jpg', audioPath: 'v.mp3', durationSec: 2, outPath: 'o.mp4' }).ok, false);
});

test('buildNarratedSlides: video where voice works, JPEG fallback where it fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mapa-narr-'));
  const jpegs = [Buffer.from('a'), Buffer.from('b'), Buffer.from('c')];
  const tts = async ({ text, outPath }) => { if (text === 'falla') return null; wf(outPath, 'mp3'); return { file: outPath }; };
  const exec = (cmd, args) => { wf(args.at(-1), 'mp4data'); };
  const out = await buildNarratedSlides(jpegs, ['uno', 'falla', ''], { tts, measure: () => 6, exec, tmpDir: dir });
  assert.deepEqual(out.map(o => o.kind), ['video', 'image', 'image']);
  assert.equal(out[0].seconds, 7);
});

test('slideAssets: mp4 for narrated slides, jpg otherwise, cover jpg always committed', () => {
  const id = 'claude-20261221-mapa-del-dia';
  const a = slideAssets(id, [Buffer.from('1'), Buffer.from('2')], [{ kind: 'video', buffer: Buffer.from('v') }, { kind: 'image' }], p => `https://x/${p}`);
  assert.deepEqual(a.slideUrls, [`https://x/claude-lane/media/mapa/${id}/slide-1.mp4`, `https://x/claude-lane/media/mapa/${id}/slide-2.jpg`]);
  assert.equal(a.coverUrl, `https://x/claude-lane/media/mapa/${id}/slide-1.jpg`);
  assert.deepEqual(a.files.map(f => f.path.split('/').at(-1)), ['slide-1.mp4', 'slide-1.jpg', 'slide-2.jpg']);
  assert.equal(a.narratedCount, 1);
});

test('narrated record: schema-valid with mp4 children, jpeg cover, volume line in caption', () => {
  const urls = slideUrls.map((u, i) => (i < 5 ? u.replace(/\.jpg$/, '.mp4') : u));
  const r = buildMapaRecord({ contentId: 'claude-20261221-mapa-del-dia', createdAt: new Date(NOW).toISOString(), story: draft(),
    slideUrls: urls, coverUrl: slideUrls[0], narrated: true });
  assert.deepEqual(validateLaneRecord(r), []);
  assert.match(r.image_url, /slide-1\.jpg$/);
  assert.match(r.caption_es, /🔊 Sube el volumen/);
});

test('createMedia: video children use media_type VIDEO and the long wait; images unchanged', async () => {
  const calls = [];
  const ig = {
    async createChildContainer(a) { calls.push(['child', a.videoUrl ? 'video' : 'image']); return { ok: true, containerId: String(calls.length) }; },
    async waitContainer(id, opts) { calls.push(['wait', opts?.attempts ?? 'default']); return { ok: true }; },
    async createCarouselContainer({ childIds }) { calls.push(['parent', childIds.length]); return { ok: true, containerId: 'p' }; },
  };
  const r = await createMedia(ig, { media_format: 'carousel', carousel_urls: ['https://a/1.mp4', 'https://a/2.jpg'] }, 'cap');
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [['child', 'video'], ['child', 'image'], ['wait', 60], ['wait', 'default'], ['parent', 2]]);
});

test('createMedia: every child is created before any wait; a child that never finishes stops before the parent', async () => {
  const calls = [];
  const ig = {
    async createChildContainer(a) { calls.push(`child:${a.videoUrl}`); return { ok: true, containerId: `c${calls.length}` }; },
    async waitContainer(id) { calls.push(`wait:${id}`); return id === 'c3' ? { ok: false, reason: 'container_not_ready' } : { ok: true }; },
    async createCarouselContainer() { calls.push('parent'); return { ok: true, containerId: 'p' }; },
    async publishContainer() { calls.push('publish'); return { outcome: 'published', mediaId: '1' }; },
  };
  const r = await createMedia(ig, { media_format: 'carousel', carousel_urls: ['https://a/1.mp4', 'https://a/2.mp4', 'https://a/3.mp4'] }, 'cap');
  assert.deepEqual(r, { ok: false, reason: 'carousel_child_2_container_not_ready' });
  assert.deepEqual(calls, ['child:https://a/1.mp4', 'child:https://a/2.mp4', 'child:https://a/3.mp4', 'wait:c1', 'wait:c2', 'wait:c3']);
  const failing = { ...ig, async createChildContainer(a) { calls.length = 0; return a.videoUrl.endsWith('2.mp4') ? { ok: false, reason: 'http_400' } : { ok: true, containerId: 'c' }; } };
  assert.deepEqual(await createMedia(failing, { media_format: 'carousel', carousel_urls: ['https://a/1.mp4', 'https://a/2.mp4'] }, 'cap'), { ok: false, reason: 'carousel_child_1_http_400' });
});

test('createMedia: carousel parent with video children gets the long wait; image-only parent keeps the default', async () => {
  const ig = {
    async createChildContainer() { return { ok: true, containerId: 'c' }; },
    async waitContainer() { return { ok: true }; },
    async createCarouselContainer() { return { ok: true, containerId: 'p' }; },
  };
  const v = await createMedia(ig, { media_format: 'carousel', carousel_urls: ['https://a/1.mp4', 'https://a/2.jpg'] }, 'cap');
  assert.deepEqual(v, { ok: true, containerId: 'p', waitOpts: { attempts: 60, intervalMs: 5000 } });
  const i = await createMedia(ig, { media_format: 'carousel', carousel_urls: ['https://a/1.jpg', 'https://a/2.jpg'] }, 'cap');
  assert.deepEqual(i, { ok: true, containerId: 'p' });
  const failing = { ...ig, async createCarouselContainer() { return { ok: false, reason: 'http_400' }; } };
  assert.deepEqual(await createMedia(failing, { media_format: 'carousel', carousel_urls: ['https://a/1.mp4'] }, 'cap'), { ok: false, reason: 'http_400' });
});

test('Instagram client: video child sends media_type VIDEO + video_url, image child unchanged', async () => {
  const { createInstagramClient } = await import('../scripts/instagram-graph.mjs');
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push(Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))));
    return { ok: true, status: 200, json: async () => ({ id: '17900000000000001' }) };
  };
  const ig = createInstagramClient({ accessToken: 'x'.repeat(30), igUserId: '17841423605720355', fetchImpl, sleep: async () => {} });
  assert.equal((await ig.createChildContainer({ videoUrl: 'https://a/1.mp4' })).ok, true);
  assert.equal((await ig.createChildContainer({ imageUrl: 'https://a/2.jpg' })).ok, true);
  assert.equal(sent[0].media_type, 'VIDEO'); assert.equal(sent[0].video_url, 'https://a/1.mp4'); assert.equal(sent[0].is_carousel_item, 'true');
  assert.equal(sent[0].image_url, undefined);
  assert.equal(sent[1].image_url, 'https://a/2.jpg'); assert.equal(sent[1].media_type, undefined);
});
