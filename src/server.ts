import { PrismaClient } from '@prisma/client';
import { buildApp } from './app';
import { readBootSecrets } from './boot-secrets';
import { scheduleExpiredSessionPurge } from './security/expired-sessions';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL é obrigatório. Use um PostgreSQL, por exemplo o de .env.example.');
  process.exit(1);
}
if (process.env.DATABASE_URL.startsWith('file:')) {
  console.error('DATABASE_URL aponta para SQLite (file:). O Prisma deste repositório usa PostgreSQL.');
  process.exit(1);
}

const { credentialKey, adminToken } = readBootSecrets(process.env);

const db = new PrismaClient();
const { app } = buildApp({
  db,
  credentialKey,
  adminToken,
  logger: true,
});
let stopExpiredSessionPurge: (() => Promise<void>) | undefined;
app.addHook('onReady', async () => {
  stopExpiredSessionPurge = scheduleExpiredSessionPurge(db, () => app.log.warn('expired_session_purge_failed'));
});
app.addHook('onClose', async () => {
  await stopExpiredSessionPurge?.();
  await db.$disconnect();
});

const start = async () => {
  try {
    const port = Number(process.env.PORT || 3333);
    await app.listen({ port, host: '127.0.0.1' });
    console.log(`🚀 Boopay API rodando em http://localhost:${port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

void start();
