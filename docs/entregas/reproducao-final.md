# Reprodução do pacote

A reprodução desta rodada foi na mesma máquina e pelo mesmo autor da montagem, em `c:\Users\thiag\Projetos\Boopay`, Node v24.22.1, em 5/11/2026 (America/Fortaleza).

Comandos que passaram:

```powershell
npx tsx --test tests/journey-e2e.test.ts
npx tsx --test tests/failure-recovery.test.ts
```

Não substitui uma pessoa diferente, pasta nova e instalação limpa pedidas no manual. WooCommerce, Shopify, VTEX e a API da Stripe não foram reproduzidos.

## Repetição em 5/11/2026 à noite

Mesma máquina, mesmo autor, pasta `c:\Users\thiag\Projetos\Boopay`, Node v24.22.1. Commit `c758b0d6694f0a30b7127881126632d3a9d08f38`.

```powershell
npx tsx --test tests/journey-e2e.test.ts tests/failure-recovery.test.ts
```

Resultado: 2 testes, 0 falhas, duration_ms 22294.1421. A jornada levou 21102.8544 ms e as falhas 21244.1719 ms. Não houve clone limpo, segunda pessoa nem `npm ci` em diretório novo.
