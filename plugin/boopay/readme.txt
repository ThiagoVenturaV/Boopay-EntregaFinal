=== BooPay — Integração WooCommerce ===
Requires at least: 6.8
Requires PHP: 8.3
Stable tag: 0.1.0
License: GPL-2.0-or-later

Sincroniza o catálogo WooCommerce com a API BooPay e, opcionalmente, envia eventos da vitrine após consentimento.

== Requisitos ==
* WordPress 6.8 ou superior e PHP 8.3 ou superior, com os patches de segurança do fornecedor. A referência oficial de 19/11/2026 é PHP 8.3.37, 8.4.28 ou 8.5.13 na série correspondente.
* WooCommerce 10.2 ou superior e Action Scheduler (incluído no WooCommerce).
* HTTPS válido na loja e na API; a hospedagem deve permitir conexões HTTPS de saída.
* Um operador BooPay que provisionará a loja e emitirá o código temporário de conexão.

== Instalação ==
1. Faça a instalação inicial em uma loja de teste ou staging e confirme que WooCommerce está ativo.
2. Peça ao operador a origem HTTPS da API. Antes de ativar o plugin, adicione-a ao `wp-config.php`:
   `define('BOOPAY_ALLOWED_API_ORIGINS', ['https://api.sua-organizacao.com']);`
   Use a origem exata, sem caminho ou parâmetros. Se a constante já existir, atualize a lista em vez de declará-la novamente.
3. No painel WordPress, acesse **Plugins > Adicionar novo > Enviar plugin**, envie `boopay-0.1.0.zip`, instale e ative.
4. Acesse **WooCommerce > BooPay**. Informe a URL base autorizada da API e o código de conexão fornecido pelo operador; clique **Conectar**. O código é de uso único, vale cinco minutos e não é o token administrativo da API.
5. Após a conexão, clique **Sincronizar / retomar catálogo**. Use **Atualizar diagnóstico** e confira **WooCommerce > Status > Ações agendadas**, grupo `boopay`, para acompanhar a fila.
6. Eventos da vitrine ficam desligados por padrão. Ao habilitá-los, o plugin exibe controles próprios para permitir ou recusar a coleta e para revogar o consentimento.

== Limites e recuperação ==
Somente produtos simples/variáveis publicados com preço suportado são sincronizados. O limite é 20 produtos por página, 100 variações e 20 imagens por produto. Falhas temporárias tentam até 5 vezes (30/60/120/240 s); falhas permanentes ficam disponíveis para correção e repetição manual. Sem tráfego na loja, configure o cron/CLI da hospedagem para executar o runner do Action Scheduler.
**Desconectar** tenta revogar a integração remotamente e apaga as credenciais locais e a fila. Se a API estiver indisponível, solicite ao operador a revogação remota. Desativar também tenta desconectar; faça isso apenas se desejar interromper a integração. Antes de desinstalar, desconecte para revogar a credencial remota: a desinstalação remove apenas configurações, fila e revisões locais. A retenção dos dados já recebidos pela API é responsabilidade do operador.

== Solução de problemas ==
* **Origem da API não autorizada:** confirme com o operador que `BOOPAY_ALLOWED_API_ORIGINS` contém exatamente a origem HTTPS informada na tela, sem caminho nem parâmetros.
* **A loja precisa usar HTTPS:** configure HTTPS com certificado válido na loja antes de conectar. Não desative a validação TLS.
* **Código inválido, usado ou expirado:** solicite outro código ao operador e conecte uma única vez dentro dos cinco minutos. Se a API falhar durante a tentativa, solicite um novo código antes de tentar novamente.
* **API indisponível ou envios pendentes:** verifique DNS, certificado TLS, firewall e conexões HTTPS de saída da hospedagem. Consulte o diagnóstico BooPay e as Ações agendadas; corrija a causa antes de clicar **Repetir trabalhos com falha**.
* **É necessário reconectar:** solicite um novo código ao operador e refaça o pareamento.

== Privacidade ==
O catálogo sincronizado contém nome, SKU, preço, estoque, URL, imagens e variações dos produtos. Eventos opcionais exigem consentimento e enviam um identificador pseudônimo de sessão e, quando aplicável, o ID do produto; não incluem email, endereço, dados de pedidos ou pagamento. Checkout e pagamentos não fazem parte desta versão.

== Changelog ==
= 0.1.0 =
Contrato v1, pareamento, catálogo paginado/incremental, idempotência, fila, eventos opcionais, diagnóstico e guia de instalação revisado.
