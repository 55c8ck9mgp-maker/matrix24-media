# Claude Lane — separate autonomous publication lane

**Approved by:** Justen (project owner), 2026-10-06, in the Claude chat
where he chose "option B" (full autonomy for Claude's own lane) over
per-batch approval. This file and the PR that adds it are the record.

**Status:** governance only. No publishing code exists yet. Nothing runs
until the code below is built, reviewed, tested without publishing, and
Justen sets the repository variable `CLAUDE_LANE_ENABLED=true`.

## What it is

A second lane that researches, writes (Spanish + English), renders and
publishes its own stories to @matrix24global, in parallel with the Core v2
lane (ChatGPT Publisher). The two lanes never share queue records.

| | Core v2 lane | Claude Lane |
| --- | --- | --- |
| Queue | `queue/` | `claude-lane/queue/` |
| Publisher | ChatGPT Publisher (Metricool/Windsor) | GitHub Actions workflow, Instagram Graph API |
| Meta app / token | existing | "MATRIX 24 Claude Publisher" / `IG_CLAUDE_ACCESS_TOKEN` |
| Publication approval | Justen per batch (G4) | none per post; limited by the rules below |

## Rules the lane must enforce in code

1. **Isolation.** Never reads `queue/` for publication and never writes,
   reserves or reconciles anything there. It may read `queue/` and
   `editorial/` only to detect duplicates.
2. **Cross-lane duplicate check.** Before reserving, skip the story if the
   same event (source URLs or normalized headline) is already in `queue/`,
   `editorial/`, or the last 72 h of the live feed.
3. **One durable claim, one attempt.** Commit a `publishing` claim with a
   new `publish_attempt_id` before calling Instagram. Exactly one
   `media_publish` call per attempt.
4. **No blind retry.** A returned media ID means `published`. Anything
   else means `publish_unknown`; it is resolved only by positive evidence
   in the feed, never by age, and never republished automatically. While a
   record is `publishing` or `publish_unknown` the lane publishes nothing
   else; the owner clears a confirmed failure with the Recovery workflow.
5. **Volume and spacing (changed by Justen 2026-10-06).** No daily cap: the
   lane publishes as much relevant news as exists, 24/7. Limits: at least 15
   minutes between lane posts, and none when the account's
   `content_publishing_limit` shows fewer than 10 posts remaining (Instagram
   allows 100 API posts per 24 h, shared with the Core v2 lane).
6. **Kill switch.** Each run exits without side effects unless
   `CLAUDE_LANE_ENABLED` is exactly `true`.
7. **No secrets in logs or records.** The token is used only as a header.
8. **Token renewal.** A scheduled read-only-safe job refreshes the
   long-lived token before expiry and alerts Justen if refresh fails.

All eight Production invariants in `CLAUDE.md` apply unchanged.

## Build order (each step its own PR)

1. Lane queue schema and validator, with tests — `scripts/claude-lane/lane-record.mjs`, `tests/claude-lane-record.test.mjs`, CI `claude-lane-ci.yml`.
2. Publisher workflow in dry-run mode (builds the container payload,
   never calls `media_publish`), with tests for rules 1–7 —
   `scripts/claude-lane/publisher.mjs` (engine, already covers the live
   sequence against fakes), `dedupe.mjs`, `run-publisher.mjs` (refuses live),
   workflow `claude-lane-publisher.yml` (manual, read-only).
   A claim may return to `ready_to_publish` only with a `not_invoked`
   history entry for the same attempt (container failed or never ready, so
   `media_publish` was provably not called).
3. Image rendering for lane stories (free tooling only) —
   `scripts/claude-lane/render_card.py` draws a 1080x1350 text card (no AI
   imagery). The JPEG is committed to `claude-lane/media/` and served from
   raw.githubusercontent.com (`media-url.mjs`); verified 2026-10-06 that the
   URL returns `image/jpeg` and Instagram accepts it for a private container.
3b. Producer and pipeline — `research.mjs` (RSS consensus: the same event
   from >= 2 independent outlets in the last 12 h; bilingual draft written by
   GitHub Models with the job token, free; `guardFacts` rejects any number or
   non-initial capitalized name not present in the sources), `git-store.mjs`
   (CAS on blob hash, only `claude-lane/` paths, a claim counts only once it is
   on `origin/main`), `reconcile.mjs` (exact single caption match only),
   `run-lane.mjs` and workflow `claude-lane-pipeline.yml` (every 15 min at :04/:19/:34/:49; drafts task hourly at :20, up to 3 drafts per run).
   While `CLAUDE_LANE_ENABLED` is not `true` every run is a dry run that
   uploads the draft and card as the `claude-lane-preview` artifact.
3c. Drafts written by Claude (2026-10-06). GitHub Models answered every request
   with a bare "OK", so the bilingual drafts are written by a Claude scheduled
   research task ("MATRIX 24 — Claude Lane drafts") that pushes only
   `claude-lane/drafts/<content_id>.json` to branch `claude/lane-drafts`. The
   pipeline adopts at most one new, valid, < 24 h old draft per run, resets all
   state fields, renders the card and marks it `ready_to_publish`. The LLM
   task never touches `main`, `queue/` or Instagram.
3d. Card v2 (2026-10-06, Justen's request): `claude-lane/render/` builds a
   1080x1350 card from an HTML template (headlines ES/EN with highlights,
   locator map from Natural Earth via world-atlas, summaries, sources) and
   screenshots it with Chromium. The illustration is generated with Cloudflare
   Workers AI (FLUX.1 schnell, free allocation, secret `CF_AI_TOKEN`) from the
   draft's `image_prompt` plus fixed safety rules: generic scenes only, no
   identifiable real people, no text/logos/flags, never presented as a photo of
   the event. Cards with an illustration show "Ilustración IA · AI
   illustration" and the caption adds an AI note (`ai_illustration: true`).
   Any failure falls back to the v1 text card; a story is never blocked.
4. Token renewal job — `refresh-token.mjs` + `claude-lane-token-refresh.yml` (Mondays 09:23 UTC). Red run = owner action needed.
   Since 2026-12-19 a refresh that returns a different token string with at
   least 20 days of life counts as success (green). Instagram returns a new
   string every time and the refresh keeps the saved token alive; the runs from
   Oct 12 to Dec 15 were red only because of that, while posting continued.
   Red now means: refresh rejected, under 20 days left, or secret missing.
5. Justen sets `CLAUDE_LANE_ENABLED=true`; first live post observed.

## Facebook (approved by Justen 2026-10-07)

Justen asked that the lane's stories also appear on the Matrix24global
Facebook Page, as the Core v2 lane's did through Metricool. Built as a
separate mirror, not inside the Instagram publisher (Phase 3 rule: no single
transaction across platforms):

- Code: `scripts/claude-lane/facebook.mjs` (engine, Graph API client),
  `scripts/claude-lane/run-facebook.mjs`, workflow
  `claude-lane-facebook.yml` (`11,26,41,56 * * * *`, 7 minutes after the
  Instagram pipeline, same `claude-lane` concurrency group).
- Access: Meta app "MATRIX 24 Claude Publisher", use case "Manage everything
  on your Page", permissions `pages_show_list`, `pages_read_engagement`,
  `pages_manage_posts`, granted by Justen for the Matrix24global Page only
  (page id `1300936266441859`). Secret `FB_CLAUDE_USER_TOKEN` (user token,
  about 60 days); the Page token is derived in memory on every run and is
  never stored or logged. Each run reports the days left and turns into a
  warning under 14 days; renewal is a manual owner step for now.
- What it posts: only stories the Instagram side already marked
  `published` (or `reconciled`) in the last hour, oldest first, one per run,
  at least 10 minutes apart. Same caption and image as Instagram. Turning it
  on never back-fills older stories.
- State: only the record's `facebook` sub-object is written
  (`publishing` claim committed before the call, then `published` with the
  post id, `publish_unknown` or `failed`). Status, attempt id and Instagram
  fields are never touched; `checkFacebookTransition` rejects any write that
  would. No state goes back, so there is never a second attempt for a story.
- Switch: live only when `CLAUDE_LANE_ENABLED` **and**
  `CLAUDE_LANE_FB_ENABLED` are exactly `true` (both set by Justen). Otherwise
  scheduled runs are skipped and manual or push runs are read-only dry runs.
- Rollback: set `CLAUDE_LANE_FB_ENABLED` to `false` (Instagram keeps
  running); revoke with `DELETE /me/permissions` from the app or delete the
  `FB_CLAUDE_USER_TOKEN` secret; full removal reverts the PR.

## Breaking news (approved by Justen 2026-10-09)
- Research runs twice per hour (two scheduled drafts tasks, :20 and :50).
- A draft may carry `breaking: true` (exactly `true`; the validator rejects
  any other value). Only major events first reported in the last ~90 min
  qualify. The two-independent-sources rule applies unchanged.
- The pipeline adopts breaking drafts before any other draft (oldest first
  within each group). A story already `ready_to_publish` is not preempted.
- The flag is kept on the queue record and is the only thing that shows the
  "Última hora · Breaking" badge on the card; other cards carry no badge.
- Publisher, dedupe, Facebook mirror and state machine ignore the flag.
- Rollback: revert the PRs; drafts without the flag behave as before.

## Growth observer (read-only, added 2026-10-10)
- Code: `scripts/claude-lane/growth-report.mjs`, workflow
  `claude-lane-growth-report.yml` (Mondays 13:17 UTC, plus manual run).
- Uses only GET requests with `IG_CLAUDE_ACCESS_TOKEN`: followers, posts,
  reach, saves and shares for the last 30 days, with a top-5 list. Output
  goes to the job summary. Nothing is published, reserved, written or changed.
- Decisions it informs (volume, format, language) stay with the owner.
- Rollback: disable the workflow in the Actions tab, or revert the PR.

## Carousels (staging plan, added 2026-10-10)
- Code: `scripts/claude-lane/carousel-plan.mjs` (pure; validates 2 to 10
  https slides and a caption up to 2200 characters, and lists the Graph API
  steps). Tests: `tests/claude-lane-carousel-plan.test.mjs`.
- NOT wired into the publisher. Wiring needs a staging run first and owner
  approval (the owner approved building carousels in staging, 2026-10-10).
- Rule: no `media_publish` until every child is FINISHED. Failures before
  that release the claim as `not_invoked`; a failure at publish is
  `publish_unknown`, which the existing recovery path handles.
## Reels audio (staging, added 2026-10-10)
- Code: `scripts/claude-lane/reel-audio.mjs` builds the FFmpeg command for an
  ORIGINAL news-style bed (synth sting + low noise bed + fade-out, 5 to 60 s).
  Tests: `tests/claude-lane-reel-audio.test.mjs`. Not wired into any publisher.
- Limit: the Graph API cannot attach a trending or licensed track to a Reel.
  The sound must be in the MP4 that is uploaded.
- Not used: broadcast jingles or licensed music (rights risk).
- Rollback: nothing is live; delete the module or revert the PR.

## Reels (dry run, added 2026-10-10)
- Code: `scripts/claude-lane/reel-render.mjs` builds the FFmpeg arguments for
  a 1080x1920 MP4 from one published card and the news-style audio bed.
  Tests: `tests/claude-lane-reel-render.test.mjs`.
- Workflow `claude-lane-reels-dryrun.yml`: manual only. It renders one test
  Reel and checks it with ffprobe. It never uploads or publishes.
- NOT live. Publishing a Reel needs a staged end-to-end run and an owner
  decision to enable it.
- Rollback: nothing is live; delete the workflow or revert the PR.

## Format test (owner-authorized 2026-10-10)
- One carousel (2 published cards) and one Reel (test video in
  `claude-lane/media/format-test/`), each marked as a test and published ONCE.
- Workflow `claude-lane-format-test.yml`: manual only, requires typing
  `PUBLICAR_PRUEBA_FORMATOS`. Shares the `claude-lane` concurrency group.
- No queue, repo or state writes. Any failure stops that format; no retry.
- After the test: live carousel and Reel wiring needs a separate PR and owner
  approval. Rollback: delete the two test posts in Instagram; delete the workflow.

## Phase 5 — Reels live (approved by Justen, merged PR #240, 2026-11-10)
- `claude-lane-reels.yml` (reusable) renders a 1080x1920 MP4 from the
  carousel card and publishes it as a Reel immediately after each successful
  carousel publication. No separate enable variable; the job fires when
  `CLAUDE_LANE_ENABLED=true` and `ig_media_id != ''`.
- The pipeline passes `content_id`, `card_image_url`, `caption_en`, and
  `hashtags` to the Reels job. Reel failure marks the run red but never
  blocks or rolls back the already-committed carousel (GitHub rejects
  `continue-on-error` on a reusable-workflow job, so a Reel failure shows
  as a red run; the carousel is committed first and is unaffected).
- Rollback: set `CLAUDE_LANE_ENABLED=false` (stops everything); or revert
  PR #240 to remove the Reels job without touching the carousel pipeline.

## Phase 6 — TTS Reels (approved by Justen 2026-11-11)

Justen authorized bilingual voiceover narration for Reels. Each Reel now
carries the news in Spanish then English, spoken over the news-style audio
bed by high-quality neural text-to-speech voices.

**What it does**
- Primary TTS engine: `edge-tts` (Python package, Microsoft Edge TTS voices,
  no API key, free). Voices: `es-MX-DaliaNeural` (Spanish) and
  `en-US-AriaNeural` (English).
- Fallback TTS engine: `espeak` (Ubuntu package, offline, robotic but
  functional). Used when `edge-tts` is unavailable or fails.
- Both voice files are concatenated into a single MP3: Spanish → 0.5 s
  silence → English.
- The combined voice is mixed with the audio bed: bed at volume=0.25
  (background, ducked), voice at volume=1.0 (foreground), delayed 1 s after
  the sting to let the musical intro play first.
- The Reel duration is set to the voice duration + 3 s (buffer), capped at
  60 s. Without voiceover it defaults to 15 s.
- **Graceful degradation**: every TTS step is `continue-on-error: true`. If
  TTS install fails, voice generation fails, concat fails, or mix fails, the
  Reel publishes with the audio bed only (15 s, same as Phase 5). The
  carousel is never affected.

**New files**
- `scripts/claude-lane/reel-tts.mjs` — TTS generation (`generateBilingualTTS`).
- `scripts/claude-lane/reel-render.mjs` additions:
  - `buildVoiceConcatArgs({ esFile, enFile, outPath })` — FFmpeg concat args.
  - `buildVoiceoverMixArgs({ bedPath, voicePath, outPath, stingDelaySec })` — FFmpeg mix args.

**Workflow changes**
- `claude-lane-reels.yml`: four new optional inputs (`headline_es`,
  `summary_es`, `headline_en`, `summary_en`); new steps: Install TTS tools,
  Generate voiceover, Concat voice tracks, Measure voice duration & generate
  voiced bed, Mix voice + bed, Select final audio. `Render MP4` step uses
  `final_audio` (mixed or plain bed) and the voice duration.
- `claude-lane-pipeline.yml`: four new outputs (`headline_es`, `summary_es`,
  `headline_en`, `summary_en`) read from the queue record and forwarded to
  the Reels job `with:` inputs. The queue record fields (`headline_es`,
  `summary_es`, `headline` / `headline_en`, `summary_en`) have been in the
  draft schema since Phase 3; this change just surfaces them to the Reel job.

**No new secrets or variables required.** The TTS tooling is free and
offline (edge-tts is pip-installable from PyPI; espeak is an Ubuntu package).

**Rollback**: revert this PR. The pipeline falls back to bed-only Reels
(Phase 5 behavior). No queue records are affected; no published posts change.

## Phase 7 — Daily News Summary Reel (PR #243; hardened 2026-11-11, Justen chose this as the only format)

`claude-lane-daily-reel.yml` publishes one Reel per UTC day summarizing the top
4 stories of the last 24 h (`run-daily-reel.mjs` renders it). The every-4-hours
pipeline schedule was removed in #243; `claude-lane-pipeline.yml` is manual only.

Publishing goes through `scripts/claude-lane/daily-reel-publish.mjs`
(CLI `run-daily-reel-publish.mjs`), which applies the lane rules above:
- The Reel is a normal lane record, `claude-<yyyymmdd>-daily-reel`,
  `media_format: reel`, with the cover JPEG as `image_url`, the union of the
  stories' sources, and bilingual numbered captions. It passes the validator.
- Preflight (before rendering, and again before publishing): reconcile, then
  stop if any record is `publishing`/`publish_unknown`, if today's record
  already exists in any status, or if spacing applies. Quota floor as rule 5.
- Durable claim (`publishing`, committed with the MP4 and JPEG) before any
  Instagram call; one `media_publish`; ambiguous -> `publish_unknown` (lane
  blocked until reconciled or discarded by Justen); container failure ->
  `not_invoked` release, and the day is not retried.
- Cron slots 14:07, 16:37, 19:07 and 21:37 UTC: GitHub dropped the single
  14:00 slot on 2026-11-11. The first slot that runs publishes; the rest stop
  in preflight.
- Shares the `claude-lane` concurrency group with the pipeline and Facebook.
- The Facebook mirror skips Reel records (it posts photos only).
- The 2026-11-11 Reel (IG media 18125531380980871) was published at 21:15 UTC by the
  pre-hardening workflow (its 14:00 cron fired 7 h late) with a non-schema record.
  It is not edited by hand; `isLegacyDailyReel` accepts exactly that id and shape
  in the queue validator, and it closes 2026-11-11 for the new preflight.

### Reel layout fixes (2026-12-21, Claude)
Render-only fixes from the 2026-12-21 Reel review; publishing, claims and
captions are unchanged. Headlines and summaries now flow in one block (they
overlapped when the Spanish headline wrapped past 4 lines); the
`Colombia / Latin America` research bucket is shown as `Latinoamérica / Latin
America` unless the map focuses on Colombia; burned-in subtitles are split into
chunks of at most 34 characters at y=1660 (they ran off-frame at y=1750); the
Ken Burns zoom is 3% instead of 8% (it cropped the logo); the nav leaves room
for the 1/N badge and the footer source line is ellipsized. Rollback: revert
the PR; no records or published posts change.

### Owner decisions of 2026-12-21 (Justen; implemented by Claude)
- **Facebook mirrors the daily Reel** as a Page video (`POST /{page}/videos`
  with the Reel MP4 as `file_url`), once, with the same claim model as photos:
  `facebook.status = publishing` committed first, one call, never retried;
  the record gets `facebook.video_id`. The Facebook workflow also runs right
  after each daily Reel run so the 1-hour window is met. Images and
  carousels are mirrored as before (photo of `image_url`). Rollback: set `CLAUDE_LANE_FB_ENABLED` to `false`, or revert.
- **Spanish narration**: the daily Reel is narrated with `es-MX-DaliaNeural`
  (headline + summary in Spanish); the burned-in subtitles show the same
  spoken text, each chunk timed from its own words.
- **Caption hook**: `caption_es`/`caption_en` start with the lead story
  (`🔴 <titular> + N noticias más 👇`), then the numbered list; the Spanish
  caption ends with a follow/comment call to action.
- **Publication window**: the daily Reel preflight stops before 13:00 UTC, so
  a slot GitHub delays past midnight no longer publishes the next day's Reel
  at night.
- **Growth report**: manual runs take `window_days` (7-120) and the report
  adds a per-month table.

## Phase 8 — "El mapa del día" (approved by Justen 2026-12-21)

The second daily format, from the 2026-12-21 growth study (sends, saves and
originality drive reach; maps are an original, automatable format). One story
of the last 24 h, explained in a 6-slide carousel (1080x1350):
1 cover (hook + big locator map), 2 qué pasó, 3 el contexto (+ inset map),
4 por qué importa, 5 qué viene ahora, 6 share CTA + follow + sources.
No AI illustration: maps (Natural Earth) and type only.

- Content: the drafts task adds an optional `explainer` object to drafts that
  have a map: `hook_es` (<= 90), `context_es` (<= 300), `why_es` (<= 300),
  `next_es` (<= 240), `share_es` (<= 90). Facts only from the draft's sources;
  `explainerErrors` in `lane-record.mjs` validates it.
- Selection (`mapa-del-dia.mjs`): the best-scoring draft of the last 24 h with
  a valid explainer, a map and >= 2 sources, never one already explained
  (`record.mapa.story_id`). No eligible draft = no carousel that day.
- Publishing: `run-mapa-del-dia.mjs` renders the slides
  (`claude-lane/render/mapa-html.mjs`, `render-mapa.mjs`) and publishes the
  record `claude-<yyyymmdd>-mapa-del-dia` (media_format `carousel`) through
  the daily-Reel engine: same preflight (13:00 UTC window, one per day in any
  status, nothing while a record is unresolved, 15-min spacing), durable claim
  committed with the slides under `claude-lane/media/mapa/<id>/`, one
  media_publish, `publish_unknown` never retried. The Facebook mirror posts
  the cover as a photo, as for other carousels.
- Workflow `claude-lane-mapa-del-dia.yml`: slots 15:22, 17:52, 20:22, 22:52
  UTC; the first that runs publishes. Switches: `CLAUDE_LANE_ENABLED` must be
  `true`; setting `CLAUDE_LANE_MAPA_ENABLED` to `false` stops this format only.
- Rollback: set `CLAUDE_LANE_MAPA_ENABLED=false`, or revert the PR.
- **Narrated slides (Justen, 2026-12-22).** Each slide is published as a
  short MP4 (the slide image + its own Spanish narration, `es-MX-DaliaNeural`),
  so its audio plays when the viewer swipes to it. Instagram carousels may mix
  image and video children (`media_type=VIDEO`, `is_carousel_item=true`);
  library music is Reels-only in the API, so there is none. Texts:
  `mapaNarrations` (`scripts/claude-lane/mapa-audio.mjs`); each video lasts the
  voice + 0.8 s (4-59 s); the cover gets a 3% zoom. A slide whose voice or
  encode fails stays a JPEG. Files: `slide-N.mp4` (narrated) or `slide-N.jpg`,
  and always `slide-1.jpg` (record `image_url`, the Facebook photo). Video
  children get the Reel wait (60 x 5 s) before the parent. Rollback: revert
  this change; carousels go back to images only.

## Recovery: discarding a `publish_unknown` (owner only, added 2026-10-08)

A `publish_unknown` record blocks the whole lane until it is resolved. The
reconciler resolves it to `published` when the post is in the feed. When the
owner has checked Instagram and the post is not there, the owner runs
**Claude Lane discard (owner only)** (`claude-lane-discard.yml`):

1. Actions → *Claude Lane discard (owner only)* → Run workflow, with
   `content_id`, the same id again in `confirm_content_id`, and a `reason`.
   Leave `apply` off first: it is a dry run that reports what would happen.
2. Run it again with `apply` on. The job runs only for the repository owner.

`scripts/claude-lane/discard.mjs` re-reads the feed and refuses unless the
read succeeds, reaches back past the attempt's `reserved_at`, and shows no post
that matches the caption exactly or loosely; the record must be
`publish_unknown` and at least 15 minutes old. It then writes `discarded`
(terminal) with an `owner_discard` history entry naming who decided, the
attempt id and the feed evidence. It never publishes, retries or re-queues:
the story is not posted again by the lane (it also stays in the lane's
duplicate check). If the post later turns up, it is a published post with a
`discarded` record; nothing is posted twice.

The publisher also records the numeric Meta error code of a failed
`media_publish` in the reason (e.g. `publish_http_400_code_9007`), so the
cause of the next `publish_unknown` can be read from the record.

Settle pause (2026-10-09, watchdog): after the container reports `FINISHED`
the publisher waits `PUBLISH_SETTLE_MS` (20 s) before its single
`media_publish` call, because Meta answered 9007/2207027 ("media not ready")
right after `FINISHED`. Waiting adds no call; any non-success is still
`publish_unknown`. Rollback: revert the PR.

Rollback: revert the PR. If a `discarded` record already exists, the
reverted validator would reject it, so the owner first decides what that
record becomes; the switch `CLAUDE_LANE_ENABLED` still stops the lane at once.

## Rollback

- Immediate stop: set `CLAUDE_LANE_ENABLED` to `false` or delete it.
- Revoke access: remove the "MATRIX 24 Claude Publisher" app from the
  Instagram account (Apps and websites) or delete the
  `IG_CLAUDE_ACCESS_TOKEN` secret.
- Full removal: revert the PRs that added the lane. Posts already
  published stay up; lane records carry `lane: claude` to identify them.
