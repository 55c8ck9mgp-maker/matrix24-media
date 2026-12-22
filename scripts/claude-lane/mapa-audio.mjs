// "El mapa del día" narrated slides (Justen, 2026-12-22): each slide becomes a
// short MP4 (the same slide image + its own Spanish narration), so the audio of
// a slide plays when the viewer swipes to it. Instagram carousels may mix image
// and video children; music from Instagram's library is Reels-only via the API.
// Pure helpers (texts, durations, ffmpeg args) plus a builder that falls back to
// the plain JPEG for any slide whose voice or video could not be made.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const MIN_SLIDE_SEC = 4;
export const MAX_SLIDE_SEC = 59;   // Instagram carousel videos: 3-60 s
export const TAIL_SEC = 0.8;       // silence after the voice before the slide ends
export const COVER_ZOOM = 0.03;    // gentle zoom on the map cover only

const clean = s => String(s ?? '').trim().replace(/\s+/g, ' ');
const sentence = s => { const t = clean(s).replace(/[.\s]+$/, ''); return t ? `${t}.` : ''; };

/** The Spanish text read on each of the 6 slides (same order as mapaSlidesHtml). */
export function mapaNarrations(story) {
  const x = story?.explainer || {};
  return [
    clean(x.hook_es),
    [`Qué pasó.`, sentence(story?.headline_es), sentence(story?.summary_es)].filter(Boolean).join(' '),
    `El contexto. ${sentence(x.context_es)}`,
    `Por qué importa. ${sentence(x.why_es)}`,
    `Qué viene ahora. ${sentence(x.next_es)}`,
    `${sentence(x.share_es)} Sigue a MATRIX 24 para entender el mundo cada día.`,
  ].map(clean);
}

export function slideSeconds(voiceSec) {
  const n = Number(voiceSec);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(MAX_SLIDE_SEC, Math.max(MIN_SLIDE_SEC, Math.ceil(n + TAIL_SEC)));
}

/** ffmpeg args: still 1080x1350 slide + voice -> H.264/AAC MP4 (zoom on the cover). */
export function slideVideoArgs({ imagePath, audioPath, durationSec, outPath, zoom = false }) {
  if (!/\.jpe?g$/i.test(String(imagePath))) return { ok: false, reason: 'imagePath_must_be_jpeg' };
  if (!/\.(mp3|m4a|wav)$/i.test(String(audioPath))) return { ok: false, reason: 'audioPath_must_be_audio' };
  if (!Number.isInteger(durationSec) || durationSec < MIN_SLIDE_SEC || durationSec > MAX_SLIDE_SEC) return { ok: false, reason: 'bad_duration' };
  if (!String(outPath).endsWith('.mp4')) return { ok: false, reason: 'outPath_must_be_mp4' };
  const frames = durationSec * 30;
  const v = zoom
    ? `scale=1080:1350,zoompan=z='1+${COVER_ZOOM}*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1350:fps=30,format=yuv420p`
    : 'scale=1080:1350,fps=30,format=yuv420p';
  return { ok: true, args: [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-loop', '1', '-framerate', '30', '-i', imagePath,
    '-i', audioPath,
    '-filter_complex', `[0:v]${v}[v];[1:a]aresample=44100,apad[a]`,
    '-map', '[v]', '-map', '[a]', '-t', String(durationSec),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', outPath,
  ] };
}

/**
 * Build one narrated MP4 per slide. Returns, per slide, { kind: 'video', buffer }
 * or { kind: 'image' } when the voice or the encode failed (the JPEG is used).
 * @param {Buffer[]} jpegs   rendered slides
 * @param {string[]} texts   mapaNarrations(story)
 * @param {object}   deps    { tts({text,outPath,timingPath}) -> {file}|null, measure(file)->sec, exec, tmpDir }
 */
export async function buildNarratedSlides(jpegs, texts, { tts, measure, exec = execFileSync, tmpDir, log = () => {} }) {
  const out = [];
  for (let i = 0; i < jpegs.length; i++) {
    const dir = path.join(tmpDir, `s${i + 1}`);
    fs.mkdirSync(dir, { recursive: true });
    const img = path.join(dir, 'slide.jpg');
    fs.writeFileSync(img, jpegs[i]);
    try {
      if (!texts[i]) throw new Error('no_text');
      const voice = await tts({ text: texts[i], outPath: path.join(dir, 'voice.mp3'), timingPath: path.join(dir, 't.json') });
      if (!voice?.file) throw new Error('tts_failed');
      const sec = slideSeconds(measure(voice.file));
      if (!sec) throw new Error('bad_voice_duration');
      const mp4 = path.join(dir, 'slide.mp4');
      const a = slideVideoArgs({ imagePath: img, audioPath: voice.file, durationSec: sec, outPath: mp4, zoom: i === 0 });
      if (!a.ok) throw new Error(a.reason);
      exec('ffmpeg', a.args, { stdio: 'pipe' });
      const buffer = fs.readFileSync(mp4);
      if (!buffer.length) throw new Error('empty_mp4');
      out.push({ kind: 'video', buffer, seconds: sec });
      log('slide_video', { slide: i + 1, seconds: sec });
    } catch (e) {
      out.push({ kind: 'image' });
      log('slide_image_fallback', { slide: i + 1, reason: String(e.message).slice(0, 80) });
    }
  }
  return out;
}
