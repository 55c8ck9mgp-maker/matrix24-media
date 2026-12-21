import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dir = '.github/workflows';
const files = fs.readdirSync(dir).filter(name => /\.ya?ml$/.test(name));
const allowedWriters = new Set([
  'editorial-queue-promotion.yml',
  'media-claim-reconciliation.yml',
  'queue-discovery-index.yml',
  // Claude Lane (docs/CLAUDE_LANE.md, approved by Justen 2026-10-06): writes only
  // under claude-lane/ and only when vars.CLAUDE_LANE_ENABLED == 'true'.
  'claude-lane-pipeline.yml',
  // Facebook Page mirror (approved by Justen 2026-10-07): writes only the
  // `facebook` sub-object of claude-lane/ records, only when both switches are 'true'.
  'claude-lane-facebook.yml',
  // Owner-only recovery (approved by Justen 2026-10-08): manual, writes only a
  // publish_unknown -> discarded record under claude-lane/, never publishes.
  'claude-lane-discard.yml',
  // Reels (Phase 5, Claude Lane extension, PR #240, approved by Justen via Claude Lane
  // exception 2026-10-06): writes only claude-lane/media/reels/*.mp4, only when
  // vars.CLAUDE_LANE_ENABLED == 'true'.
  'claude-lane-reels.yml',
  // Phase 7 daily news-summary Reel (Claude Lane exception, approved by Justen
  // 2026-10-06): writes only claude-lane/media/reels/*.mp4 and
  // claude-lane/queue/*.json, only when vars.CLAUDE_LANE_ENABLED == 'true'.
  'claude-lane-daily-reel.yml',
  // "El mapa del día" carousel (approved by Justen 2026-12-21): writes only
  // claude-lane/media/mapa/** and claude-lane/queue/*.json, only when
  // vars.CLAUDE_LANE_ENABLED == 'true' and CLAUDE_LANE_MAPA_ENABLED != 'false'.
  'claude-lane-mapa-del-dia.yml',
]);
const forbiddenPublicationSecrets = /secrets\.(?:IG_PUBLISH_TOKEN|METRICOOL_API_KEY|METRICOOL_ACCOUNT_ID)/;

for (const file of files) {
  test(`workflow capability boundary: ${file}`, () => {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    const effectiveWrite = /^\s*contents:\s*write\s*$/m.test(source);
    if (effectiveWrite) assert.ok(allowedWriters.has(file), `UNAPPROVED_CONTENTS_WRITE:${file}`);
    assert.equal(forbiddenPublicationSecrets.test(source), false, `PUBLICATION_SECRET_IN_WORKFLOW:${file}`);
  });
}

test('legacy publication workflows remain read-only or unreachable', () => {
  const claude = fs.readFileSync(path.join(dir, 'claude-publisher.yml'), 'utf8');
  const reservation = fs.readFileSync(path.join(dir, 'publication-reservation.yml'), 'utf8');
  const recovery = fs.readFileSync(path.join(dir, 'metricool-recovery.yml'), 'utf8');
  assert.equal(/^\s*contents:\s*write\s*$/m.test(claude), false);
  assert.equal(/^\s*contents:\s*write\s*$/m.test(reservation), false);
  assert.equal(/^\s*contents:\s*write\s*$/m.test(recovery), false);
  assert.equal(/\bschedule\s*:/m.test(claude), false);
  assert.equal(/\bschedule\s*:/m.test(reservation), false);
  assert.equal(/\bschedule\s*:/m.test(recovery), false);
});

test('Claude Lane pipeline is gated by the owner switch and the lane-only store', () => {
  const wf = fs.readFileSync(path.join(dir, 'claude-lane-pipeline.yml'), 'utf8');
  assert.match(wf, /CLAUDE_LANE_ENABLED: \$\{\{ vars\.CLAUDE_LANE_ENABLED \}\}/);
  assert.match(wf, /node scripts\/claude-lane\/run-lane\.mjs/);
  assert.doesNotMatch(wf, /git push|git add|gh pr/);
  assert.doesNotMatch(wf, /secrets\.(IG_PUBLISH_TOKEN|IG_READ_TOKEN|METRICOOL)/);
  // A slow optional install must fail open (v1 card) well before the job
  // timeout, so it can never cut "Run lane" short (watchdog 2026-10-23).
  const deps = wf.match(/- name: Card v2 dependencies[\s\S]*?\n      - name:/);
  assert.ok(deps, 'Card v2 dependencies step present');
  assert.match(deps[0], /continue-on-error: true/);
  const stepTimeout = Number((deps[0].match(/timeout-minutes: (\d+)/) || [])[1]);
  const jobTimeout = Number((wf.match(/\n    timeout-minutes: (\d+)/) || [])[1]);
  assert.ok(stepTimeout > 0 && jobTimeout - stepTimeout >= 5, `deps ${stepTimeout} min, job ${jobTimeout} min`);
});

test('Claude Lane Facebook mirror is gated by both owner switches and the lane-only store', () => {
  const wf = fs.readFileSync(path.join(dir, 'claude-lane-facebook.yml'), 'utf8');
  assert.match(wf, /CLAUDE_LANE_ENABLED: \$\{\{ vars\.CLAUDE_LANE_ENABLED \}\}/);
  assert.match(wf, /CLAUDE_LANE_FB_ENABLED: \$\{\{ vars\.CLAUDE_LANE_FB_ENABLED \}\}/);
  assert.match(wf, /if: \(github\.event_name != 'schedule' && github\.event_name != 'workflow_run'\) \|\| startsWith\(vars\.CLAUDE_LANE_FB_ENABLED, 'true'\)/);
  // Chained after the Instagram pipeline (2026-10-16) and the daily Reel
  // (2026-12-21): only those workflows, only on main.
  assert.match(wf, /workflow_run:\s*\n\s+workflows: \['Claude Lane Pipeline', 'Claude Lane — Daily News Reel'\]\s*\n\s+types: \[completed\]\s*\n\s+branches: \[main\]/);
  assert.match(wf, /group: claude-lane\s*\n\s+cancel-in-progress: false/);
  assert.match(wf, /node scripts\/claude-lane\/run-facebook\.mjs/);
  assert.doesNotMatch(wf, /git push|git add|gh pr/);
  assert.doesNotMatch(wf, /secrets\.(IG_PUBLISH_TOKEN|IG_READ_TOKEN|METRICOOL|IG_CLAUDE_ACCESS_TOKEN)/);
});

test('Claude Lane discard is manual, owner-only and never publishes', () => {
  const wf = fs.readFileSync(path.join(dir, 'claude-lane-discard.yml'), 'utf8');
  assert.match(wf, /^on:\s*\n\s+workflow_dispatch:/m);
  assert.doesNotMatch(wf, /\bschedule\s*:|\bpush\s*:|pull_request/);
  assert.match(wf, /if: github\.actor == github\.repository_owner/);
  assert.match(wf, /DISCARD_APPLY: \$\{\{ inputs\.apply \}\}/);
  assert.match(wf, /node scripts\/claude-lane\/run-discard\.mjs/);
  assert.doesNotMatch(wf, /git push|git add|gh pr|run-lane|publisher/);
  const src = fs.readFileSync('scripts/claude-lane/discard.mjs', 'utf8') + fs.readFileSync('scripts/claude-lane/run-discard.mjs', 'utf8');
  assert.doesNotMatch(src, /publishContainer|createContainer|media_publish/);
});

// GitHub rejects keys other than name/uses/with/secrets/needs/if/permissions/
// strategy/concurrency on a job that calls a reusable workflow. An invalid key
// (e.g. continue-on-error, PR #240) invalidates the whole file and silently
// stops its schedule (watchdog 2026-11-10).
test('jobs that call a reusable workflow use only keys GitHub allows', () => {
  const allowed = new Set(['name', 'uses', 'with', 'secrets', 'needs', 'if', 'permissions', 'strategy', 'concurrency']);
  for (const file of files) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    const jobsAt = source.search(/^jobs:\s*$/m);
    if (jobsAt < 0) continue;
    const blocks = source.slice(jobsAt).split(/\n(?=  [A-Za-z0-9_-]+:\s*$)/m).slice(1);
    for (const block of blocks) {
      if (!/^    uses:\s/m.test(block)) continue;
      const keys = [...block.matchAll(/^    ([A-Za-z0-9_-]+):/gm)].map(m => m[1]);
      const bad = keys.filter(k => !allowed.has(k));
      assert.deepEqual(bad, [], `${file}: reusable-workflow job has unsupported keys ${bad.join(', ')}`);
    }
  }
});

test('El mapa del día is gated by the lane switch and its own off switch, and never touches queue/', () => {
  const wf = fs.readFileSync(path.join(dir, 'claude-lane-mapa-del-dia.yml'), 'utf8');
  assert.match(wf, /vars\.CLAUDE_LANE_ENABLED \}\}" != "true" \] \|\| \[ "\$\{\{ vars\.CLAUDE_LANE_MAPA_ENABLED \}\}" = "false" \]/);
  assert.match(wf, /group: claude-lane\s*\n\s+cancel-in-progress: false/);
  assert.match(wf, /node scripts\/claude-lane\/run-mapa-del-dia\.mjs --check/);
  assert.doesNotMatch(wf, /git push|git add|gh pr|(?<!claude-lane\/)queue\//);
  const src = fs.readFileSync('scripts/claude-lane/run-mapa-del-dia.mjs', 'utf8');
  assert.match(src, /runDailyReelPublish/);
  assert.doesNotMatch(src, /publishContainer|media_publish/);
});
