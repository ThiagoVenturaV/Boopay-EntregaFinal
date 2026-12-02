# Contribuições e retrospectiva — Residência Tecnológica

Atualizado em **26/11/2026** (encerramento da entrega da residência).

## Resumo da entrega final

O produto **Boopay** foi concluído e colocado em produção (`https://boopay.vercel.app` + API Docker em VPS + Neon PostgreSQL), cobrindo:

- Vitrine conversacional (`/app`) com Groq (`qwen/qwen3.8-27b`), busca híbrida (`pgvector` + `pg_trgm` + BM25 + Laya), histórico cronológico, voz/ditado e 128 fotos exclusivas de produtos.
- Checkout conversacional completo com autopreenchimento de CEP, cofre de dados em 3 etapas, seletor de pagamentos no chat (Pix, Cartão até 12x, Apple Pay, Google Pay e Transferência) e acompanhamento de pedidos.
- Multilíngue SEO (`PT-BR`, `/en/*`, `/es/*`) com `hreflang`, Firebase Authentication (`/cadastro`) e Google OIDC (`/shops`, `/admin`).
- Plugin WooCommerce v1 assinado, conectores Shopify/VTEX e adaptadores ACP/UCP.
- Suíte de validação com `69` arquivos de teste (`tests/`, `web/quality/`, `web/e2e/`) e auditoria de links (`npm run check:docs`).

## Lições aprendidas e melhorias para próximos projetos

1. **Higiene de Git desde o dia 1:** ativar `delete-branch-on-merge` e `squash-merge` logo na criação do repositório, padronizar `git config user.name` / `user.email` em todas as máquinas e evitar branches acumuladas.
2. **Mídia pesada fora do Git:** vídeos (`.mp4`), GIFs e evidências > 500 KB devem ir para storage externo (R2/S3/Vercel Blob) ou anexos em PRs, não para o histórico do Git.
3. **Componentização precoce:** extrair subcomponentes antes de páginas/CSS ultrapassarem ~300–400 linhas.
4. **CI sempre verde:** usar `paths-ignore` para docs em repositórios privados ou manter visibilidade pública quando permitido para não esgotar minutos de Actions.
