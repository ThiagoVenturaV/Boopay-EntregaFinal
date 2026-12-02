# VTEX

## Conectar a conta

1. No License Manager, crie uma chave para o Boopay com leitura de catálogo e acesso às consultas de SKU e política comercial. Cadastre o nome da conta, a política comercial ativa em BRL e o ID do seller que atende as ofertas. [Chaves de API VTEX](https://developers.vtex.com/docs/guides/api-authentication-using-api-keys) · [Configuração do seller](https://developers.vtex.com/docs/guides/external-marketplace-integration-vtex-seller-setup)
2. Rode `npm run db:migrate` para aplicar `20261123030000_vtex_catalog`. Em `/shops`, entre com uma conta que possa editar a loja e abra **Conexão VTEX → Configurar conta VTEX**.
3. Informe apenas o nome da conta, como `sualoja`, a política, o seller e as credenciais da API. O backend testa o acesso e guarda a chave e o token criptografados. O painel mostra conta, política e seller após a conexão.
4. Use **Desconectar VTEX** para retirar as ofertas da busca e apagar as credenciais armazenadas no Boopay. Para revogar a chave no provedor, use o License Manager.

## Sincronizar e publicar ofertas

1. Clique em **Sincronizar catálogo VTEX** e mantenha a página aberta. Se houver interrupção, clique novamente para retomar. O progresso pode ser retomado por até 24 horas.
2. Em **Ofertas da loja**, confira os SKUs importados e use **Publicar oferta em BRL** para disponibilizar cada oferta na busca de `/app`.
3. Na homologação, altere uma oferta do seller no canal escolhido, sincronize novamente e pesquise pelo SKU no Boopay. A versão anterior do catálogo fica disponível até a conclusão da nova carga.

O backend consulta os SKUs atribuídos à política, lê os detalhes de cada SKU e simula uma unidade no canal e no seller configurados. O Boopay importa o preço retornado pela simulação e o indicador de disponibilidade. A quantidade exata e a entrega por CEP dependem de dados adicionais. [Carga inicial VTEX](https://developers.vtex.com/docs/guides/external-marketplace-integration-product-load) · [Simulação de carrinho](https://developers.vtex.com/docs/guides/simulate-a-shopping-cart)

## Validação

Os testes usam PostgreSQL local e respostas controladas da VTEX para verificar credenciais, moeda, seller, retomada, publicação na busca e desconexão. A homologação depende de uma conta VTEX real. A atualização automática via Broadcaster segue pendente. [Regressão da carga](../../tests/vtex-managed-catalog.test.ts)

## Cotar frete em /app

1. Publique uma oferta VTEX em BRL e adicione o SKU à sacola em `/app`. Se uma loja publica ofertas por mais de uma integração, o Boopay mantém sacolas distintas para cada origem.
2. Em **Revisar sacola**, informe o CEP e clique em **Consultar frete**. O Boopay usa a política comercial e o seller que publicaram a oferta. Envia à VTEX o CEP, país, IDs dos SKUs e quantidades.
3. Escolha uma entrega para cada item e clique em **Aplicar tarifas**. O servidor consulta a VTEX novamente, revalida a política em BRL, os SKUs, preços, quantidades e fretes. A revisão fica disponível na sessão do comprador até a sacola expirar.

A simulação cobre entregas comuns por CEP. Retirada e agendamento seguem pendentes. O total inclui as tarifas selecionadas e é uma estimativa até a confirmação do carrinho pela loja. [Simulação de carrinho VTEX](https://developers.vtex.com/docs/api-reference/checkout-api) · [Regressão da cotação](../../tests/vtex-storefront-delivery.test.ts)

## Oferecer checkout no site da loja

Em ambiente de homologação, abra **Checkout no site da loja** em `/shops` e habilite a opção para a integração da política comercial e do seller que pretende testar. Monte uma sacola com pelo menos dois SKUs e quantidades diferentes em `/app`. Revise a sacola e use **Continuar no site da loja** para verificar os itens, o seller, a política e a possibilidade de pagar em `<conta>.myvtex.com`. Repita a verificação com um carrinho VTEX já aberto para conferir como a loja combina os itens. Habilite para compradores reais após validar a experiência na conta.

O link contém os SKUs, as quantidades, a política comercial e o seller. A VTEX calcula o frete e o total no site. O painel contabiliza um encaminhamento por revisão, mesmo quando há repetição da solicitação. A métrica registra a geração do link. Desconectar a conta desabilita a opção. [Destino do carrinho no exemplo da VTEX](https://github.com/vtex-apps/abandoned-cart/blob/master/docs/README.md) · [Regressão do encaminhamento](../../tests/vtex-storefront-delivery.test.ts)

## Preparar o carrinho da loja

Use `BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS` para listar, separadas por vírgula, as contas de homologação que podem preparar o carrinho. Ao aplicar a tarifa em uma dessas contas, o Boopay abre um carrinho anônimo vazio, insere os SKUs no canal da loja e aplica o frete escolhido. Cada item fica associado ao seller e à tarifa revisados, inclusive se o carrinho devolver os itens em outra ordem. A revisão só é gravada quando o carrinho devolver moeda, CEP, quantidades, preços, tarifas e total compatíveis.

O ID e os cookies de posse do carrinho ficam criptografados junto à revisão e vinculados à sessão do comprador. O navegador recebe o total e as escolhas de entrega. Essa etapa envia itens e CEP à loja. O gateway, a autorização e o processamento do pedido exigem uma integração de pagamento homologada para a conta. [Checkout headless da VTEX](https://developers.vtex.com/docs/guides/headless-cart-and-checkout) · [Estrutura do orderForm](https://developers.vtex.com/docs/guides/orderform-fields)

Rode `npm run test:e2e` para preparar dois carrinhos de teste em sessões distintas pelo chat. O teste usa Next.js, Fastify e PostgreSQL locais, com a VTEX substituída por respostas controladas. [Cenário E2E](../../web/e2e/storefront.spec.ts)

## Cofre do comprador

O backend aceita `POST /api/storefront/quotes/:id/vault` com `provider: "vtex"`, `reviewId`, `expectedTotalCents`, `firstName`, `lastName`, `email`, `phone`, `cpf` e `address`. O endereço contém `street`, `number`, `neighborhood`, `city`, `state` e `complement` opcional. O CEP vem da revisão da entrega. O cofre verifica os dígitos do CPF e exige o carrinho preparado da mesma sessão, integração, conta, política e seller.

A API devolve apenas um token criptografado válido por até cinco minutos, limitado à validade da revisão. O serviço interno abre o token na mesma sessão e confere novamente a revisão e a conexão antes de montar `clientProfileData` e o endereço descartável. Guardar o cofre não chama a VTEX. [Formato do perfil e endereço](https://developers.vtex.com/docs/guides/orderform-fields) · [Regressão do carrinho e cofre](../../tests/vtex-storefront-delivery.test.ts)

## Aplicar dados após confirmação

Aplique a migração `20261123203000_vtex_checkout_profile` e use `BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS` somente para contas de homologação com dados sintéticos. Crie uma nova revisão de frete. A preparação aceita `POST /api/storefront/quotes/:id/vtex/prepare` com `confirmation: true`, `reviewId`, `expectedTotalCents` e `vaultToken`, na mesma sessão. Ela desativa o preenchimento automático de perfil, aplica o endereço e revalida as tarifas e o total antes de enviar CPF e contato. Após a última alteração, verifica novamente a revisão e guarda a posse do carrinho criptografada. [Dados de perfil no checkout](https://developers.vtex.com/docs/guides/headless-cart-and-checkout) · [Desativar o preenchimento de perfil](https://developers.vtex.com/docs/guides/ignore-profile-data)

A confirmação devolve `checkout_prepared`. Repetir o mesmo token de uma revisão já preparada devolve o mesmo estado. Uma falha após começar a preparação exige uma nova revisão. A conta de teste pode reter os dados enviados no carrinho, inclusive se a resposta final falhar. A VTEX pode exigir autenticação de clientes com perfil completo. [Endereços descartáveis](https://developers.vtex.com/docs/guides/orderform-fields)

## Confirmar o pedido por nota promissória

Aplique a migração `20261123210000_vtex_storefront_orders`. Na conta de homologação, configure uma condição de nota promissória em BRL e as permissões de checkout e gateway da chave de integração. Cadastre a conta nas listas de carrinho e de perfil, e informe `conta:id` em `BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS`. Use dados sintéticos durante o teste da loja.

Ao aplicar o frete, a conversa mostra o cofre. Depois de guardar os dados, use **Confirmo o pedido**. O backend aplica o perfil e consulta novamente a sacola. Exige a condição exata de nota promissória, uma parcela sem juros, o mesmo total e a mesma conta no retorno. Registra uma tentativa por revisão de sacola, coloca o pedido, envia a condição ao domínio VTEX Vault da conta e processa o grupo. O chat mostra o grupo com pagamento pendente após o aceite do processamento. [Colocação e processamento VTEX](https://developers.vtex.com/docs/guides/creating-a-regular-order-from-an-existing-cart) · [Rota do VTEX Vault](https://developers.vtex.com/updates/release-notes/2026-05-15-updated-vtexvaultcom-route-for-send-payments-request)

Se a resposta falhar após a colocação iniciar, a tentativa fica pendente de verificação. A nota promissória depende de aprovação manual do pagamento na loja. A captura de outros meios e a homologação em conta real seguem pendentes. [Meios de pagamento VTEX](https://developers.vtex.com/docs/guides/payments-integration-payment-methods)

## Acompanhar o pedido pelo OMS

Para atualizar os pedidos no chat, cadastre a conta em `BOOPAY_VTEX_OMS_ACCOUNTS` e conceda à chave da integração o recurso **View order** do OMS. Uma consulta com a **Referência Boopay** atualiza o grupo daquele pedido, quando disponível. A lista de pedidos da sessão atualiza até três pedidos recentes entre os conectores elegíveis. O serviço valida conta, política comercial e grupo. As informações pessoais do OMS ficam fora da resposta do chat. [API de pedidos VTEX](https://developers.vtex.com/docs/api-reference/orders-api)

O chat distingue pagamento pendente, processamento, faturamento e cancelamento. Com a migração `20261124030000_storefront_delivery_tracking`, o chat também mostra os códigos e o progresso dos pacotes enviados quando o OMS os informa. Um pedido faturado continua elegível para atualização porque a transportadora pode registrar eventos depois. Se o OMS falhar ou responder com dados incompatíveis, o chat mostra o último estado válido. Respostas anteriores à atualização registrada são descartadas. [Estados de pedido](https://developers.vtex.com/docs/guides/orders-overview)

## Consumir o Feed v3

Para atualização contínua, aplique a migração `20261124020000_vtex_order_feed_index` e inclua a conta em `BOOPAY_VTEX_FEED_ACCOUNTS` e `BOOPAY_VTEX_OMS_ACCOUNTS`. Configure na VTEX um Feed v3 exclusivo do Boopay na chave cadastrada na integração. A chave precisa conseguir consultar e confirmar eventos do Feed v3 e consultar pedidos pelo OMS. A configuração inicial pode usar a API da VTEX. [Feed v3](https://developers.vtex.com/docs/guides/orders-feed) · [Permissões da API de pedidos](https://developers.vtex.com/docs/api-reference/orders-api)

No ambiente do backend, rode `npm run worker:vtex-orders -- --once` para validar um ciclo. Rode `npm run worker:vtex-orders` como serviço supervisionado para manter o consumo. O processo usa `DATABASE_URL` e a mesma `BOOPAY_CREDENTIAL_KEY` do backend, aguarda pelo menos um minuto entre ciclos e registra contagens. O worker lê até dez eventos por fila a cada ciclo. Atualiza apenas pedidos do Boopay na conta e política comercial cadastradas, e confirma os eventos válidos depois da gravação. Eventos de pedidos externos ao Boopay são descartados dessa fila dedicada. Eventos cujo estado ainda não chegou ao OMS ficam disponíveis para nova entrega. A homologação do feed em conta real segue pendente.
