import test from 'node:test';
import assert from 'node:assert/strict';
import { BigQueryClient, EventCursor, getEventAggregates, loadEventBatch } from '../src/analytics/bigquery';

interface StoredEvent {
  tenant_id: string;
  source_id: string;
  event_id: string;
  kind: string;
  session_hash: string;
  product_id: number | null;
  event_at: string;
  ingested_at: string;
  payload_hash: string;
}

interface StoredInvalid {
  tenant_id: string;
  source_id: string;
  invalid_id: string;
  batch_id: string;
  record_index: number;
  reason: string;
  projection_sha256: string;
  record_json: string;
}

class MemoryBigQuery implements BigQueryClient {
  readonly events = new Map<string, StoredEvent>();
  readonly invalidEvents = new Map<string, StoredInvalid>();
  readonly checkpoints = new Map<string, EventCursor>();
  readonly queries: Array<{ query: string; params?: Record<string, unknown> }> = [];

  async query(options: {
    query: string;
    params?: Record<string, unknown>;
  }): Promise<[unknown[], ...unknown[]]> {
    this.queries.push(options);
    const params = options.params ?? {};
    if (options.query.includes('MERGE')) {
      const tenantId = String(params.tenant_id), sourceId = String(params.source_id);
      const events = JSON.parse(String(params.events_json)) as Array<Record<string, unknown>>;
      for (const event of events) {
        const key = `${sourceId}:${String(event.event_id)}`;
        if (!this.events.has(key)) {
          this.events.set(key, {
            tenant_id: tenantId,
            source_id: sourceId,
            event_id: String(event.event_id),
            kind: String(event.kind),
            session_hash: String(event.session_hash),
            product_id: event.product_id as number | null,
            event_at: String(event.occurred_at),
            ingested_at: String(event.received_at),
            payload_hash: String(event.payload_hash),
          });
        }
      }
      const invalid = JSON.parse(String(params.invalid_json)) as Array<Record<string, unknown>>;
      for (const event of invalid) {
        const key = `${sourceId}:${String(event.invalid_id)}`;
        if (!this.invalidEvents.has(key)) {
          this.invalidEvents.set(key, {
            tenant_id: tenantId,
            source_id: sourceId,
            invalid_id: String(event.invalid_id),
            batch_id: String(event.batch_id),
            record_index: Number(event.record_index),
            reason: String(event.reason),
            projection_sha256: String(event.projection_sha256),
            record_json: String(event.record_json),
          });
        }
      }
      const checkpointKey = `${tenantId}:${sourceId}`;
      const cursor = { receivedAt: String(params.checkpoint_at), eventId: String(params.checkpoint_event_id) };
      const previous = this.checkpoints.get(checkpointKey);
      if (!previous || previous.receivedAt < cursor.receivedAt
        || (previous.receivedAt === cursor.receivedAt && previous.eventId < cursor.eventId)) {
        this.checkpoints.set(checkpointKey, cursor);
      }
      return [[]];
    }

    if (options.query.includes('SELECT last_received_at')) {
      const key = `${String(params.tenant_id)}:${String(params.source_id)}`;
      const cursor = this.checkpoints.get(key);
      return [cursor ? [{ last_received_at: cursor.receivedAt, last_event_id: cursor.eventId }] : []];
    }

    if (options.query.includes('COUNT(DISTINCT session_hash)')) {
      const start = String(params.start_at), end = String(params.end_at);
      const matching = [...this.events.values()].filter(event =>
        (!options.query.includes('tenant_id = @tenant_id') || event.tenant_id === params.tenant_id)
        && (!options.query.includes('source_id = @source_id') || event.source_id === params.source_id)
        && (!options.query.includes('event_at >= TIMESTAMP(@start_at)') || event.event_at >= start)
        && (!options.query.includes('event_at < TIMESTAMP(@end_at)') || event.event_at < end));
      const grouped = new Map<string, { event_count: number; sessions: Set<string> }>();
      for (const event of matching) {
        const group = grouped.get(event.kind) ?? { event_count: 0, sessions: new Set<string>() };
        group.event_count++;
        group.sessions.add(event.session_hash);
        grouped.set(event.kind, group);
      }
      const rows = [...grouped].map(([kind, group]) => ({
        kind, event_count: group.event_count, sessions: group.sessions.size,
      }));
      return [rows];
    }
    return [[]];
  }
}

const config = { projectId: 'test-project', datasetId: 'analytics' };
const event = (eventId: string, sessionHash: string, receivedAt: string) => ({
  eventId,
  kind: 'view',
  sessionHash,
  productId: 7,
  occurredAt: '2026-11-15T10:00:00.000Z',
  receivedAt,
  payloadHash: 'a'.repeat(64),
});

test('V1: carregar novamente o mesmo lote não duplica indicadores', async () => {
  const bigquery = new MemoryBigQuery();
  const records = [
    event('1b1e6d50-79d9-4fc6-9aa4-a1aef32fbb0a', '1'.repeat(64), '2026-11-15T10:01:00.000Z'),
    event('2b1e6d50-79d9-4fc6-9aa4-a1aef32fbb0a', '2'.repeat(64), '2026-11-15T10:02:00.000Z'),
  ];
  const cursor = { receivedAt: '2026-11-15T10:02:00.000Z', eventId: records[1].eventId };
  const scope = { tenantId: 'tenant-a', sourceId: 'integration-a' };

  const first = await loadEventBatch(bigquery, config, scope, records, cursor);
  const second = await loadEventBatch(bigquery, config, scope, records, cursor);
  const aggregates = await getEventAggregates(bigquery, config, scope, {
    startAt: '2026-11-15T00:00:00.000Z',
    endAt: '2026-11-16T00:00:00.000Z',
  });

  assert.equal(first.loaded, 2);
  assert.equal(second.loaded, 2);
  assert.equal(bigquery.events.size, 2);
  assert.equal(aggregates[0].event_count, 2);
  assert.equal(aggregates[0].sessions, 2);
  assert.equal(bigquery.checkpoints.get('tenant-a:integration-a')?.eventId, cursor.eventId);
});

test('V2: registo inválido é rastreado e agregações ficam limitadas ao tenant e à origem', async () => {
  const bigquery = new MemoryBigQuery();
  const scopeA = { tenantId: 'tenant-a', sourceId: 'integration-a' };
  const invalid = { ...event('invalid-id', '3'.repeat(64), '2026-11-15T10:01:00.000Z'), email: 'private@example.test' };
  const validA = event('3b1e6d50-79d9-4fc6-9aa4-a1aef32fbb0a', '3'.repeat(64), '2026-11-15T10:02:00.000Z');
  const validB = event('4b1e6d50-79d9-4fc6-9aa4-a1aef32fbb0a', '4'.repeat(64), '2026-11-15T10:03:00.000Z');

  const result = await loadEventBatch(bigquery, config, scopeA, [invalid, validA], {
    receivedAt: validA.receivedAt, eventId: validA.eventId,
  });
  await loadEventBatch(bigquery, config, { tenantId: 'tenant-b', sourceId: 'integration-b' }, [validB], {
    receivedAt: validB.receivedAt, eventId: validB.eventId,
  });
  await loadEventBatch(bigquery, config, scopeA, [invalid, validA], {
    receivedAt: validA.receivedAt, eventId: validA.eventId,
  });

  const aggregates = await getEventAggregates(bigquery, config, scopeA, {
    startAt: '2026-11-15T00:00:00.000Z',
    endAt: '2026-11-16T00:00:00.000Z',
  });
  const [rejected] = [...bigquery.invalidEvents.values()];

  assert.equal(result.invalid, 1);
  assert.equal(bigquery.invalidEvents.size, 1);
  assert.equal(rejected.reason, 'invalid_event_id');
  assert.equal(rejected.tenant_id, scopeA.tenantId);
  assert.equal(rejected.source_id, scopeA.sourceId);
  assert.equal(rejected.record_json.includes('private@example.test'), false);
  assert.deepEqual(aggregates, [{ kind: 'view', event_count: 1, sessions: 1 }]);
  const analyticsQuery = bigquery.queries.find(query => query.query.includes('COUNT(DISTINCT session_hash)'));
  assert.ok(analyticsQuery?.query.includes('tenant_id = @tenant_id'));
  assert.ok(analyticsQuery?.query.includes('source_id = @source_id'));
  assert.ok(analyticsQuery?.query.includes('event_at >= TIMESTAMP(@start_at)'));
  assert.ok(analyticsQuery?.query.includes('event_at < TIMESTAMP(@end_at)'));
  assert.equal(analyticsQuery?.params?.tenant_id, scopeA.tenantId);
  assert.equal(analyticsQuery?.params?.source_id, scopeA.sourceId);
});
