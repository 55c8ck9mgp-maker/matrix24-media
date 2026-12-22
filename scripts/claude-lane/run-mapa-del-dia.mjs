#!/usr/bin/env node
// CLI for "El mapa del día" (scripts/claude-lane/mapa-del-dia.mjs).
//   --check   read-only gate (after reconciling, when live): proceed=true|false.
//   (default) pick the story, render the 6 slides, publish them as today's carousel
//             through the daily-Reel engine (claim committed with the slides first).
// Live only when CLAUDE_LANE_ENABLED is exactly "true"; otherwise a dry run that
// writes the slides to $LANE_OUT for review and publishes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { createInstagramClient } from '../instagram-graph.mjs';
import { createGitStore } from './git-store.mjs';
import { fsReadOnlyStore } from './run-publisher.mjs';
import { reconcile } from './reconcile.mjs';
import { REPO } from './media-url.mjs';
import { PUBLISH_SETTLE_MS } from './publisher.mjs';
import { preflight, runDailyReelPublish } from './daily-reel-publish.mjs';
import { readBranchDrafts } from './run-lane.mjs';
import os from 'node:os';
import { buildMapaRecord, mapaId, selectMapaStory, slideAssets, usedStoryIds } from './mapa-del-dia.mjs';
import { buildNarratedSlides, mapaNarrations } from './mapa-audio.mjs';
import { generateEsTTSWithTiming } from './reel-tts.mjs';
import { measureAudioDuration } from './daily-reel-video.mjs';

const LIVE = process.env.CLAUDE_LANE_ENABLED === 'true';
const OUT = process.env.LANE_OUT || null;
const log = (stage, obj) => {
  const line = JSON.stringify({ stage, live: LIVE, ...obj });
  console.log(line);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=lane mapa ${stage}::${line.replace(/\n/g, ' ').slice(0, 900)}`);
};
const setOutput = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

async function main() {
  const now = Date.now();
  const contentId = mapaId(now);
  const store = LIVE ? createGitStore() : fsReadOnlyStore();
  const token = process.env.IG_CLAUDE_ACCESS_TOKEN;
  const igUserId = process.env.IG_CLAUDE_USER_ID;
  const haveToken = typeof token === 'string' && token.trim().length >= 20;
  const ig = haveToken ? createInstagramClient({ accessToken: token, igUserId }) : null;

  if (process.argv.includes('--check')) {
    if (ig) log('reconcile', await reconcile({ store, ig, live: LIVE }));
    const gate = preflight(await store.list(), { contentId, now });
    log('preflight', gate);
    setOutput('proceed', gate.proceed ? 'true' : 'false');
    return;
  }

  const entries = await store.list();
  const story = selectMapaStory(readBranchDrafts(), { now, used: usedStoryIds(entries) });
  if (!story) { log('no_story', { reason: 'no draft of the last 24 h has a valid explainer and map', content_id: contentId }); return; }
  log('story', { story_id: story.content_id, headline_es: story.headline_es });

  const { renderMapaSlides } = await import('../../claude-lane/render/render-mapa.mjs');
  const createdAt = new Date(now).toISOString();
  const slides = await renderMapaSlides(story, createdAt);
  // Narrated slides (2026-12-22): one MP4 per slide with its own Spanish voice;
  // any slide whose voice or encode fails stays a JPEG.
  const narrated = await buildNarratedSlides(slides, mapaNarrations(story), {
    tts: generateEsTTSWithTiming, measure: f => measureAudioDuration(f),
    tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-audio-')), log,
  });
  const { files, slideUrls, coverUrl, narratedCount } = slideAssets(contentId, slides, narrated,
    p => `https://raw.githubusercontent.com/${REPO}/main/${p}`);
  log('slides', { narrated: narratedCount, images: slides.length - narratedCount });
  if (OUT) { fs.mkdirSync(OUT, { recursive: true }); files.forEach(f => fs.writeFileSync(path.join(OUT, path.basename(f.path)), f.buffer)); }
  const record = buildMapaRecord({ contentId, createdAt, story, slideUrls, coverUrl, narrated: narratedCount > 0 });
  if (OUT) fs.writeFileSync(path.join(OUT, `${contentId}.json`), JSON.stringify(record, null, 2));

  if (LIVE && !ig) throw new Error('MISSING_ACCESS_TOKEN');
  const readQuota = async () => {
    const res = await fetch(`https://graph.instagram.com/v23.0/${igUserId}/content_publishing_limit?fields=config,quota_usage`,
      { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`QUOTA_HTTP_${res.status}`);
    const d = (await res.json())?.data?.[0];
    return { total: Number(d?.config?.quota_total), used: Number(d?.quota_usage) };
  };
  const result = await runDailyReelPublish({
    mode: LIVE ? 'live' : 'dry-run', enabled: LIVE, store, ig,
    readQuota: LIVE ? readQuota : async () => ({ total: 100, used: 0 }),
    record, files, now, cdnWaitMs: 30000, settleMs: PUBLISH_SETTLE_MS,
  });
  log('publish', result.caption ? { ...result, caption: `${result.caption.slice(0, 160)}…` } : result);
  if (!['published', 'would_publish', 'already_exists', 'spacing', 'outside_window'].includes(result.outcome)) process.exitCode = 1;
}

main().catch(e => { log('fatal', { error: e.message }); process.exit(1); });
