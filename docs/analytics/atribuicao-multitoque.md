# Rastreamento Avançado e Atribuição Multitoque

## Contexto e Decisão
- Incluído no compromisso de entrega de 04/11/2026 por decisão de Thiago em 14/10, deixando de ser apenas especificação futura.
- Integra a captura de touchpoints (UTM, canal, sessão, dispositivo e visitante correlacionado) às conversões da jornada de compra e aos agregados do dashboard do Boopay.

## Modelos Suportados
- first_touch: 100% do crédito para o primeiro ponto de contato dentro da janela de lookback.
- last_touch: 100% do crédito para o último ponto de contato antes da conversão.
- linear: distribuição igualitária entre todos os touchpoints válidos da jornada.
- time_decay: ponderação exponencial por meia-vida configurável (padrão 72h), priorizando interações próximas ao checkout.

## Regras de Integridade
- Deduplicação determinística por chave composta (storeId + eventId).
- Isolamento estrito por storeId e visitorId.
- Alocação exata de centavos (largest remainder method) garantindo que a soma dos créditos corresponda integralmente ao valor da conversão.
