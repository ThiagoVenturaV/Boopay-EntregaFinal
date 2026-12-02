import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

export interface BigQueryClient {
  query(options: {
    query: string;
    params?: Record<string, unknown>;
  }): Promise<[unknown[], ...unknown[]]>;
}

export interface BigQueryConfig {
  datasetId: string;
  projectId?: string;
}

export interface EventCursor {
  receivedAt: string;
  eventId: string;
}

export interface EventAggregate {
  kind: string;
  event_count: number;
  sessions: number;
}

interface EventRecord {
  event_id: string;
  kind: string;
  session_hash: string;
  product_id: number | null;
  occurred_at: string;
  received_at: string;
  payload_hash: string;
}

interface InvalidRecord {
  invalid_id: string;
  batch_id: string;
  record_index: number;
  reason: string;
  projection_sha256: string;
  record_json: string;
}

const eventKinds = new Set(['view', 'add_to_cart', 'exit_intent']);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha256Pattern = /^[0-9a-f]{64}$/;

function tablePath(config: BigQueryConfig, table: string): string {
  const projectIdentifier = /^[A-Za-z0-9_-]+$/;
  const datasetIdentifier = /^[A-Za-z0-9_]+$/;
  if (!datasetIdentifier.test(config.datasetId) || (config.projectId && !projectIdentifier.test(config.projectId))) {
    throw new Error('Invalid BigQuery project or dataset identifier');
  }
  const prefix = config.projectId ? `${config.projectId}.` : '';
  return `\`${prefix}${config.datasetId}.${table}\``;
}

export async function ensureBigQuerySchema(client: BigQueryClient, config: BigQueryConfig): Promise<void> {
  const events = tablePath(config, 'events');
  const invalid = tablePath(config, 'invalid_events');
  const checkpoints = tablePath(config, 'sync_checkpoints');
  const statements = [
    `CREATE TABLE IF NOT EXISTS ${events} (
      tenant_id STRING NOT NULL,
      source_id STRING NOT NULL,
      event_id STRING NOT NULL,
      kind STRING NOT NULL,
      session_hash STRING NOT NULL,
      product_id INT64,
      event_at TIMESTAMP NOT NULL,
      ingested_at TIMESTAMP NOT NULL,
      payload_hash STRING NOT NULL
    )
    PARTITION BY DATE(event_at)
    CLUSTER BY tenant_id, source_id`,
    `CREATE TABLE IF NOT EXISTS ${invalid} (
      tenant_id STRING NOT NULL,
      source_id STRING NOT NULL,
      invalid_id STRING NOT NULL,
      batch_id STRING NOT NULL,
      record_index INT64 NOT NULL,
      reason STRING NOT NULL,
      projection_sha256 STRING NOT NULL,
      record_json STRING NOT NULL,
      ingested_at TIMESTAMP NOT NULL
    )
    PARTITION BY DATE(ingested_at)
    CLUSTER BY tenant_id, source_id`,
    `CREATE TABLE IF NOT EXISTS ${checkpoints} (
      tenant_id STRING NOT NULL,
      source_id STRING NOT NULL,
      last_received_at TIMESTAMP NOT NULL,
      last_event_id STRING NOT NULL,
      updated_at TIMESTAMP NOT NULL
    )
    CLUSTER BY tenant_id, source_id`,
  ];

  for (const query of statements) await client.query({ query });
}

function dateValue(value: unknown): string | undefined {
  if (!(typeof value === 'string' || value instanceof Date)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function validateEvent(value: unknown): { event?: EventRecord; reason?: string } {
  const record = objectRecord(value);
  if (!record) return { reason: 'record_must_be_object' };
  if (typeof record.eventId !== 'string' || !uuidPattern.test(record.eventId)) return { reason: 'invalid_event_id' };
  if (typeof record.kind !== 'string' || !eventKinds.has(record.kind)) return { reason: 'invalid_kind' };
  if (typeof record.sessionHash !== 'string' || !sha256Pattern.test(record.sessionHash)) return { reason: 'invalid_session_hash' };
  if (record.productId !== null && record.productId !== undefined
    && (!Number.isSafeInteger(record.productId) || (record.productId as number) < 1)) {
    return { reason: 'invalid_product_id' };
  }
  const occurredAt = dateValue(record.occurredAt);
  if (!occurredAt) return { reason: 'invalid_occurred_at' };
  const receivedAt = dateValue(record.receivedAt);
  if (!receivedAt) return { reason: 'invalid_received_at' };
  if (typeof record.payloadHash !== 'string' || !sha256Pattern.test(record.payloadHash)) {
    return { reason: 'invalid_payload_hash' };
  }
  return {
    event: {
      event_id: record.eventId,
      kind: record.kind,
      session_hash: record.sessionHash,
      product_id: record.productId === undefined ? null : record.productId as number | null,
      occurred_at: occurredAt,
      received_at: receivedAt,
      payload_hash: record.payloadHash,
    },
  };
}

function safeRecordJson(value: unknown): string {
  const record = objectRecord(value);
  const allowedFields = ['eventId', 'kind', 'sessionHash', 'productId', 'occurredAt', 'receivedAt', 'payloadHash'];
  const safe: Record<string, unknown> = {};
  for (const field of allowedFields) {
    const item = record?.[field];
    if (typeof item === 'string') safe[field] = item.slice(0, 2048);
    else if (typeof item === 'number' || typeof item === 'boolean' || item === null) safe[field] = item;
  }
  return JSON.stringify(safe);
}

function validateCursor(cursor: EventCursor): EventCursor {
  const receivedAt = dateValue(cursor.receivedAt);
  if (!receivedAt || typeof cursor.eventId !== 'string' || !uuidPattern.test(cursor.eventId)) {
    throw new Error('Invalid BigQuery checkpoint cursor');
  }
  return { receivedAt, eventId: cursor.eventId };
}

export async function loadEventBatch(
  client: BigQueryClient,
  config: BigQueryConfig,
  scope: { tenantId: string; sourceId: string },
  records: unknown[],
  checkpoint: EventCursor,
): Promise<{ batchId: string; loaded: number; invalid: number; checkpoint: EventCursor }> {
  if (!scope.tenantId || !scope.sourceId) throw new Error('Tenant and source are required');
  const cursor = validateCursor(checkpoint);
  const batchId = createHash('sha256')
    .update(`${scope.tenantId}\0${scope.sourceId}\0${cursor.receivedAt}\0${cursor.eventId}`)
    .digest('hex');
  const valid: EventRecord[] = [];
  const invalid: InvalidRecord[] = [];

  records.forEach((value, recordIndex) => {
    const result = validateEvent(value);
    if (result.event) {
      valid.push(result.event);
      return;
    }
    const recordJson = safeRecordJson(value);
    const projectionSha256 = createHash('sha256').update(recordJson).digest('hex');
    const invalidId = createHash('sha256')
      .update(`${scope.tenantId}\0${scope.sourceId}\0${batchId}\0${recordIndex}\0${projectionSha256}`)
      .digest('hex');
    invalid.push({
      invalid_id: invalidId,
      batch_id: batchId,
      record_index: recordIndex,
      reason: result.reason ?? 'invalid_record',
      projection_sha256: projectionSha256,
      record_json: recordJson,
    });
  });

  if (!records.length) return { batchId, loaded: 0, invalid: 0, checkpoint: cursor };

  const eventsTable = tablePath(config, 'events');
  const invalidTable = tablePath(config, 'invalid_events');
  const checkpointsTable = tablePath(config, 'sync_checkpoints');
  const query = `
    BEGIN TRANSACTION;
    MERGE ${eventsTable} AS target
    USING (
      SELECT @tenant_id AS tenant_id, @source_id AS source_id,
        JSON_VALUE(event_json, '$.event_id') AS event_id,
        JSON_VALUE(event_json, '$.kind') AS kind,
        JSON_VALUE(event_json, '$.session_hash') AS session_hash,
        SAFE_CAST(JSON_VALUE(event_json, '$.product_id') AS INT64) AS product_id,
        TIMESTAMP(JSON_VALUE(event_json, '$.occurred_at')) AS event_at,
        TIMESTAMP(JSON_VALUE(event_json, '$.received_at')) AS ingested_at,
        JSON_VALUE(event_json, '$.payload_hash') AS payload_hash
      FROM UNNEST(JSON_QUERY_ARRAY(PARSE_JSON(@events_json))) AS event_json
    ) AS source
    ON target.source_id = source.source_id AND target.event_id = source.event_id
    WHEN NOT MATCHED THEN INSERT (
      tenant_id, source_id, event_id, kind, session_hash, product_id, event_at, ingested_at, payload_hash
    ) VALUES (
      source.tenant_id, source.source_id, source.event_id, source.kind, source.session_hash,
      source.product_id, source.event_at, source.ingested_at, source.payload_hash
    );

    MERGE ${invalidTable} AS target
    USING (
      SELECT @tenant_id AS tenant_id, @source_id AS source_id,
        JSON_VALUE(invalid_json, '$.invalid_id') AS invalid_id,
        JSON_VALUE(invalid_json, '$.batch_id') AS batch_id,
        SAFE_CAST(JSON_VALUE(invalid_json, '$.record_index') AS INT64) AS record_index,
        JSON_VALUE(invalid_json, '$.reason') AS reason,
        JSON_VALUE(invalid_json, '$.projection_sha256') AS projection_sha256,
        JSON_VALUE(invalid_json, '$.record_json') AS record_json,
        CURRENT_TIMESTAMP() AS ingested_at
      FROM UNNEST(JSON_QUERY_ARRAY(PARSE_JSON(@invalid_json))) AS invalid_json
    ) AS source
    ON target.source_id = source.source_id AND target.invalid_id = source.invalid_id
    WHEN NOT MATCHED THEN INSERT (
      tenant_id, source_id, invalid_id, batch_id, record_index, reason, projection_sha256, record_json, ingested_at
    ) VALUES (
      source.tenant_id, source.source_id, source.invalid_id, source.batch_id, source.record_index,
      source.reason, source.projection_sha256, source.record_json, source.ingested_at
    );

    MERGE ${checkpointsTable} AS target
    USING (
      SELECT @tenant_id AS tenant_id, @source_id AS source_id,
        TIMESTAMP(@checkpoint_at) AS last_received_at, @checkpoint_event_id AS last_event_id
    ) AS source
    ON target.tenant_id = source.tenant_id AND target.source_id = source.source_id
    WHEN MATCHED AND (
      target.last_received_at < source.last_received_at
      OR (target.last_received_at = source.last_received_at AND target.last_event_id < source.last_event_id)
    ) THEN UPDATE SET
      last_received_at = source.last_received_at,
      last_event_id = source.last_event_id,
      updated_at = CURRENT_TIMESTAMP()
    WHEN NOT MATCHED THEN INSERT (
      tenant_id, source_id, last_received_at, last_event_id, updated_at
    ) VALUES (
      source.tenant_id, source.source_id, source.last_received_at, source.last_event_id, CURRENT_TIMESTAMP()
    );
    COMMIT TRANSACTION;
  `;

  await client.query({
    query,
    params: {
      tenant_id: scope.tenantId,
      source_id: scope.sourceId,
      events_json: JSON.stringify(valid),
      invalid_json: JSON.stringify(invalid),
      checkpoint_at: cursor.receivedAt,
      checkpoint_event_id: cursor.eventId,
    },
  });
  return { batchId, loaded: valid.length, invalid: invalid.length, checkpoint: cursor };
}

export async function getEventAggregates(
  client: BigQueryClient,
  config: BigQueryConfig,
  scope: { tenantId: string; sourceId: string },
  period: { startAt: string; endAt: string },
): Promise<EventAggregate[]> {
  if (!scope.tenantId || !scope.sourceId) throw new Error('Tenant and source are required');
  const startAt = dateValue(period.startAt);
  const endAt = dateValue(period.endAt);
  if (!startAt || !endAt || startAt >= endAt) throw new Error('Invalid analytics period');

  const [rows] = await client.query({
    query: `
      SELECT kind, COUNT(*) AS event_count, COUNT(DISTINCT session_hash) AS sessions
      FROM ${tablePath(config, 'events')}
      WHERE tenant_id = @tenant_id
        AND source_id = @source_id
        AND event_at >= TIMESTAMP(@start_at)
        AND event_at < TIMESTAMP(@end_at)
      GROUP BY kind
      ORDER BY kind
    `,
    params: {
      tenant_id: scope.tenantId,
      source_id: scope.sourceId,
      start_at: startAt,
      end_at: endAt,
    },
  });
  return rows.map(value => {
    const row = objectRecord(value);
    const eventCount = Number(row?.event_count);
    const sessions = Number(row?.sessions);
    if (typeof row?.kind !== 'string' || !Number.isSafeInteger(eventCount)
      || !Number.isSafeInteger(sessions)) {
      throw new Error('BigQuery returned an invalid analytics row');
    }
    return { kind: row.kind, event_count: eventCount, sessions };
  });
}

export async function syncIntegrationEvents(
  db: PrismaClient,
  client: BigQueryClient,
  config: BigQueryConfig,
  integrationId: string,
  batchSize = 500,
): Promise<{ batchId?: string; loaded: number; invalid: number; checkpoint?: EventCursor }> {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) {
    throw new Error('Invalid analytics batch size');
  }
  const integration = await db.integration.findUnique({
    where: { id: integrationId },
    select: { id: true, tenantId: true },
  });
  if (!integration) throw new Error('Integration not found');

  const [checkpoints] = await client.query({
    query: `
      SELECT last_received_at, last_event_id
      FROM ${tablePath(config, 'sync_checkpoints')}
      WHERE tenant_id = @tenant_id AND source_id = @source_id
      LIMIT 1
    `,
    params: { tenant_id: integration.tenantId, source_id: integration.id },
  });
  const previous = objectRecord(checkpoints[0]);
  let cursor: EventCursor | undefined;
  if (previous) {
    const receivedAt = dateValue(previous.last_received_at);
    const eventId = previous.last_event_id;
    if (!receivedAt || typeof eventId !== 'string') {
      throw new Error('BigQuery returned an invalid sync checkpoint');
    }
    cursor = { receivedAt, eventId };
  }
  const where = cursor
    ? {
      integrationId,
      OR: [
        { receivedAt: { gt: new Date(cursor.receivedAt) } },
        { receivedAt: new Date(cursor.receivedAt), eventId: { gt: cursor.eventId } },
      ],
    }
    : { integrationId };
  const events = await db.storeEvent.findMany({
    where,
    orderBy: [{ receivedAt: 'asc' }, { eventId: 'asc' }],
    take: batchSize,
    select: {
      eventId: true,
      kind: true,
      sessionHash: true,
      productId: true,
      occurredAt: true,
      receivedAt: true,
      payloadHash: true,
    },
  });
  if (!events.length) return { loaded: 0, invalid: 0 };
  const last = events[events.length - 1];
  const nextCursor = { receivedAt: last.receivedAt.toISOString(), eventId: last.eventId };
  const result = await loadEventBatch(client, config, {
    tenantId: integration.tenantId,
    sourceId: integration.id,
  }, events, nextCursor);
  return { ...result };
}
