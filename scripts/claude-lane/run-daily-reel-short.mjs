#!/usr/bin/env node
// Claude Lane — short daily Reel PREVIEW (staging only).
// Builds a <=30 s version of the daily Reel: 2 stories that were not in the
// previous daily Reel, Spanish voice, English subtitles, a follow card at the
// end, and the caption with at most 5 hashtags.
//
// Preview only: it never calls Instagram, never writes claude-lane/queue/ and
// never commits. It writes <id>.mp4, <id>.jpg, <id>-caption.txt and <id>.json
// to $LANE_OUT so a person can watch the result.
// See docs/CLAUDE_LANE.md "Short daily Reel (staging preview)".

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

import { readBranchDrafts }        from './run-lane.mjs';
import { composeCaption }          from './lane-record.mjs';
import { renderReelCard }          from '../../claude-lane/render/render-card.mjs';
import { generateImage }           from '../../claude-lane/render/ai-image.mjs';
import { generateEnTTSWithTiming, ES_VOICE_EDGE } from './reel-tts.mjs';
import {
  buildSegmentArgs, buildConcatArgs, buildMuxArgs, buildMultiVoiceConcatArgs,
  measureAudioDuration, FONT_PATH,
} from './daily-reel-video.mjs';
import {
  previousReelContext, selectShortReelStories, spokenTextEs, planShortDurations,
  buildCtaFilters, buildShortReelCaptionFields, buildShortSubtitleFilters, SHORT_REEL_CTA_SECONDS,
} from './short-reel.mjs';

const OUT = process.env.LANE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'short-reel-'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'short-reel-tmp-'));
const QUEUE_DIR = path.resolve('claude-lane/queue');

const log = (stage, obj) => {
  const line = JSON.stringify({ stage, preview: true, ...obj });
  console.log(line);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=short-reel ${stage}::${line.slice(0, 900)}`);
};
const exec = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });

function readQueueRecords() {
  if (!fs.existsSync(QUEUE_DIR)) return [];
  return fs.readdirSync(QUEUE_DIR).filter(n => n.endsWith('.json')).flatMap(n => {
    try { return [JSON.parse(fs.readFileSync(path.join(QUEUE_DIR, n), 'utf8'))]; } catch { return []; }
  });
}

async function main() {
  const now = new Date();
  const contentId = `claude-${now.toISOString().slice(0, 10).replace(/-/g, '')}-short-reel-preview`;
  log('start', { contentId, now: now.toISOString() });

  // 1. Stories: top 2 of the last 24 h, without repeats from the last daily Reel.
  const previous = previousReelContext(readQueueRecords(), { before: now.toISOString() });
  const drafts = readBranchDrafts();
  const stories = selectShortReelStories(drafts, { now, previous });
  log('stories', { drafts: drafts.length, previous_ids: previous.ids.length, picked: stories.map(s => s.content_id) });
  if (stories.length < 1) { log('abort', { reason: 'no_fresh_story' }); process.exitCode = 1; return; }

  // 2. Spanish voice per story (with word timing for the English subtitles).
  const voices = [];
  for (let i = 0; i < stories.length; i++) {
    const dir = path.join(TMP, `s${i}`); fs.mkdirSync(dir, { recursive: true });
    const text = spokenTextEs(stories[i]);
    let r = null;
    try {
      r = await generateEnTTSWithTiming({ text, voice: ES_VOICE_EDGE, outPath: path.join(dir, 'voice-es.mp3'), timingPath: path.join(dir, 'timing.json') });
    } catch (e) { log('tts-error', { story: i + 1, error: String(e.message).slice(0, 200) }); }
    const seconds = r?.file ? measureAudioDuration(r.file) : 6;
    voices.push({ text, file: r?.file || null, wordTimings: r?.wordTimings || [], seconds });
    log('voice', { story: i + 1, words: text.split(/\s+/).length, seconds });
  }

  const plan = planShortDurations(voices.map(v => v.seconds));
  const used = stories.slice(0, plan.keep);
  log('plan', plan);

  // 3. Cards and video segments.
  const segments = [];
  let cover = null;
  for (let i = 0; i < used.length; i++) {
    const illustration = await generateImage(used[i].image_prompt, {
      token: process.env.CF_AI_TOKEN, accountId: process.env.CF_ACCOUNT_ID,
    }).catch(() => null);
    const jpg = await renderReelCard(used[i], { illustration });
    const cardPath = path.join(TMP, `card-${i}.jpg`); fs.writeFileSync(cardPath, jpg);
    if (i === 0) cover = cardPath;

    const dur = plan.durations[i];
    // English subtitles, timed to the Spanish voice; they stop where the voice stops.
    const subs = buildShortSubtitleFilters({
      text: used[i].headline_en || used[i].headline || '', wordTimings: voices[i].wordTimings,
      fontPath: FONT_PATH, totalSec: voices[i].file ? Math.min(dur, voices[i].seconds + 0.3) : dur,
    });
    const isLast = i === used.length - 1;
    const cta = isLast ? buildCtaFilters({ startSec: dur - SHORT_REEL_CTA_SECONDS, endSec: dur }) : [];
    const segPath = path.join(TMP, `seg-${i}.mp4`);
    const r = buildSegmentArgs({
      imagePath: cardPath, titleEs: used[i].headline_en || '', subtitleFilters: [...subs, ...cta],
      durationSec: dur, storyNumber: i + 1, totalStories: used.length, outPath: segPath,
    });
    if (!r.ok) throw new Error(`segment_${i + 1}:${r.reason}`);
    exec('ffmpeg', r.args);
    segments.push(segPath);
  }

  const listPath = path.join(TMP, 'concat.txt');
  const videoPath = path.join(TMP, 'video.mp4');
  const cr = buildConcatArgs({ segmentPaths: segments, concatListPath: listPath, outPath: videoPath });
  if (!cr.ok) throw new Error(cr.reason);
  fs.writeFileSync(listPath, cr.concatContent);
  exec('ffmpeg', cr.args);

  // 4. Audio: voices with 1 s gaps, then silence to the end of the video.
  const voiceFiles = voices.slice(0, used.length).map(v => v.file).filter(Boolean);
  const audioPath = path.join(TMP, 'audio.m4a');
  if (voiceFiles.length === used.length) {
    const mv = path.join(TMP, 'voices.mp3');
    const mvr = buildMultiVoiceConcatArgs({ audioFiles: voiceFiles, outPath: mv });
    if (!mvr.ok) throw new Error(mvr.reason);
    exec('ffmpeg', mvr.args);
    exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mv,
      '-af', `apad=whole_dur=${plan.totalSec}`, '-c:a', 'aac', '-b:a', '128k', audioPath]);
  } else {
    log('audio', { type: 'silence', reason: 'voice_missing' });
    exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=0:d=${plan.totalSec}`,
      '-c:a', 'aac', '-b:a', '64k', audioPath]);
  }

  const mp4 = path.join(OUT, `${contentId}.mp4`);
  const mr = buildMuxArgs({ videoPath, audioPath, outPath: mp4 });
  if (!mr.ok) throw new Error(mr.reason);
  exec('ffmpeg', mr.args);
  fs.copyFileSync(cover, path.join(OUT, `${contentId}.jpg`));

  // 5. Caption exactly as the publisher would compose it.
  const fields = buildShortReelCaptionFields(used);
  const sourceNames = [...new Set(used.flatMap(s => s.source_names || []))];
  const caption = composeCaption({ ...fields, source_names: sourceNames, ai_illustration: used.some(s => s.ai_illustration === true) });
  fs.writeFileSync(path.join(OUT, `${contentId}-caption.txt`), `${caption}\n`);
  fs.writeFileSync(path.join(OUT, `${contentId}.json`), JSON.stringify({
    content_id: contentId, created_at: now.toISOString(), total_seconds: plan.totalSec,
    story_ids: used.map(s => s.content_id), spoken_es: voices.slice(0, used.length).map(v => v.text),
    skipped_from_previous_reel: previous.ids, caption,
  }, null, 2));
  log('done', { mp4, totalSec: plan.totalSec, stories: used.length, caption_chars: caption.length });
}

main().catch(e => { console.error('short-reel fatal:', e); process.exitCode = 1; });
