# Testes locais com PostgreSQL

Após `npm ci --ignore-scripts`, execute `npm run db:generate`. Instale também
as dependências do frontend com `npm --prefix web ci --ignore-scripts` para
executar seu typecheck.

`npm test` prepara automaticamente os symlinks do PostgreSQL embarcado pelo
hook `pretest`; `npm run check` também passa por esse hook. Para preparar ou
diagnosticar o ambiente manualmente antes dos testes, use `npm run hydrate:pg`.
O comando é idempotente e verifica os links após a hidratação em Linux/macOS.
Não omita dependências opcionais ao instalar para testes: elas contêm os
binários nativos da plataforma. No Windows, essa hidratação não é necessária.

```sh
npm run hydrate:pg
npm run build
npm --prefix web run typecheck
npm test
```

Os testes criam bancos PostgreSQL temporários; não exigem um banco de produção.
`npm run check` inclui também verificações JavaScript, PHP (exige PHP no PATH)
e links da documentação.
