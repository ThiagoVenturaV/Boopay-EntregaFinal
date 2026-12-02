import { spawnSync } from 'node:child_process';

if (!process.env.TEST_DATABASE_URL?.startsWith('postgres')) {
  console.error('Configure TEST_DATABASE_URL para um PostgreSQL descartavel; o teste cria um schema exclusivo.');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', 'tests/cdp.test.ts'], {
  stdio: 'inherit',
  env: process.env
});

if (result.error) {
  console.error(`Falha ao iniciar os testes CDP: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
