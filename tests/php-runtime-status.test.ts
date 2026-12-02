import test from 'node:test';
import assert from 'node:assert/strict';
import { phpRuntimeStatus } from '../src/security/php-runtime-status';

test('referência de PHP usa a série e recusa conclusões com relatórios antigos ou incompletos', () => {
  const at = new Date('2026-11-20T12:00:00Z');
  const status = (version: string | null) => phpRuntimeStatus(version, at, at.getTime()).status;
  assert.equal(status('8.1.34'), 'below_plugin_minimum');
  assert.equal(status('8.3.36'), 'review_patch');
  assert.equal(status('8.3.37'), 'meets_baseline');
  assert.equal(status('8.4.27'), 'review_patch');
  assert.equal(status('8.5.13'), 'meets_baseline');
  assert.equal(status('8.6.0'), 'meets_baseline');
  assert.equal(status('8.7.0'), 'unknown_series');
  assert.equal(status('8.3'), 'unknown');
  assert.equal(status(null), 'unknown');
  assert.equal(phpRuntimeStatus('8.3.35', at, at.getTime() + 4 * 86400000).status, 'stale');
});
