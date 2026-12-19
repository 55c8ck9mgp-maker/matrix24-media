// Claude Lane — short daily Reel (staging, preview only).
// Pure helpers for a <=30 s daily Reel: fewer stories, Spanish voice, English
// subtitles, a follow call-to-action and at most 5 hashtags. It also skips
// stories that were already in the previous daily Reel.
// Nothing here calls FFmpeg, the network or Instagram.
// See docs/CLAUDE_LANE.md "Short daily Reel (staging preview)".

import { selectTopStories } from './story-ranker.mjs';
import { escapeDratext, FONT_PATH } from './daily-reel-video.mjs';

export const SHORT_REEL_MAX_SECONDS = 30;
export const SHORT_REEL_STORIES = 2;
export const SHORT_REEL_MAX_WORDS = 24;      // spoken words per story
export const SHORT_REEL_CTA_SECONDS = 2;     // end card time after the last word
export const SHORT_REEL_MAX_TAGS = 5;        // Instagram caps captions at 5 hashtags
const BASE_TAGS = ['#matrix24', '#noticias', '#worldnews'];
const NUM = ['1️⃣', '2️⃣', '3️⃣'];

const STOP = new Set([
  'that', 'this', 'with', 'from', 'over', 'into', 'after', 'about', 'their', 'says', 'said', 'will', 'have', 'been', 'more', 'than',
  'para', 'tras', 'como', 'pero', 'sobre', 'entre', 'desde', 'hasta', 'contra', 'dice', 'dijo', 'esta', 'este', 'estos', 'estas',
  'unos', 'unas', 'cuatro', 'least', 'menos', 'deja', 'their', 'what', 'when',
]);

const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Distinctive words of a headline (4+ letters, accents removed, no filler words). */
export function headlineTokens(text) {
  const words = norm(text).match(/[a-z0-9]+/g) || [];
  return new Set(words.filter(w => w.length >= 4 && !STOP.has(w)));
}

/**
 * True when two headlines describe the same story: at least 3 distinctive
 * words, and at least half of the shorter headline's words appear in the other.
 */
export function isSameStory(a, b, threshold = 0.5) {
  const A = headlineTokens(a); const B = headlineTokens(b);
  const min = Math.min(A.size, B.size);
  if (min < 3) return false;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common >= 3 && common / min >= threshold;
}

/**
 * Story ids and headline lines of the newest daily Reel record that is not
 * discarded. `records` are lane queue records (any order).
 */
export function previousReelContext(records, { before = null } = {}) {
  const reels = (records || [])
    .filter(r => r?.daily_reel && r.status !== 'discarded')
    .filter(r => !before || String(r.created_at) < before)
    .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
  const r = reels[0];
  if (!r) return { ids: [], texts: [] };
  const lines = [r.caption_es, r.caption_en].join('\n').split('\n')
    .map(l => l.replace(/^\s*(\d️⃣|\d+\.)\s*/u, '').trim())
    .filter(l => l && !/^(resumen del d[ií]a|today'?s summary)/i.test(l));
  return { ids: [...(r.daily_reel.story_ids || [])], texts: lines };
}

/** Top stories, leaving out anything already told in the previous Reel. */
export function selectShortReelStories(drafts, { now = new Date(), previous = { ids: [], texts: [] }, n = SHORT_REEL_STORIES } = {}) {
  const ids = new Set(previous.ids || []);
  const texts = previous.texts || [];
  const fresh = (drafts || []).filter(d => {
    if (d?.content_id && ids.has(d.content_id)) return false;
    const heads = [d?.headline_en, d?.headline, d?.headline_es].filter(Boolean);
    return !heads.some(h => texts.some(t => isSameStory(h, t)));
  });
  return selectTopStories(fresh, n, { now });
}

const words = s => String(s ?? '').trim().split(/\s+/).filter(Boolean);
const firstSentence = s => (String(s ?? '').trim().match(/^.*?[.!?](\s|$)/) || [String(s ?? '').trim()])[0].trim();

/**
 * Spanish text the voice reads: the headline, plus the first sentence of the
 * summary when both fit in `maxWords`. A headline that is too long is cut at a
 * word boundary.
 */
export function spokenTextEs(story, maxWords = SHORT_REEL_MAX_WORDS) {
  const head = String(story?.headline_es || story?.headline_en || story?.headline || '').trim().replace(/[.\s]+$/, '');
  if (!head) return '';
  const hw = words(head);
  if (hw.length >= maxWords) return `${hw.slice(0, maxWords).join(' ')}.`;
  const extra = firstSentence(story?.summary_es);
  if (extra && hw.length + words(extra).length <= maxWords) return `${head}. ${extra}`;
  return `${head}.`;
}

/**
 * Whole-second segment lengths for the stories that fit in maxTotal.
 * Each segment is its voice length plus 1 s (the silence between voices in
 * buildMultiVoiceConcatArgs), so picture and voice stay in step. The last kept
 * segment also holds the call-to-action. Stories that do not fit are dropped
 * from the end; at least one story is always kept.
 */
export function planShortDurations(voiceSeconds, { maxTotal = SHORT_REEL_MAX_SECONDS, ctaSec = SHORT_REEL_CTA_SECONDS, minSec = 4 } = {}) {
  const segs = (voiceSeconds || []).map(v => Math.max(minSec, Math.ceil((Number(v) || 0) + 1)));
  let keep = segs.length;
  const total = k => segs.slice(0, k).reduce((a, b) => a + b, 0) + ctaSec;
  while (keep > 1 && total(keep) > maxTotal) keep--;
  const durations = segs.slice(0, keep);
  if (durations.length) durations[durations.length - 1] += ctaSec;
  // A single story longer than maxTotal is capped (its voice is cut by -shortest).
  const sum = durations.reduce((a, b) => a + b, 0);
  if (sum > maxTotal && durations.length) durations[durations.length - 1] -= sum - maxTotal;
  return { keep, durations, totalSec: durations.reduce((a, b) => a + b, 0) };
}

/**
 * Drawtext filters for the closing call-to-action, Spanish and English at the
 * same size (brand rule), shown from startSec to endSec of the last segment.
 */
export function buildCtaFilters({ startSec, endSec, fontPath = FONT_PATH }) {
  if (!(endSec > startSec) || startSec < 0) return [];
  const style = 'x=(w-tw)/2:fontsize=46:fontcolor=white:box=1:boxcolor=0x0b1530@0.85:boxborderw=22';
  const on = `enable='between(t,${startSec.toFixed(2)},${endSec.toFixed(2)})'`;
  return [
    `drawtext=fontfile=${fontPath}:text='${escapeDratext('SÍGUENOS PARA EL RESUMEN DIARIO')}':${style}:y=820:${on}`,
    `drawtext=fontfile=${fontPath}:text='${escapeDratext('FOLLOW FOR THE DAILY BRIEF')}':${style}:y=920:${on}`,
    `drawtext=fontfile=${fontPath}:text='${escapeDratext('@matrix24global')}':${style}:y=1020:${on}`,
  ];
}

/**
 * Caption fields for composeCaption(): the first story's headline opens the
 * caption (no "Resumen del día:" lead-in), a follow line closes each
 * language, and the hashtags are the 3 brand tags plus up to 2 story tags.
 */
export function buildShortReelCaptionFields(stories) {
  const used = (stories || []).filter(s => s?.headline_es || s?.headline_en || s?.headline);
  const es = s => s.headline_es || s.headline_en || s.headline;
  const en = s => s.headline_en || s.headline || s.headline_es;
  const caption_es = [...used.map((s, i) => `${NUM[i] || `${i + 1}.`} ${es(s)}`), '', '👉 Síguenos para el resumen diario'].join('\n');
  const caption_en = [...used.map((s, i) => `${NUM[i] || `${i + 1}.`} ${en(s)}`), '', '👉 Follow for the daily brief'].join('\n');
  const tags = [...BASE_TAGS];
  const generic = new Set(['#matrix24', '#noticias', '#worldnews', '#news', '#breaking', '#breakingnews', '#world', '#mundo']);
  for (const s of used) {
    const t = (s.hashtags || []).find(x => /^#[\p{L}\p{N}_]+$/u.test(x) && !generic.has(x.toLowerCase())
      && !tags.some(y => y.toLowerCase() === x.toLowerCase()));
    if (t && tags.length < SHORT_REEL_MAX_TAGS) tags.push(t);
  }
  return { caption_es, caption_en, hashtags: tags.slice(0, SHORT_REEL_MAX_TAGS) };
}

/** Words of `text` grouped into lines of at most maxChars (a longer word stands alone). */
export function chunkSubtitle(text, maxChars = 30) {
  const out = [];
  let cur = '';
  for (const w of words(text)) {
    if (cur && (cur.length + 1 + w.length) > maxChars) { out.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Timed one-line subtitles that fit the 1080 px width (<=30 characters a line
 * at 44 px). Lines follow the voice's word timing when there is one (each line
 * takes the same share of the spoken words as of the text), otherwise they are
 * spread evenly over the segment.
 */
export function buildShortSubtitleFilters({ text, wordTimings = [], totalSec, fontPath = FONT_PATH, maxChars = 30 }) {
  const lines = chunkSubtitle(text, maxChars);
  if (!lines.length || !(totalSec > 0)) return [];
  const style = 'x=(w-tw)/2:y=1750:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=16';
  const totalWords = lines.reduce((a, l) => a + words(l).length, 0);
  const wt = Array.isArray(wordTimings) ? wordTimings : [];
  const sec = t => t / 10_000_000;
  const speechEnd = wt.length ? Math.min(sec(wt[wt.length - 1].offset + wt[wt.length - 1].duration), totalSec - 0.05) : totalSec - 0.05;
  let done = 0;
  return lines.map((line, i) => {
    const n = words(line).length;
    let start; let end;
    if (wt.length) {
      const a = Math.min(wt.length - 1, Math.floor((done / totalWords) * wt.length));
      const b = Math.min(wt.length - 1, Math.max(a, Math.floor(((done + n) / totalWords) * wt.length) - 1));
      start = i === 0 ? 0 : sec(wt[a].offset);
      end = i === lines.length - 1 ? speechEnd : sec(wt[b].offset + wt[b].duration);
    } else {
      start = (done / totalWords) * speechEnd;
      end = ((done + n) / totalWords) * speechEnd;
    }
    done += n;
    end = Math.max(start + 0.3, Math.min(end, totalSec - 0.05));
    return `drawtext=fontfile=${fontPath}:text='${escapeDratext(line)}':${style}:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'`;
  });
}
