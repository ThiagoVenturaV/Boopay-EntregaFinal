import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import EmbeddedPostgres from 'embedded-postgres';

type SharedCluster = {
  url: string;
  stop(): Promise<void>;
};

let shared: Promise<SharedCluster> | null = null;

async function availablePort(): Promise<number> {
  const server = createServer();
  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(0, '127.0.0.1', resolveListen);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('test_database_port_unavailable');
    return address.port;
  } finally {
    if (server.listening) {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close(error => error ? rejectClose(error) : resolveClose());
      });
    }
  }
}

async function startSharedCluster(): Promise<SharedCluster> {
  const port = await availablePort();
  const databaseDir = mkdtempSync(join(tmpdir(), 'boopay-epg-'));
  const cluster = new EmbeddedPostgres({
    databaseDir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false
  });
  await cluster.initialise();
  await cluster.start();
  // The library stops the cluster on beforeExit. The server child and its
  // pipes hold the event loop, so a node:test file never reaches that hook.
  const child = (cluster as unknown as { process?: ChildProcess }).process;
  child?.unref();
  for (const stream of child?.stdio ?? []) {
    if (stream && typeof stream === 'object' && 'unref' in stream) stream.unref();
  }
  await cluster.createDatabase('boopay');
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/boopay`;
  return {
    url,
    async stop() {
      try {
        await cluster.stop();
      } catch (error) {
        if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      } finally {
        rmSync(databaseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    }
  };
}

export async function ensureTestCluster(): Promise<SharedCluster> {
  if (!shared) shared = startSharedCluster();
  return shared;
}

export async function stopTestCluster() {
  if (shared) await (await shared).stop();
}

export function migrateDeploy(url: string): void {
  execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
    // DIRECT_URL is required by schema (Neon migrations). For embedded/CI Postgres, reuse DATABASE_URL.
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
    stdio: 'pipe'
  });
}

/** Cria um schema Postgres isolado, aplica migrations e devolve PrismaClient. */
export async function createMigratedTestDb(): Promise<{
  db: PrismaClient;
  url: string;
  dispose(): Promise<void>;
}> {
  const cluster = await ensureTestCluster();
  const schema = `t_${randomBytes(6).toString('hex')}`;
  const url = new URL(cluster.url);
  url.searchParams.set('schema', schema);
  const schemaUrl = url.toString();
  const admin = new PrismaClient({ datasources: { db: { url: cluster.url } } });
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  } finally {
    await admin.$disconnect();
  }
  migrateDeploy(schemaUrl);
  const db = new PrismaClient({ datasources: { db: { url: schemaUrl } } });
  return {
    db,
    url: schemaUrl,
    async dispose() {
      try {
        await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } catch {
        // schema already gone
      }
      await db.$disconnect();
    }
  };
}

/** Compatível com o padrão antigo: devolve só a URL já migrada. */
export async function migrate(): Promise<{ url: string; dispose(): Promise<void> }> {
  const created = await createMigratedTestDb();
  return {
    url: created.url,
    async dispose() {
      await created.dispose();
    }
  };
}
