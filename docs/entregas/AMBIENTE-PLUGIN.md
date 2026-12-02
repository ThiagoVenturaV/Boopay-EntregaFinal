# Ambiente reproduzível e pacote — RB-003/004/021

Autoria: Thiago Ventura. Implementação dos cards feita na branch de entrega, preservando responsáveis originais para revisão. Revisão humana/reprodução por outra pessoa pendentes.

## Backend e loja de desenvolvimento

Use Node 22, PHP 8.3.37 ou um patch posterior da série 8.3, PowerShell 7 e acesso aos downloads oficiais WordPress. Habilite curl, openssl, mbstring, pdo_sqlite, sqlite3, zip e fileinfo. A matriz usa WordPress 6.8.3, WooCommerce 10.2.2 e SQLite Database Integration 3.1.0 como versões fixas de teste.

### Patches do PHP na hospedagem

O plugin roda no PHP que atende o WordPress. As versões de QA registradas em PHP 8.3.35 antecedem as correções das falhas críticas CVE-2026-109618 e CVE-2026-109619 em 8.3.36. Para incluir também a atualização de 19/11/2026, use pelo menos 8.3.37, 8.4.28 ou 8.5.13 na série correspondente. Para pacotes com backports, confirme as correções no boletim da distribuição ou hospedagem. [Avisos oficiais de outubro e novembro](https://www.php.net/archive/2026.php) · [Changelog do PHP](https://www.php.net/ChangeLog-8.php)

Em cada loja, confira a versão em **Ferramentas → Saúde do site → Informação → Servidor**, pois o PHP do terminal pode ser diferente do PHP que atende o site. Confirme também o pacote usado por cron e WP-CLI se executarem a fila. Após migrar ou atualizar o runtime, confira ativação do plugin, WooCommerce, fila, sincronização de catálogo e envio de eventos. [Séries com suporte](https://www.php.net/supported-versions.php)

A execução da CI do PR #187 com SQLite registrou PHP 8.3.37 e aprovou 44 verificações. Os jobs do repositório agora solicitam a atualização do PHP 8.3 e falham antes dos testes se o patch estiver abaixo de 8.3.37. A CI verifica o runtime de teste. A versão usada por cada loja depende da hospedagem. [Log da execução](https://github.com/KeyCoreSH/Boopay/actions/runs/44675177517/job/136085191211)

Para ativar o alerta, aplique a migração `20261120120000_integration_php_status`, publique a API e atualize o plugin nas lojas conectadas. Em **WooCommerce → BooPay**, use **Atualizar diagnóstico** para conferir imediatamente o estado. As consultas seguintes dependem de o WP-Cron da loja executar. Os avisos ficam na administração do WordPress e na área autenticada do operador da loja no Boopay.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run db:generate
# PHP deve estar no PATH; ou use o caminho absoluto do seu PHP:
$env:PHP_BINARY = 'C:\caminho\php.exe'
# PHP já configurado com extensões: não precisa BOOPAY_QA_PHP_INI.
# Caso use um ini específico, informe seu caminho absoluto:
# $env:BOOPAY_QA_PHP_INI = 'C:\caminho\php.ini'
./scripts/setup-wordpress-qa.ps1
$env:BOOPAY_QA_ROOT = (Resolve-Path '.test-artifacts/wordpress-qa').Path
npm run package:plugin
npm run qa:wordpress
```

O setup baixa ZIPs oficiais com SHA256 fixos, gera apenas salts/credenciais sintéticos locais e uma CA temporária. O runner cria novo banco WordPress e novo banco API por execução; não usa nem apaga banco compartilhado. API escuta somente 127.0.0.1:3334 e proxy TLS 127.0.0.1:8443; portas precisam estar livres. A origem api.boopay.localtest.me resolve loopback. A CA é fornecida somente às requisições HTTP do teste; verificação TLS permanece ativa e nenhum certificado é instalado no sistema. Não levar filtros/CA/scripts QA para hospedagem.

A loja sintética usa URL lógica https://store.example e é exercitada por PHP CLI/runner, com transporte HTTPS real até a API. Este comando é teste automatizado; não abre uma loja pública nem substitui o ensaio visual do time. Copia ZIP para diretório de plugins, usa activate_plugin, WC CRUD, runner Action Scheduler e consulta dados reais da API. No fim desconecta/desinstala e testa guarda sem WooCommerce em outro processo. Diagnóstico inclui timeout real e falhas HTTP injetadas explicitamente.

## Backend para uso pelo time

O backend usa PostgreSQL para o catálogo, as integrações e os pedidos. Siga o [setup local do repositório](../../README.md#como-executar). O SQLite desta matriz atende apenas o WordPress de teste. Em homologação, coloque um proxy HTTPS com certificado válido diante da API, emita o código de conexão para a URL HTTPS exata da loja e informe o código temporário no plugin. [Contrato do plugin](../contratos/plugin-v1.md)

## Instalação do ZIP pelo revisor

1. Baixar artefato `boopay-plugin-0.1.0` no workflow do PR e conferir SHA256 contra `boopay-0.1.0.manifest.json`.
2. Em loja descartável com HTTPS válido e WooCommerce ativo, instalar ZIP em Plugins → Adicionar → Enviar plugin. Não instalar scripts/tests/node_modules.
3. Operador adiciona ao wp-config.php: `define('BOOPAY_ALLOWED_API_ORIGINS', ['https://api.sua-organizacao.com']);` com origem real autorizada, sem caminho/query.
4. Abrir WooCommerce → BooPay, preencher origem e código fornecido pelo operador. Conectar, sincronizar/retomar, consultar diagnóstico.
5. Criar simples e variável com preços e URLs HTTPS; alterar preço/estoque, remover variação/produto; conferir dados recebidos/contagem. Ativar tracking somente para ensaiar consentimento com dados sintéticos.
6. Conferir ações agendadas/logs, falha controlada/retry e desconexão. Registrar versões, commit/ZIP, passos e resultado no [modelo](./MODELO.md); pedir revisão por PR.

## Pacote e limitações

`npm run package:plugin` gera um ZIP determinístico com os arquivos de distribuição do plugin. O manifesto lista os arquivos, o tamanho, a versão e o SHA256. O workflow do PR publica o ZIP e o manifesto por 14 dias. Baixe ambos antes da expiração para arquivar a entrega.

Navegação visual do consentimento/produto/carrinho e ações administrativas foram exercitadas no [Chrome](../evidencias/BROWSER/README.md). Para reproduzir, `npm run qa:browser` inicia ambiente novo só em localhost; a senha sintética fica fora do docroot/Git. A CI contém jobs separados SQLite e MySQL 8.4, com artefatos `wordpress-qa-sqlite` e `wordpress-qa-mysql`; consultar seus resultados. O perfil MySQL exige mysqli, `BOOPAY_QA_DB=mysql`, as variáveis BOOPAY_QA_MYSQL_HOST/USER/PASSWORD e BOOPAY_QA_ROOT novo. O runner cria somente banco `boopay_qa_<timestamp>` num servidor descartável; nunca apontar para produção.

Hospedagem e reprodução por outro integrante continuam pendentes. HPOS é habilitado na QA e plugin não acessa pedidos; não comprova checkout/pagamento. Política de retenção de dados/recibos do backend precisa ser acordada antes de operação real. [Resultados locais executados](../evidencias/WORDPRESS/results.json).

Fontes oficiais: [WordPress 6.8.3](https://wordpress.org/download/releases/), [SQLite Integration](https://wordpress.org/plugins/sqlite-database-integration/), [WooCommerce](https://wordpress.org/plugins/woocommerce/).
