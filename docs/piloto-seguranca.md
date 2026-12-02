# Segurança e liberação do piloto

## Controles iniciais

| Superfície | Identidade | Recurso e autorização | Estado |
| --- | --- | --- | --- |
| Sessão e retomada | Cookie de comprador | A criação gera uma sessão. A retomada exige vínculo com o hash persistido. | Implementado |
| Chat SSE, carrinho e consentimento | Cookie de comprador | Valida a conversa antes de consultar, transmitir ou alterar dados. | Implementado |
| Catálogo e kits contextualizados | Cookie de comprador | Valida a conversa antes de derivar o contexto da loja. | Implementado |
| Checkout e inicialização Stripe | Cookie de comprador | Resolve a conversa proprietária. Stripe conserva também a autorização existente de teste. | Implementado |
| Pedidos e avanço de teste | Cookie de comprador | Exige conversa proprietária. O avanço exige também a credencial de operador existente. | Implementado |
| Portais, exportações e playbooks | Identidade individual e permissão por loja | Ampliar a revisão de permissões e a cobertura entre lojas. | Pendente |
| Webhooks, conectores e plugin | Identidade da integração | Revisar escopo, validação de eventos e isolamento dos efeitos por ambiente. | Pendente |

A migração adiciona a coluna de vínculo à conversa. Aplique-a antes de publicar o backend. Conversas antigas sem vínculo ficam fechadas no modo protegido. Se o navegador armazenar uma conversa antiga, o storefront inicia uma nova ao receber 404.

A proteção é obrigatória em produção. Use `BOOPAY_ENFORCE_BUYER_SESSION=true` para exercitar o mesmo fluxo fora da produção. Configure `BOOPAY_STOREFRONT_ORIGINS` para clientes de homologação que informam Origin sem metadados de navegação same-origin. O browser usa a origem do próprio storefront e o proxy deve preservar Set-Cookie. O cookie expira em sete dias e o servidor limita o acesso à conversa pelo mesmo intervalo.

A jornada real continua condicionada a isolamento de dados e credenciais por ambiente, acesso individual dos dois portais, descoberta entre lojas e confirmação de pagamento e pedido na integração habilitada.

## Descoberta pública

A API `GET /api/storefront/offers` aceita `q`, `merchantId`, `page` e `limit`. Retorna somente campos públicos e só considera ofertas publicadas de integrações ativas ligadas ao tenant da loja. SKU e código de barras exatos têm prioridade sobre nome exato, busca textual e correspondência parcial dos termos em português. Produtos variáveis retornam uma oferta por variante. Se duas lojas publicarem o mesmo identificador, a resposta pode mostrar ambas com seus respectivos vendedores.

O teste de relevância usa 48 consultas sintéticas em três lojas, com exigência de 100% dos identificadores únicos no primeiro resultado, pelo menos 90% das variantes esperadas entre os três primeiros resultados e isolamento com filtro por vendedor. Rode com `npx tsx --test tests/storefront-discovery-eval.test.ts` no ambiente de teste do backend. A avaliação usa PostgreSQL e segue na regressão automática. [Cenários da busca](../tests/storefront-discovery-eval.test.ts)

O lojista com permissão de escrita publica uma oferta BRL por `PUT /v1/operator/stores/:merchantId/catalog/:offerId/publication`, informando `currency` e `revision`. Use `currency: null` para despublicar. A publicação começa desativada. A exclusão na origem limpa essa configuração. A descoberta exclui o tenant demo. O comprador consulta essa API em `/app`, sem login de operador. A vitrine anterior fica em `/demo/app`. A API resolve o playbook pelo vendedor da oferta e confirma a integração da oferta ao abrir a cotação.

## Revisão da sacola

Em `/app`, a descoberta, a sacola e o acompanhamento ficam no mesmo chat. Experimente **Estou procurando por cafeteira**, **Coloque duas unidades de CAF-127 da Casa Verde** e **Pode conferir a sacola da Casa Verde?**. Para retirar um item, diga **Pode tirar CAF-127 da sacola?**. Se mais de um vendedor publicar a mesma referência, inclua o nome da loja. Repetir um pedido de inclusão com quantidade ajusta a linha para a quantidade informada. A revisão exibe os dados comerciais devolvidos pelo servidor. O histórico de conversas fica na memória da aba.

Depois de identificar a oferta, referências como **dessa oferta** usam o produto e o vendedor em contexto. Uma nova busca limpa esse contexto. Se houver várias ofertas e o vendedor ainda não tiver sido apontado, o assistente pede a identificação antes de consultar o playbook ou alterar a sacola.

Uma loja pode ter sacolas diferentes quando publica ofertas por mais de uma integração. Nesse caso, use o número que aparece no título, por exemplo **Pode conferir a sacola 2?**.

Para consultar a entrega na conversa, escreva **Quanto fica o frete?** ou informe o destino na mesma mensagem, como **Cotar frete 01001-000, São Paulo, SP**. A VTEX pede somente o CEP nessa etapa. Escolha uma opção por entrega na ordem exibida, como **Quero usar o frete opção 1** ou **Escolher frete 1, 2**. **Como anda meu pedido?** busca os pedidos da sessão atual. Para autorizar a compra, use uma confirmação explícita após revisar o total e preencher o cofre.

O comprador pode montar uma sacola por loja e revisar cada grupo pelo `POST /api/storefront/quotes`. O servidor resolve oferta, variante, revisão, vendedor e disponibilidade no catálogo publicado. A revisão persiste o subtotal em BRL por 15 minutos e fica vinculada ao cookie do comprador. O `GET /api/storefront/quotes/:id` exige a mesma sessão. A API rejeita grupos que misturam integrações, mesmo se tiverem o mesmo nome comercial.

O subtotal usa o último catálogo sincronizado. Frete e total ficam vazios até a etapa de cotação com o conector. A confirmação futura precisa revalidar revisão, disponibilidade e vínculo com a integração. Registros expirados exigem limpeza periódica antes de abrir o piloto a tráfego público.

## Identidade dos portais

O backend oferece login por OpenID Connect em `/api/portal/auth/shops/start` e `/api/portal/auth/admin/start`. Cadastre a URI exata `BOOPAY_PORTAL_ORIGIN/api/portal/auth/callback` no provedor e configure issuer, client ID e segredo. O fluxo valida PKCE, state, nonce e assinatura com openid-client e usa cookie HTTP-only com uma sessão de uma hora. O portal administrativo exige o valor `acr` configurado para MFA. Configure a política de MFA no provedor e confirme em homologação que ele emite esse valor para a autenticação exigida.

O primeiro administrador é vinculado ao subject configurado em `BOOPAY_OIDC_ADMIN_SUBJECT` após o login com MFA. Para conceder acesso a um lojista, use o subject emitido para o cliente OIDC cadastrado. O admin e o lojista têm sessões com papéis distintos. A concessão e a revogação de acesso a uma loja são registradas na mesma transação da alteração. O fluxo de senha da demo aceita somente contas da demonstração.

A integração com o provedor real depende das configurações acima. O processo da API limpa transações OIDC, sessões de portal e registros de idempotência de checkout que já expiraram. A limpeza também remove rascunhos e credenciais temporárias de carrinho de revisões expiradas, preservando valores, pedidos e informações de acompanhamento. A limpeza roda ao iniciar e a cada cinco minutos, em lotes de até 500 registros por tabela. A falha é registrada sem dados de sessão e há uma nova tentativa no ciclo seguinte. O npm audit do backend registrou seis alertas moderados transitivos na cadeia do Firebase Admin, sem alertas altos ou críticos. O frontend apresentou zero alertas de produção no npm audit. A revisão das correções disponíveis na cadeia do Firebase Admin segue aberta.

## Interfaces de operação

O portal `/admin` permite consultar as lojas e integrações, conceder e revogar acessos. A área `/shops` lista somente as lojas atribuídas à conta e oferece conexão WooCommerce, consulta da sincronização, publicação de ofertas e edição de playbook para o papel de escrita. A autenticação do portal usa cookie HTTP-only. As APIs de loja reaproveitam as operações existentes e revalidam a permissão por loja em cada requisição.

No playbook em `/shops`, cole o treinamento ou adicione um arquivo TXT ou Markdown em UTF-8. O navegador incorpora o texto ao campo de treinamento para revisão e somente envia o conteúdo ao salvar o rascunho da loja. Em **Testar respostas do rascunho**, selecione uma oferta da página atual do catálogo e informe uma pergunta. A prévia aplica as palavras e frases do rascunho, inclusive antes de salvar, e o servidor confirma que a oferta pertence à loja. A prévia envia a pergunta e as regras de atendimento. O treinamento interno fica em um campo privado e somente as respostas aprovadas passam a valer no chat após **Publicar**.

Os caminhos `/demo/admin` e `/demo/shops` usam dados sintéticos e mantêm mudanças na interface local. O portal real usa OpenID Connect. A navegação pela interface pode ser testada com fixtures e a autorização pode ser testada com PostgreSQL, enquanto a conexão da loja e o login do provedor dependem de homologação.

Em **Pedidos da loja**, lojistas com acesso de leitura ou edição podem consultar até 20 pedidos recentes ou buscar pela referência Boopay. A tela mostra o total da revisão, a referência da plataforma quando disponível e o último estado registrado. A consulta não retorna dados pessoais, endereço ou cofre.

Em **Primeiros passos da loja**, acompanhe conexão, primeira importação, primeira publicação, primeiro pedido aceito e primeiro pagamento confirmado. O progresso vem do catálogo ativo e dos pedidos da loja selecionada e aparece também para contas de leitura. Quem pode editar encontra atalhos para a próxima etapa, o playbook e a opção de encaminhamento. O guia pode ser recolhido. A abertura da vitrine serve para validar a oferta publicada. A homologação de pagamento e pós-compra segue os critérios do conector.

O portal oferece autorização, sincronização de catálogo e desconexão Shopify quando o aplicativo está configurado no backend. A carga fica vinculada à loja selecionada em `/shops`. Produtos publicados aparecem na busca do comprador, que pode cotar entrega, guardar os dados no cofre e confirmar um pedido com pagamento pendente nas lojas de homologação autorizadas. A captura dentro da conversa e a homologação em uma loja Shopify seguem pendentes. [Configuração da Shopify](connectors/shopify.md)

A conexão VTEX valida credenciais e a política comercial em BRL. A sincronização confere o seller de cada SKU e aplica a carga completa ao catálogo ativo depois da última página. Nas contas de homologação configuradas, `/app` prepara o carrinho, guarda os dados do comprador no cofre e registra a compra por nota promissória após confirmação explícita. O identificador e os cookies do carrinho ficam criptografados. O pedido aceito pela loja aparece com pagamento pendente. O OMS pode atualizar o estado sob demanda ou pelo worker do Feed v3 nas contas autorizadas. A captura automática e a homologação em conta real seguem pendentes. [Configuração da VTEX](connectors/vtex.md)

## Canais ACP e UCP

Em `/app`, o Qwen 3.8 27B seleciona as ferramentas internas `acp_create_checkout` e `ucp_create_checkout`. O backend abre a revisão com a sacola selecionada e valida publicação, estoque, integração e versão das ofertas. As linhas da sacola ficam no backend. A API vincula a cotação ao comprador e ao protocolo escolhido. O adaptador ACP `2026-04-17` atualiza a entrega com `POST` e o adaptador UCP `2026-04-08` usa `PUT`. As atualizações traduzem destino e seleção de frete para a cotação autoritativa da loja. Aplique a migração `20261124010000_storefront_checkout_protocol` antes de iniciar esta versão. [Especificação ACP 2026-04-17](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/spec/2026-04-17/openapi/openapi.agentic_checkout.yaml) · [Checkout UCP 2026-04-08](https://developers.google.com/merchant/ucp/implementation/2026-04-08/native-checkout-api)

A abertura interna da revisão em `POST /api/storefront/protocols/:protocol/checkout` aceita `Idempotency-Key` para a sessão do comprador. Inicialize o cookie com `GET /api/storefront/session`. Durante 24 horas, a mesma chave no mesmo protocolo e sessão devolve a resposta original para a mesma sacola, inclusive em chamadas simultâneas. A reutilização da chave com linhas ou quantidades diferentes retorna `409`. A validade da própria cotação continua sendo de 15 minutos. Aplique a migração `20261124060000_storefront_checkout_replay` antes de usar a chave. [REST UCP 2026-04-08](https://ucp.dev/2026-04-08/specification/checkout-rest/)

Nos adaptadores internos, `GET /checkout/:id` consulta a cotação do comprador pelo protocolo correspondente. `POST /checkout/:id/vault` emite um token de identidade criptografado e vinculado à revisão. `POST /checkout/:id/complete` recebe o token, o total aprovado e a confirmação explícita. `GET /orders/:id` consulta um pedido do mesmo comprador e protocolo. Esses endpoints usam o cookie do comprador e os contratos internos do Boopay. O token do cofre contém dados de entrega e identidade. Credenciais de pagamento de ACP e UCP exigem integração própria com o provedor de pagamentos.

A demonstração interna usa os descritores autenticados em `/api/demo/protocols/acp` e `/api/demo/protocols/ucp`. A liberação pública requer os adaptadores versionados, uma identidade de máquina por canal e loja, integração de pagamento compatível e evidência de homologação no canal. Para UCP, o contrato de referência deste piloto é a revisão `2026-04-08`. [Manual ACP](manuais/RB-053.md) · [Manual UCP](manuais/RB-054.md) · [Checkout UCP 2026-04-08](https://developers.google.com/merchant/ucp/implementation/2026-04-08/native-checkout-api)

O catálogo externo UCP tem provisionamento por domínio e loja. O perfil anuncia busca, consulta em lote e detalhe de produtos publicados. Consulte o contrato para configurar uma plataforma autorizada e reproduzir o teste. [Catálogo externo UCP](contratos/ucp-catalogo.md)

A prévia externa UCP permite abrir, consultar e cancelar um rascunho com credenciais próprias de cada plataforma e loja. A abertura recebe IDs de variantes do catálogo publicado. Ela mantém o subtotal separado da cotação final. [Prévia de sessões de checkout](contratos/ucp-catalogo.md#prévia-de-sessões-de-checkout)

Pergunte “Quanto ficou com o frete?” na revisão aberta. O Qwen escolhe a consulta, e o Boopay lê o subtotal e a entrega selecionada sem criar uma nova cotação. O backend verifica a sessão, a validade e o protocolo. Os identificadores e os valores da revisão ficam no Boopay.

Depois de buscar um produto em `/app`, diga “Só os disponíveis de até R$ 150, do mais barato para o mais caro”. O Qwen usa a busca anterior como contexto para interpretar o refinamento. O catálogo aplica os filtros ao preço publicado, em centavos, e mantém os critérios quando o comprador abre mais ofertas.

“Quais são as formas de pagamento?” consulta uma revisão da própria sessão. O chat orienta a selecionar a entrega, seguir pelo cofre ou continuar no site da loja, de acordo com as opções verificadas. As formas atuais são transferência bancária no WooCommerce, pedido com pagamento pendente na Shopify e nota promissória na VTEX, quando habilitadas. A consulta não inicia a cobrança. Aplique a migração `20261124050000_storefront_payment_mode` e recalcule entregas de revisões já abertas para registrar as opções.

“Cancele a revisão da sacola” encerra a cotação ativa e mantém os produtos no chat. O endpoint interno `POST /checkout/:id/cancel` devolve o mesmo cancelamento em uma tentativa repetida. A revisão encerrada perde acesso às operações de frete, cofre e conclusão. O cancelamento é recusado se a tentativa de pedido já foi registrada ou se a revisão já foi encaminhada ao site da loja. Aplique a migração `20261124040000_storefront_checkout_cancellation`.

Para consultar um pedido específico, escreva “Como está meu pedido?” com a **Referência Boopay** exibida na confirmação. O Qwen recebe a pergunta com a referência ocultada. O backend consulta o pedido desta sessão e atualiza o status quando a integração suporta a leitura. Sem referência, “Consultar meus pedidos” lista os pedidos recentes da sessão.

## Checkout externo por opção da loja

As integrações WooCommerce, Shopify e VTEX começam com checkout externo desabilitado. O lojista com permissão de edição pode habilitá-lo em `/shops` depois de verificar a abertura do carrinho na própria loja. O comprador revisa os itens e confirma a saída pelo botão **Continuar no site da loja**. O backend exige a sessão proprietária e revalida publicação, integração, versão, variante, preço e quantidade. A URL usa um destino HTTPS da integração e os IDs e quantidades da revisão. A loja calcula frete e total na etapa externa. [Homologação do checkout VTEX](connectors/vtex.md#oferecer-checkout-no-site-da-loja)

As métricas de 30 dias mostram revisões elegíveis e encaminhamentos gerados, com até um encaminhamento contabilizado por revisão. Um encaminhamento mede a geração do link. Para medir conversão, falta correlacionar o pedido confirmado pela loja com a revisão do comprador.

Os testes locais validam o contrato e a navegação com lojas simuladas. Confirme a abertura e o conteúdo da sacola em cada loja real durante a homologação. [Links do WooCommerce](https://developer.woocommerce.com/docs/best-practices/urls-and-routing/checkout-urls/) · [Links da Shopify](https://shopify.dev/docs/apps/build/checkout/create-cart-permalinks)

## Cotação de entrega na conversa

Configure `BOOPAY_WOO_NATIVE_QUOTE_URLS` com as URLs HTTPS exatas de lojas WooCommerce cuja Store API a equipe homologou. Use somente destinos aprovados pela operação e restrinja a saída da API no ambiente de implantação. O navegador envia CEP, cidade e estado ao Boopay mediante ação explícita do comprador. O conector cria um carrinho dedicado, inclui as variantes e respectivas quantidades, e consulta as tarifas de cada pacote. O comprador escolhe uma opção por pacote. O backend recria o carrinho, verifica se cada tarifa ainda está disponível, aplica a escolha na Store API e lê os totais recalculados. Tokens do carrinho permanecem no backend. O conector recusa redirecionamentos e destinos fora da lista.

O servidor exige a sessão que possui a revisão e verifica oferta, variante, revisão e estoque. Se itens ou subtotal da loja divergirem, a cotação é rejeitada. A tela apresenta frete e total estimados. A escolha de tarifa produz um total estimado. A tokenização, a autorização de pagamento e a confirmação de pedido ficam para as etapas seguintes. O teste local reproduz o [contrato da Store API de carrinho](https://developer.woocommerce.com/docs/apis/store-api/resources-endpoints/cart/) com respostas controladas.

## Lojas fictícias da demonstração

`/demo/lojas` reúne Farmácia Boopay, Restaurante Boopay, Casa Boopay e Pet Shop Boopay. Cada loja tem banner próprio, três ofertas sintéticas com fotografias geradas para a demo, filtro de catálogo, sacola e simulação de pedido sem cobrança. A experiência anterior de chat segue em `/demo/app`.

Esses catálogos são arquivos estáticos exclusivos da demo. Eles não são gravados no banco, nem reutilizados como fallback na busca oficial em `/app`. A publicação oficial continua condicionada à ingestão e à confirmação de dados pelos conectores WooCommerce, Shopify e VTEX. A aprovação em loja real de cada conector continua sendo um critério de liberação.

## Revisão de entrega para confirmação

Ao aplicar as tarifas, o backend gera uma revisão de entrega ligada à revisão da sacola e à mesma sessão de comprador. O registro guarda as tarifas e valores devolvidos pela loja. O contexto do carrinho, incluindo o token da Store API, usa AES-GCM e fica vinculado ao identificador da revisão. A rota de leitura devolve somente valores e opções, e responde 404 para sessões diferentes ou revisões expiradas. O carrinho e os valores precisam ser revalidados na etapa que criar o pedido.

## Pedido WooCommerce por transferência

Após escolher o frete, preencha **Cofre de dados do pedido** na própria conversa. O endpoint `POST /api/storefront/quotes/:id/vault` valida sessão, revisão, total e integração. Ele devolve um token criptografado com AES-GCM com validade de até cinco minutos, limitada pela revisão. O token fica na memória do componente e só abre no servidor para a mesma sessão e sacola. O navegador limpa o formulário após guardar os dados. A confirmação **Confirmo o pedido** envia ao endpoint de pedido o token, a revisão e o valor mostrado. Os dados abertos são usados para enviar o pedido à loja. O cofre atual coleta campos necessários ao WooCommerce por transferência. CPF e credenciais de pagamento exigem os contratos do conector e do provedor que os solicitarem.

A confirmação dentro da conversa está disponível para lojas em `BOOPAY_WOO_NATIVE_ORDER_URLS` que anunciam a transferência bancária (`bacs`) na Store API. Cadastre apenas lojas HTTPS de homologação que já passaram pela validação da cotação e cujo WooCommerce aplica o campo `expected_total` no checkout. A loja recebe o endereço e os dados do pedido depois da confirmação explícita do comprador.

O backend serializa a confirmação por revisão da sacola, confere os itens, as tarifas selecionadas, o subtotal e o total, e encaminha o total confirmado à Store API. Se a resposta após o envio for inconclusiva, guarda o estado de reconciliação e impede um segundo envio para a mesma revisão. A loja calcula os detalhes da cobrança e o pedido aceito por transferência fica com pagamento pendente.

Contrato de referência: [WooCommerce Store API Checkout](https://developer.woocommerce.com/docs/apis/store-api/resources-endpoints/checkout/).

## Consulta do pedido WooCommerce

Aplique a migração `20261122190000_storefront_order_status` e instale o plugin atualizado na loja de homologação. Depois de confirmar o pedido no Boopay, altere o status no WooCommerce, execute as ações pendentes do grupo `boopay` e clique em **Atualizar status** na mesma conversa. A consulta requer a sessão proprietária e vale até sete dias após a criação do pedido.

Com a migração `20261122193000_buyer_order_history` aplicada, **Consultar seus pedidos** recupera em `/app` até 20 pedidos recentes do mesmo navegador, inclusive depois de recarregar a página. A lista mostra a loja, a referência e o status do pedido.

O plugin lê a referência enviada no checkout e relata o status do pedido e a confirmação de pagamento por uma requisição assinada. Eventos duplicados ou atrasados preservam o estado mais recente. Aplique a migração `20261123193000_storefront_order_reconciliation` e atualize o plugin para conciliar respostas inconclusivas de novas tentativas. Se a loja aceitou a compra, o evento assinado pode recuperar o ID usando a prova da tentativa e o total confirmado, sem repetir a criação. O botão **Atualizar status** e a consulta de pedidos exibem o resultado após o processamento da fila. Se a loja não fornecer um evento elegível, a compra continua pendente de verificação. Com a extensão WooCommerce Shipment Tracking, o plugin atualizado transmite o código e a transportadora da entrega. A etapa da transportadora continua dependendo de informação do conector. [Contrato dos eventos](contratos/plugin-v1.md)

## Verificação antes de liberar uma loja

| Verifique | Evidência esperada |
| --- | --- |
| Acesso aos portais | Login pelo provedor configurado em `/admin` com MFA e em `/shops` com vínculo à loja. Use duas contas para confirmar os escopos. |
| Descoberta e atendimento | SKU conhecido retorna a oferta correta. Se o SKU existir em duas lojas, confira dois vendedores, preços e respostas de playbook independentes. |
| Entrega e confirmação | O endereço informado devolve a tarifa da loja. Alterar preço, estoque, quantidade ou destino exige revisar a cotação. |
| Pagamento e pós-compra | O pedido aparece no Boopay e na loja com a mesma referência. Confirme pelo provedor o pagamento, o status, a repetição de evento, a situação inconclusiva e o caminho de suporte. |
| Compra encaminhada | Habilite por integração e abra o carrinho no domínio cadastrado. Repetir o encaminhamento da mesma revisão deve acrescentar apenas uma ocorrência à métrica. |
| Desconexão | Revogue a conexão na plataforma e no Boopay. Ofertas devem sair da busca e compras novas devem ser bloqueadas. |

Em homologação, registre o commit, integração, moeda, referências de cotação e pedido, estado retornado pela plataforma e resultado do teste. Use dados sintéticos e exclua credenciais e dados pessoais das evidências. Rode a regressão e os gates descritos no [README](../README.md) antes dos testes com contas reais.
