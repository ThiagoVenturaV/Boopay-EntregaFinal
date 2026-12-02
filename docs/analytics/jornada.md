# Jornada analítica: carrinho e abandono

## Escopo e fontes

`src/analytics/journey.ts` contém um projetor determinístico, sem acesso ao banco. O chamador normaliza os registros persistidos em `JourneyEvent`, os envia uma vez ao `JourneyTracker` e consulta `snapshot(asOf)`. Ao reconstruir a projeção, carregue os eventos duráveis novamente; a instância do tracker não é armazenamento.

Cada evento leva `scopeId`, a fronteira da loja/integração, e `origin`: `storefront`, `conversation`, `checkout`, `order` ou `system`. A origem descreve quem produziu o evento, não o meio de transporte. O contrato atual do plugin produz `view`, `add_to_cart` e `exit_intent` e fornece `integrationId`, `eventId`, `sessionHash`, `occurredAt` e `receivedAt`. Ao normalizar, use o `integrationId` como `scopeId`, o `sessionHash` como `sessionId` e `storefront` como origem. Checkout e pedido conversacionais devem usar a mesma fronteira de loja e fornecer as identidades correlacionáveis disponíveis; não misture IDs de escopos distintos.

As identidades são opacas e opcionais: `conversationId`, `sessionId`, `cartId`, `checkoutId` e `orderId`. Cada evento precisa de pelo menos uma. O projetor une eventos que compartilham qualquer identidade dentro do mesmo `scopeId`, permitindo ligar uma sessão, conversa, carrinho, checkout e pedido. Se `cartId` não vier, a chave projetada usa, nesta ordem, `cartId`, conversa, sessão ou checkout. Para cruzar canais/sessões com segurança, forneça `cartId` ou uma identidade compartilhada. Só se conta como carrinho um grupo com `add_to_cart`; views e sinais sem adição não inflam a contagem.

## Tempo e abandono

A janela V1 é de **24 horas** (`DEFAULT_ABANDONMENT_WINDOW_MS`). O relógio de referência é `asOf` passado ao `snapshot` (ou o instante atual quando omitido). A atividade que inicia ou renova o prazo é `add_to_cart` ou `checkout_start`; views e `exit_intent` não renovam a janela. A data-limite é `lastActivityAt + 24h`: antes dela o carrinho está `active`; no limite ou depois, sem compra vinculada, está `abandoned`.

`occurredAt` determina a ordem e a atividade real. `receivedAt` determina quando o sistema poderia conhecer o evento: uma projeção em `asOf` ignora eventos recebidos depois desse instante. Portanto, um evento atrasado não altera retroativamente um snapshot antigo; quando recebido, entra na projeção atual pela data de ocorrência e pode reabrir um carrinho que parecia abandonado. Não substitua o tempo de ocorrência pelo de ingestão.

`exit_intent` é somente um sinal observável (registrado em `exitIntentAt`); nunca confirma abandono sozinho. A confirmação vem da inatividade até o fim da janela. Um evento `purchase` vinculado por qualquer identidade ao carrinho prevalece sobre a classificação temporal: o status passa a `converted`, inclusive se o abandono já tinha sido confirmado em uma projeção anterior.

## Idempotência e integração

`JourneyTracker.ingest` deduplica por `scopeId + eventId`. Reprocessar o mesmo conteúdo retorna `duplicate: true` e não aumenta `eventCount` nem `cartCount`; `receivedAt` é metadado de ingestão e não altera essa comparação. Reutilizar o mesmo ID para outro conteúdo lança `JourneyEventConflictError`; não deve ser tratado como duplicata válida. A camada de ingestão já persiste eventos de loja com unicidade por `integrationId + eventId`; mantenha essa chave também na normalização e na persistência de fontes conversacionais/pedidos.

O projetor oferece uma leitura analítica e não altera as rotas, o formato estrito do plugin, o estado transacional do carrinho nem a confirmação de checkout. A integração de novas origens deve adaptar os registros para `JourneyEvent` e compartilhar a fronteira e as identidades, sem enviar dados pessoais. WhatsApp está fora desta jornada V1.

## Validação

`tests/journey.test.ts` verifica os casos V1 e V2, além do limite temporal com evento atrasado e conflito de ID. Execute `npm test` e `npm run check` na raiz do repositório.
