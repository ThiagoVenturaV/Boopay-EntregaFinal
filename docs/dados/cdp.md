# Contrato do CDP

## Identidade canônica

O perfil canônico é identificado por `(tenantId, profileId)`. Cada conversa começa como uma sessão independente; o perfil passa a reunir sessões somente após um vínculo com prova de identidade. Nome, e-mail, telefone, IP, sessão de vitrine e semelhança probabilística não são chaves de resolução. Contato coletado durante o checkout é atributo com linhagem, não prova de identidade.

Identificadores externos são armazenados como HMAC de `(tenant, provedor, subject)` e vinculados a um perfil. A chave HMAC é derivada da chave local `CREDENTIAL_KEY`; o subject bruto e o token de uso único não são persistidos. A mesma combinação de provedor/subject em outra loja tem outro escopo e não encontra o vínculo.

Uma colisão com identificador já vinculado a outro perfil não combina dois perfis com identificadores atestados: a API responde conflito. Ao vincular uma sessão sem identificadores, os consentimentos de analytics e marketing são intersectados; o vínculo não aumenta permissões. Desvincular cria novo perfil sem consentimento e remove da projeção os eventos daquela conversa.

## Fontes, propriedade e conflito

| Dado | Fonte de verdade | Regra |
| --- | --- | --- |
| Identificador verificado | Provedor autenticado atestado por operador writer | Identificador do provedor é imutável; não é derivado de contato informado. |
| Nome, e-mail e telefone | Evento consentido de vitrine, chat ou checkout | Atualização pelo evento mais recente; em empate temporal, checkout vence chat, que vence vitrine; `eventId` desempata. O retorno inclui origem, id do evento e data. |
| Consentimento | Registro do perfil e trilha de auditoria | Estado por finalidade (`profiling`, `analytics`, `marketing`); mudança incrementa versão e revoga a projeção da versão anterior. |
| Eventos | Ledger CDP | Chave idempotente `(tenantId, eventId)`; payload repetido é duplicata e payload divergente é conflito. Eventos fora de 90 dias ou no futuro são recusados. |
| Pedidos | `ChatOrder` | Histórico da loja é projetado apenas com profiling consentido, para pedidos pagos, não cancelados e dentro da janela de exibição. O ledger financeiro não é apagado pelo CDP. |

O ledger de eventos conserva `source`, `kind`, `eventId`, `occurredAt`, `receivedAt`, versão do consentimento e validade. Valores de contato só são projetados com consentimento de perfil. A receipt de idempotência armazena hash HMAC e é mantida como tombstone para impedir reprocessamento; não contém payload de contato.

## Prova, finalidade e privacidade

Rotas de ingestão e vínculo ficam sob credencial de operador por loja. Um writer só deve emitir uma prova após confirmar identidade na sessão autenticada da fonte. A prova é opaca, de uso único, dura cinco minutos e fica vinculada à loja e à conversa. Provas, sujeitos e referências de evidência não são aceitos como texto de nome/e-mail/telefone.

**Limite de integração:** este repositório não implementa login, OTP nem adaptador a um provedor de identidade do comprador. A rota de emissão é uma atestação administrativa auditada, não uma verificação autônoma de posse. O consumidor da API precisa ligar a emissão ao resultado verificado pelo provedor; sem essa integração, não habilite vínculos cross-device.

Consentimento guarda finalidade, versão da política e referência de evidência pseudonimizada na trilha. A observação da jornada exige token aleatório de 256 bits, retornado pela rota de consentimento, e só aceita eventos enquanto o hash do token estiver ativo. Telemetria automática grava apenas metadados; não captura texto da conversa, URL, endereço ou pagamento.

O perfil não projeta eventos além de 90 dias. Revogação invalida os tokens de observação e apaga eventos da versão anterior. Exclusão remove atributos do perfil, provas, identificadores e dados não financeiros relacionados; limpa endereço, CEP e token de pagamento de sessões de checkout, redige `ChatOrder.addressJson` e limpa o e-mail local de tentativas Stripe ligadas. Mantém identificadores, valores, itens, status e demais campos do ledger financeiro para reconciliação e obrigações legais; a política legal de retenção do ledger permanece responsabilidade operacional do lojista. A exclusão local não apaga dados que o provedor de pagamento retenha em seus próprios sistemas.

Eventos CDP vencem após 90 dias e provas após cinco minutos. A rota de retenção remove eventos e provas expirados quando chamada; este repositório não agenda essa chamada automaticamente. Receipts anti-replay, tombstones de exclusão e auditoria mínima não têm expiração automática implementada, pois impedem reingestão e preservam a trilha da solicitação. O responsável operacional deve definir e executar uma política de retenção para esses registros antes de produção.

## Rotas

As rotas de operador abaixo são escopadas pelo merchant autenticado. `reader` pode consultar; `writer` pode gravar.

| Método e rota | Finalidade |
| --- | --- |
| `POST /v1/operator/stores/:merchantId/cdp/profiles/:conversationId/consent` | Registrar/revogar finalidades e retornar token de observação. |
| `POST /v1/operator/stores/:merchantId/cdp/proofs` | Atestar prova externa verificada e emitir token de uso único. |
| `POST /v1/operator/stores/:merchantId/cdp/profiles/:conversationId/link` | Consumir a prova e vincular sessão/dispositivo. |
| `POST /v1/operator/stores/:merchantId/cdp/profiles/:conversationId/unlink` | Desvincular a sessão e apagar sua projeção de eventos. |
| `POST /v1/operator/stores/:merchantId/cdp/events` | Ingerir evento com origem, idempotência e linhagem. |
| `GET /v1/operator/stores/:merchantId/cdp/profiles/:conversationId` | Consultar perfil canônico e timeline. |
| `GET /v1/operator/stores/:merchantId/cdp/profiles/:conversationId/audit` | Consultar ações auditadas da sessão. |
| `POST /v1/operator/stores/:merchantId/cdp/profiles/:conversationId/erase` | Apagar a projeção do perfil e revogar sessões vinculadas. |
| `POST /v1/operator/stores/:merchantId/cdp/retention` | Remover eventos/provas expirados da loja. |

O comprador pode registrar escolhas explícitas na conversa atual por `POST /api/conversations/:conversationId/consent`. Essa rota não exige credencial de operador e usa o ID da conversa como identificador de sessão; ele não é uma credencial de conta nem comprova identidade. Não exponha esse ID em links públicos ou logs. A integração de identidade do comprador continua necessária para conta e continuidade cross-device.

A tela demo apresenta opções independentes de perfil/personalização, análise e marketing personalizado. O backend observa consultas de catálogo, conversas e abertura de checkout somente quando recebem o token de sessão autorizado emitido após consentimento de perfil ou análise. A consulta de perfil 360 agrega pedidos e timeline apenas para os perfis/sessões do tenant autenticado.

Os eventos legados do plugin em `/v1/events` ainda usam `session_hash` sem um vínculo comprovado com conversa ou cliente; não são associados automaticamente ao CDP. Um adaptador só deve enviá-los à rota de eventos do CDP depois de estabelecer a associação autorizada. Até a integração desse adaptador e de um provedor de identidade, não há continuidade automática entre telemetria legada e dispositivos.
