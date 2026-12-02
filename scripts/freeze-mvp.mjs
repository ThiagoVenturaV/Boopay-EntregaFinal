import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const files = [
  'package.json',
  'prisma/schema.prisma',
  'src/payments/stripe.ts',
  'src/http/s3-routes.ts',
  'src/checkout/checkout-service.ts',
  'tests/journey-e2e.test.ts',
  'tests/failure-recovery.test.ts',
  'tests/s3-homologacao.test.ts'
];

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const entries = files.map(path => {
  const bytes = readFileSync(path);
  return { path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
});
const manifest = {
  name: 'boopay-mvp',
  version: JSON.parse(readFileSync('package.json', 'utf8')).version,
  generatedFromCommit: commit,
  generatedAt: new Date().toISOString(),
  paymentDefault: 'stripe',
  note: 'O commit que adiciona este manifesto é posterior ao SHA gerado. Não inclui segredo, banco local nem cobrança real na Stripe.',
  files: entries
};

mkdirSync('docs/evidencias/RB-076', { recursive: true });
writeFileSync('docs/evidencias/RB-076/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifesto ${entries.length} arquivos a partir de ${commit}`);
