import { PrismaClient } from '@prisma/client';
import { TenantAccess } from '../src/security/tenant-context';
import { DEMO_TEST_USER_EMAIL_DEFAULT, demoAuthEnabled } from '../src/security/demo-auth';

const db = new PrismaClient();

async function main() {
  if (!demoAuthEnabled()) {
    console.error(JSON.stringify({
      error: 'demo_auth_disabled',
      hint: 'Defina DEMO_MODE=true (ou rode fora de production) antes de semear o usuário de teste.'
    }));
    process.exitCode = 1;
    return;
  }

  const password = process.env.DEMO_TEST_USER_PASSWORD || '';
  if (password.length < 12) {
    console.error(JSON.stringify({
      error: 'demo_password_missing',
      hint: 'Defina DEMO_TEST_USER_PASSWORD no .env local (mín. 12 caracteres). A senha não é commitada.'
    }));
    process.exitCode = 1;
    return;
  }

  const email = (process.env.DEMO_TEST_USER_EMAIL || DEMO_TEST_USER_EMAIL_DEFAULT).trim().toLowerCase();

  try {
    const merchant = await db.merchant.upsert({
      where: { email: 'demo@example.invalid' },
      update: { tenantId: 'demo-tenant', status: 'ativo', nome: 'Loja demonstração' },
      create: {
        nome: 'Loja demonstração',
        razao_social: 'Dados sintéticos',
        email: 'demo@example.invalid',
        consumer_key: 'unused-demo',
        consumer_secretHash: 'unused-demo',
        tenantId: 'demo-tenant',
        status: 'ativo'
      }
    });

    const access = new TenantAccess(db);
    const operator = await access.upsertDemoOperator({
      email,
      password,
      merchantId: merchant.id,
      role: 'writer',
      displayName: 'Operador demo (teste)'
    });

    // Nunca imprime a senha. O token gira a cada login; use /api/auth/demo/login.
    console.log(JSON.stringify({
      merchant_id: merchant.id,
      tenant_id: 'demo-tenant',
      operator_id: operator.operator_id,
      email: operator.email,
      note: 'Usuário de teste pronto. Faça login em /app com o e-mail e a senha do .env (DEMO_TEST_USER_PASSWORD).'
    }));
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  console.error('Falha ao preparar fixture; confira DATABASE_URL, migrações e DEMO_TEST_USER_PASSWORD.');
  process.exitCode = 1;
});
