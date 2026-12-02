# Backend do Boopay na VPS

O backend segue a `main` em produção na VPS (`108.174.146.26`). O fluxo automatizado em `.github/workflows/deploy-vps.yml` verifica se o commit foi integrado por PR e se os workflows **Verificações de PR**, **Qualidade do frontend** e **CDP** passaram. Na VPS, o script `/opt/boopay/infra/receive-release` constrói a imagem Docker do commit, aplica as migrações pendentes no Neon e valida `/health`. Em caso de falha na subida, restaura a imagem anterior automaticamente.

## Ambiente da API

Abra o arquivo de ambiente na VPS com uma conta autorizada:

```sh
sudo nano /etc/boopay/boopay-api.env
```

Use uma linha `NOME=valor` por variável, sem `export` e sem aspas. Preserve `BOOPAY_CREDENTIAL_KEY` (necessária para decifrar credenciais de lojas já gravadas no banco) fora do Git.

```dotenv
DATABASE_URL=URL_COM_POOL_DO_NEON
DIRECT_URL=URL_DIRETA_DO_MESMO_BANCO_NEON
BOOPAY_CREDENTIAL_KEY=CHAVE_HEX_64_CHARS
BOOPAY_ADMIN_TOKEN=TOKEN_ADMIN_32_CHARS
GROQ_API_KEY=SUA_CHAVE_GROQ
BOOPAY_PUBLIC_WEB_URL=https://boopay.vercel.app
BOOPAY_STOREFRONT_ORIGINS=https://boopay.vercel.app

# Firebase Buyer Auth (/cadastro e /api/buyers/*)
BOOPAY_BUYER_FIREBASE_API_KEY=...
BOOPAY_BUYER_FIREBASE_AUTH_DOMAIN=...
BOOPAY_BUYER_FIREBASE_PROJECT_ID=...
BOOPAY_BUYER_FIREBASE_CLIENT_EMAIL=...
BOOPAY_BUYER_FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

Salve com `Ctrl+O`, `Enter` e `Ctrl+X`. Ao aplicar migrações manualmente:

```sh
sudo docker compose --env-file /etc/boopay/release.env -f /opt/boopay/infra/compose.yml run --rm --no-deps api node_modules/.bin/prisma migrate status
sudo docker compose --env-file /etc/boopay/release.env -f /opt/boopay/infra/compose.yml run --rm --no-deps api node_modules/.bin/prisma migrate deploy
sudo docker compose --env-file /etc/boopay/release.env -f /opt/boopay/infra/compose.yml up -d --no-deps --force-recreate api
curl -fsS http://127.0.0.1:3333/health
```

Para a demo, configure `DEMO_MODE=true`, `DEMO_TEST_USER_EMAIL` e `DEMO_TEST_USER_PASSWORD` (mínimo 12 caracteres) e execute `npm run seed:demo` dentro do container da API.

## Deploy manual via `receive-release` (quando o GitHub Actions estiver pausado)

Se o GitHub Actions não executar (ex.: limite de minutos da conta privada), é possível publicar a revisão exata da `main` enviando o `git archive` para `/opt/boopay/infra/receive-release` com chave SSH autorizada:

```bash
REV=$(git rev-parse HEAD)
git archive --format=tar "$REV" package.json package-lock.json tsconfig.json src prisma scripts \
  | ssh -T root@108.174.146.26 "{ printf '%s\n' '$REV'; cat; } | /opt/boopay/infra/receive-release"
```

## Nginx, certificado e Vercel

Na VPS, o Nginx 1.30.8 termina HTTPS e faz proxy para `127.0.0.1:3333`, com renovação automática via `boopay-certbot.timer`. [Avisos oficiais do Nginx](https://nginx.org/en/security_advisories.html) · [Certificados de IP da Let's Encrypt](https://letsencrypt.org/2026/03/11/shorter-certs-certbot/)

Na Vercel (`Root Directory = web`), defina `BOOPAY_API_URL` com a origem HTTPS da VPS (sem `/api`) e confira `GET https://boopay.vercel.app/health`, `GET https://boopay.vercel.app/api/storefront/payments/methods` e `GET https://boopay.vercel.app/api/cep/01001000`.
