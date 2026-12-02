# Shopify

## Vincular a loja

1. Crie no Dev Dashboard da Shopify um aplicativo independente com os escopos `read_products` e `read_inventory`. Configure sua forma de distribuição para as lojas que poderão instalar o aplicativo. [Configuração de aplicativos independentes](https://shopify.dev/docs/apps/build/authentication-authorization/authenticate-standalone-apps)
2. Cadastre a URL de retorno `https://portal.sua-empresa.com/api/portal/shops/shopify/callback` no aplicativo. Configure essa mesma origem em `BOOPAY_PORTAL_ORIGIN`, além de `BOOPAY_SHOPIFY_CLIENT_ID` e `BOOPAY_SHOPIFY_CLIENT_SECRET` no backend.
3. Rode `npm run db:migrate` para aplicar as migrações Shopify. Confirme que o proxy do portal encaminha `/api/portal/shops/shopify/callback` e mantém o cookie da sessão de lojista.
4. Em `/shops`, entre com uma conta com permissão de edição para a loja Boopay. Em **Conexão Shopify**, informe o endereço `sualoja.myshopify.com` e clique em **Autorizar na Shopify**.
5. Aprove o aplicativo na Shopify. Ao voltar ao portal, selecione a mesma loja e confirme que ela aparece conectada. Use **Desconectar Shopify** para apagar os tokens do Boopay. Gerencie a instalação do aplicativo no painel da Shopify.

A autorização vence após dez minutos e está vinculada ao domínio oficial da loja, à sessão do navegador e ao tenant. O Boopay valida a assinatura do retorno e a permissão de edição, armazena os tokens expiráveis com AES-GCM e registra a conexão e a desconexão na auditoria. Uma loja Shopify fica vinculada ao tenant que a cadastrou. [Tokens de acesso da Shopify](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens)

## Sincronizar e publicar ofertas

1. Em **Conexão Shopify**, clique em **Sincronizar catálogo Shopify**. Mantenha a página aberta para avançar pelos lotes. Se a sincronização for interrompida, clique no mesmo botão para retomar. O progresso fica salvo por até 24 horas.
2. Em **Ofertas da loja**, confira produtos, variantes e preços. Use **Publicar oferta em BRL** para disponibilizar a oferta na busca de `/app`.
3. Para validar uma atualização, altere o preço ou estoque de um SKU na Shopify, sincronize novamente e busque pelo SKU em `/app`. A sincronização concluída preserva publicações válidas e retira itens que saíram do catálogo elegível.

O Boopay usa a Admin API GraphQL `2026-10`. A carga importa produtos ativos no canal Loja virtual, variantes, SKUs, códigos de barras, preços, disponibilidade e imagens. A moeda principal precisa ser BRL. Assinaturas obrigatórias e variantes que exigem componentes ficam fora da carga atual. [Produtos na Admin API](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/products) · [Variantes](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/ProductVariant)

O lote temporário só substitui o catálogo ativo depois da última página de produtos e variantes. Os tokens são renovados conforme necessário, com o par novo criptografado no backend. Se a autorização vencer, repita o fluxo de conexão. Webhooks de atualização automática continuam pendentes.

## Cotar entrega na conversa

1. Configure uma tarifa fixa de entrega para o destino de teste na Shopify e confirme que a variante pode ser vendida para o Brasil.
2. Em `/app`, encontre o SKU publicado, adicione a variante à sacola e clique em **Revisar sacola**.
3. Informe CEP, cidade e estado. Use **Consultar frete**, escolha uma tarifa por entrega e clique em **Aplicar tarifas**. Confira o valor do frete e o total estimado devolvido pelo carrinho da loja.

A cotação usa a Storefront API GraphQL `2026-10` com acesso sem token administrativo. A chave do carrinho fica criptografada no servidor, vinculada à sessão do comprador e ao destino. A aplicação da tarifa confirma variantes, quantidades, preços e a seleção devolvida pela Shopify. Tarifas de transportadoras calculadas em tempo real e retirada seguem pendentes. [Carrinhos na Storefront API](https://shopify.dev/docs/storefronts/headless/building-with-the-storefront-api/cart/manage) · [Seleção de tarifa](https://shopify.dev/docs/api/storefront/2026-10/mutations/cartSelectedDeliveryOptionsUpdate)

Se o lojista preferir usar o checkout Shopify, habilite a integração em **Checkout no site da loja**, em `/shops`. Após revisar uma nova sacola, o comprador pode clicar em **Continuar no site da loja**. O link leva somente as variantes e quantidades ao domínio `myshopify.com` cadastrado, e a Shopify calcula o frete e o total na página dela. A geração fica registrada uma vez por revisão. [Links de carrinho da Shopify](https://shopify.dev/docs/apps/build/checkout/create-cart-permalinks)

Os testes usam PostgreSQL local e respostas controladas da Shopify para verificar autorização, renovação de tokens, retomada, isolamento, publicação e frete. O navegador exercita a importação e a seleção de entrega em desktop e mobile. [Regressão da autorização](../../tests/shopify-authorization.test.ts) · [Regressão do catálogo](../../tests/shopify-catalog-sync.test.ts) · [Regressão de frete](../../tests/shopify-storefront-delivery.test.ts)

## Criar pedido com pagamento pendente no chat

1. Aplique a migração `20261123200000_shopify_storefront_orders`. Na configuração do aplicativo Shopify, conceda `write_draft_orders`, `read_orders` e `read_payment_terms` e configure o acesso a dados protegidos de clientes necessário ao checkout.
2. Cadastre cada domínio de homologação em `BOOPAY_SHOPIFY_NATIVE_ORDER_SHOPS`, separado por vírgula, e reautorize a loja em `/shops`. A API só libera o cofre desse fluxo quando o domínio está na lista e o token recebeu os três escopos.
3. Revise o frete e o total em `/app`. O piloto aceita um único grupo de entrega ou carrinhos sem frete. Preencha o cofre e escreva **Confirmo o pedido**. Confira o mesmo número na Shopify e no chat. Use **Atualizar status** após a loja registrar pagamento ou atendimento.

O conector cria um rascunho privado em BRL com a condição de pagamento no recebimento. Antes de concluir, lê o rascunho e compara variantes, quantidades, preços, frete e total com a revisão. A confirmação do comprador é registrada uma vez por revisão, que só pode seguir por uma das duas formas de checkout. Se a resposta final se perder depois de gravar o ID do rascunho, a consulta lê o pedido ligado a ele. Se a criação do próprio rascunho ficar inconclusiva, a operação exige conferência pelo identificador `boopay-<referência>` nos rascunhos da loja.

O fluxo registra pedido pendente e consulta pagamento e entregas na Shopify. Aplique a migração `20261124030000_storefront_delivery_tracking`. Quando a Shopify informa o status e o código de uma entrega, eles aparecem no chat do comprador. Se a Shopify ficar indisponível, o chat identifica que está exibindo a última atualização disponível. Captura dentro da conversa e homologação em loja Shopify continuam pendentes. Valide total, inventário, criação, termos de pagamento e atualização de entregas em uma loja de desenvolvimento antes de habilitar uma loja comercial. [Concluir rascunho](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/draftOrderComplete) · [Condições de pagamento](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/paymentTermsTemplates) · [Entregas da Shopify](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Fulfillment) · [Escopos](https://shopify.dev/docs/api/usage/access-scopes)
