import assert from 'node:assert/strict';
import test from 'node:test';
import { formatBytes, provenanceFacts, type NativeProvenance } from './types.ts';

// Shaped after a manifest Genblaze actually wrote to storage.
const manifest: NativeProvenance = {
  schema_version: '1.5',
  run: {
    run_id: '666fee7c-927f-4db2-91bf-7f6a1cbd81f9',
    parent_run_id: null,
    status: 'completed',
    completed_at: '2026-08-02T00:32:09.710774Z',
    steps: [
      { step_id: 'step-a', provider: 'elevenlabs', model: 'eleven_multilingual_v2', retries: 0, cost_usd: 0.004, status: 'succeeded', assets: [{ sha256: 'a'.repeat(64), size_bytes: 2048 }] },
      { step_id: 'step-b', provider: 'replicate', model: 'flux-schnell', retries: 2, cost_usd: null, status: 'succeeded', completed_at: '2026-08-02T00:33:00Z', assets: [{ sha256: 'b'.repeat(64), size_bytes: 1048576 }] },
    ],
  },
  canonical_hash: 'c'.repeat(64),
};

test('reads the step the asset points at, not merely the last one', () => {
  const facts = provenanceFacts(manifest, 'step-a');
  assert.equal(facts?.provider, 'elevenlabs');
  assert.equal(facts?.model, 'eleven_multilingual_v2');
  assert.equal(facts?.outputSha256, 'a'.repeat(64));
  assert.equal(facts?.costUsd, 0.004);
});

test('reports attempts as retries plus the original call', () => {
  assert.equal(provenanceFacts(manifest, 'step-a')?.attempts, 1);
  assert.equal(provenanceFacts(manifest, 'step-b')?.attempts, 3);
});

test('falls back to the final step when the step id is unknown', () => {
  assert.equal(provenanceFacts(manifest, 'step-missing')?.provider, 'replicate');
  assert.equal(provenanceFacts(manifest)?.provider, 'replicate');
});

test('carries the run and canonical hash through for every step', () => {
  const facts = provenanceFacts(manifest, 'step-b');
  assert.equal(facts?.runId, '666fee7c-927f-4db2-91bf-7f6a1cbd81f9');
  assert.equal(facts?.canonicalHash, 'c'.repeat(64));
  assert.equal(facts?.parentRunId, undefined);
});

test('leaves retention undefined when the manifest does not record one', () => {
  assert.equal(provenanceFacts(manifest, 'step-a')?.retention, undefined);
  assert.equal(provenanceFacts({ ...manifest, retention: { days: 30 } })?.retention, '30 days');
});

test('flags fixture provenance so the drawer never implies a provider call', () => {
  assert.equal(provenanceFacts(manifest, 'step-a')?.isFixture, false);
  const fixture: NativeProvenance = { run: { steps: [{ step_id: 's', provider: 'demoform-development-fixture' }] } };
  assert.equal(provenanceFacts(fixture, 's')?.isFixture, true);
});

test('returns null when there is no manifest to read', () => {
  assert.equal(provenanceFacts(null), null);
  assert.equal(provenanceFacts(undefined), null);
});

test('formats byte sizes across unit boundaries', () => {
  assert.equal(formatBytes(undefined), undefined);
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(1048576), '1.0 MB');
});
