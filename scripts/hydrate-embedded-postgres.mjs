#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
// Production installs can omit the test-only dependency entirely.
try {
  require.resolve('embedded-postgres');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  console.log('hydrate-embedded-postgres: dependência de testes ausente; nada a fazer.');
  process.exit(0);
}

// Windows ships binaries without the Unix symlink hydration step.
if (process.platform === 'win32') {
  console.log('hydrate-embedded-postgres: Windows não requer symlinks.');
  process.exit(0);
}
const packageName = `@embedded-postgres/${process.platform}-${process.arch}`;
let entry;
try {
  entry = require.resolve(packageName);
} catch (error) {
  throw new Error(`hydrate-embedded-postgres: instale as dependências opcionais (${packageName}).`, { cause: error });
}
const script = [
  join(dirname(entry), 'scripts', 'hydrate-symlinks.js'),
  join(dirname(entry), '..', 'scripts', 'hydrate-symlinks.js')
].find(existsSync);
if (!script) throw new Error(`hydrate-embedded-postgres: script ausente em ${packageName}.`);
const mod = await import(pathToFileURL(script).href);
if (typeof mod.hydrateSymlinks === 'function') {
  await mod.hydrateSymlinks();
} else if (typeof mod.default === 'function') {
  await mod.default();
} else {
  console.log('hydrate-embedded-postgres: export não encontrado em', script);
  process.exit(1);
}
// Upstream swallows symlink errors; verify the links before reporting success.
const root = dirname(dirname(script));
const links = JSON.parse(await readFile(join(root, 'native', 'pg-symlinks.json'), 'utf8'));
for (const { source, target } of links) {
  if (await realpath(join(root, source)) !== await realpath(join(root, target))) {
    throw new Error(`hydrate-embedded-postgres: symlink inválido: ${target}`);
  }
}
console.log(`hydrate-embedded-postgres: ${links.length} symlinks verificados.`);
