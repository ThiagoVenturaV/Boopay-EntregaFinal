# Módulo 02 — Chat e Vitrine Conversacional (`/app`)

## Objetivo
Compreender como a vitrine do comprador (`web/app/app/page.tsx` + `web/app/app/storefront-view.tsx`) gerencia turnos de conversa, carrossel de produtos, CEP automático, cofre de dados, pagamentos no chat e acompanhamento de pedidos.

---

## 1. Estrutura da página `/app`

A tela é dividida em três áreas responsivas e suporta `PT-BR` (`/app`), `EN` (`/en/app`) e `ES` (`/es/app`):
1. **Barra lateral (`#purchase-history`):** lista as conversas da sessão, permite criar uma **Nova conversa**, alternar o idioma (`PT | EN | ES`) e exibe o **nome do comprador logado** (vindo de `/api/buyers/session`, no lugar de *"Minha conta"*).
2. **Área central (`.chat-shell`):** exibe sugestões iniciais, o histórico completo da conversa (`.thread`) e o compositor com suporte a texto, ditado e voz mãos-livres.
3. **Painel da sacola (`#cart-panel`):** resume os itens adicionados e leva para a revisão na conversa.

## 2. Histórico cronológico e carrossel

- `turns` armazena buscas e conversas anteriores à busca ativa; `submitted` mantém a busca mais recente com o carrossel (`.product-rail`); `afterSearchTurns` preserva em ordem cronológica as trocas posteriores.
- No desktop, o `.product-rail` aceita arrasto horizontal com o mouse sem disparar clique acidental nos botões do card.
- No mobile (`web/app/app/storefront.module.css`), `.turn` usa `grid-template-columns: minmax(0, 1fr)` e `.offers` aplica `overscroll-behavior-x: contain`, contendo o scroll dentro do carrossel.
- Os botões dos cards traduzem conforme o idioma da URL (`PT/EN/ES`), enquanto nomes e atributos dos produtos permanecem no idioma cadastrado no catálogo da loja.

## 3. CEP automático, Cofre, Pagamentos no Chat e Status

- **CEP automático (`web/app/app/cep-lookup.ts` e `delivery-quote.tsx`):** ao informar 8 dígitos do CEP, consulta `GET /api/cep/:cep` (ViaCEP no backend), preenche cidade/UF (mantendo tudo editável) e repassa o endereço resolvido para a etapa 3 do cofre.
- **Cofre em 3 etapas + Seletor de pagamentos (`web/app/app/order-confirmation.tsx`):**
  - Dados pessoais (Identificação → Contato → Entrega) são selados em token temporário fora do histórico do chat.
  - Após proteger os dados, o comprador escolhe como pagar **dentro da conversa** (consultando `GET /api/storefront/payments/methods`): **Pix** (QR Code + Copia e Cola), **Cartão** (até 12x), **Apple Pay**, **Google Pay** ou **Transferência**.
- **Acompanhamento de pedido (`order-status.tsx`):** o botão **"Atualizar status"** consulta o estado real na loja (`GET /api/storefront/orders/:id`) e informa horário da consulta e se houve avanço de etapa.

## 4. Segurança no chat e voz

- Mensagens com PII detectado (`parseChatMessage`) são bloqueadas no chat livre e direcionadas ao cofre.
- `HandsFreeVoice` (`web/app/demo/hands-free-voice.ts`) integra `SpeechRecognition` e `SpeechSynthesis` 100% no navegador.

> **Próximo módulo:** [Módulo 03 — Busca Híbrida, IA e GraphRAG](modulo-03-busca-hibrida-ia-e-graphrag.md)
