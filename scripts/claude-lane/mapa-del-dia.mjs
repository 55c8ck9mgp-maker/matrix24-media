// "El mapa del día" (Justen, 2026-12-21): one story a day, explained in a
// 6-slide map carousel. Pure functions; publishing reuses the daily-Reel
// engine (runDailyReelPublish: preflight, durable claim committed with the
// slides, one media_publish, publish_unknown never retried).
import { explainerErrors } from './lane-record.mjs';
import { scoreStory } from './story-ranker.mjs';

export const mapaId = (now = Date.now()) => `claude-${new Date(now).toISOString().slice(0, 10).replace(/-/g, '')}-mapa-del-dia`;
export const MAPA_ID_RE = /^claude-\d{8}-mapa-del-dia$/;
export const MAPA_DIR = 'claude-lane/media/mapa';
const TAG_RE = /^#[\p{L}\p{N}_]+$/u;
const BASE_TAGS = ['#MATRIX24', '#ElMapaDelDia', '#geopolitica', '#noticias'];

const hasMap = d => Array.isArray(d?.map?.focus) && d.map.focus.length > 0;
const nonEmpty = v => typeof v === 'string' && v.trim().length > 0;

// Story ids already explained in an earlier mapa record (never repeat a story).
export function usedStoryIds(entries) {
  return new Set(entries.map(e => e.record?.mapa?.story_id).filter(Boolean));
}

/**
 * Best draft of the last 24 h that has a valid explainer, a map and two sources,
 * and was not explained before. Highest scoreStory, then newest.
 */
export function selectMapaStory(drafts, { now = Date.now(), used = new Set(), windowMs = 24 * 3600 * 1000 } = {}) {
  const ok = (drafts || []).filter(d => {
    const t = Date.parse(d?.created_at || '');
    return Number.isFinite(t) && t <= now && now - t <= windowMs
      && nonEmpty(d?.content_id) && !used.has(d.content_id)
      && d.explainer != null && explainerErrors(d.explainer).length === 0
      && hasMap(d) && nonEmpty(d.headline_es) && nonEmpty(d.summary_es)
      && Array.isArray(d.source_urls) && d.source_urls.length >= 2;
  });
  ok.sort((a, b) => scoreStory(b) - scoreStory(a) || Date.parse(b.created_at) - Date.parse(a.created_at));
  return ok[0] || null;
}

export function slidePath(contentId, i, ext = 'jpg') {
  if (!MAPA_ID_RE.test(contentId)) throw new Error('BAD_MAPA_ID');
  if (!['jpg', 'mp4'].includes(ext)) throw new Error('BAD_SLIDE_EXT');
  return `${MAPA_DIR}/${contentId}/slide-${i + 1}.${ext}`;
}

/**
 * Files to commit and carousel URLs for the slides: a narrated MP4 where one
 * was built, the JPEG otherwise; the cover JPEG is always committed (image_url,
 * Facebook photo). `narrated[i]` = { kind: 'video', buffer } | { kind: 'image' }.
 */
export function slideAssets(contentId, jpegs, narrated = [], urlOf = p => p) {
  const files = []; const urls = [];
  jpegs.forEach((jpg, i) => {
    const v = narrated[i];
    if (v?.kind === 'video' && v.buffer?.length) {
      const p = slidePath(contentId, i, 'mp4');
      files.push({ path: p, buffer: v.buffer }); urls.push(urlOf(p));
      if (i === 0) files.push({ path: slidePath(contentId, 0), buffer: jpg });
    } else {
      const p = slidePath(contentId, i);
      files.push({ path: p, buffer: jpg }); urls.push(urlOf(p));
    }
  });
  return { files, slideUrls: urls, coverUrl: urlOf(slidePath(contentId, 0)), narratedCount: narrated.filter(v => v?.kind === 'video').length };
}

/** Schema-valid lane record (status draft), media_format carousel. */
export function buildMapaRecord({ contentId, createdAt, story, slideUrls, coverUrl = slideUrls[0], narrated = false }) {
  const x = story.explainer;
  const tags = [...BASE_TAGS];
  for (const t of story.hashtags || []) if (TAG_RE.test(t) && !tags.some(y => y.toLowerCase() === t.toLowerCase())) tags.push(t);
  return {
    lane: 'claude',
    content_id: contentId,
    status: 'draft',
    created_at: createdAt,
    category: story.category || 'World',
    headline: `Map of the day: ${story.headline}`.slice(0, 160),
    headline_es: `El mapa del día: ${story.headline_es}`.slice(0, 160),
    caption_es: [
      `🗺️ ${x.hook_es}`,
      `${story.headline_es}. ${story.summary_es}`.replace(/\.\./g, '.'),
      narrated ? '🔊 Sube el volumen y desliza: el contexto, por qué importa y qué viene ahora.' : '👉 Desliza: el contexto, por qué importa y qué viene ahora.',
      `📤 ${x.share_es}`,
      'Sigue a @matrix24global: el mundo explicado, cada día.',
    ].join('\n\n'),
    caption_en: `🗺️ Map of the day: ${story.headline}${nonEmpty(story.summary_en) ? `\n${story.summary_en}` : ''}`,
    source_urls: story.source_urls,
    source_names: story.source_names,
    hashtags: tags.slice(0, 10),
    media_format: 'carousel',
    image_url: coverUrl,
    carousel_urls: slideUrls,
    map: story.map,
    mapa: { story_id: story.content_id },
    publish_attempt_id: null,
    ig_media_id: null,
    history: [],
  };
}
