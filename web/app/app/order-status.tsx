import type { OrderDeliveryTracking } from '../../../src/commerce/storefront-wire';

export type Order = { id: string; state: string; storeOrderId: number | null; storeOrderName?: string;
  paid: boolean; statusStale?: boolean; deliveryTracking?: OrderDeliveryTracking };

const statusLabels: Record<string, string> = {
  awaiting_bank_transfer: 'Recebido pela loja.',
  awaiting_store_payment: 'Recebido pela loja.',
  processing: 'Em processamento.',
  completed: 'Finalizado pela loja.',
  invoiced: 'Faturado pela loja.',
  cancelled: 'Cancelado pela loja.',
  partially_cancelled: 'Cancelado em parte pela loja.',
  failed: 'A loja informou uma falha no pedido.',
  refunded: 'A loja informou o reembolso.'
};

const deliveryLabels: Record<string, string> = {
  CONFIRMED: 'Preparando envio',
  CARRIER_PICKED_UP: 'Coletado pela transportadora',
  IN_TRANSIT: 'Em trânsito',
  OUT_FOR_DELIVERY: 'Saiu para entrega',
  DELIVERED: 'Entregue',
  DELAYED: 'Entrega atrasada',
  ATTEMPTED_DELIVERY: 'Houve uma tentativa de entrega',
  NOT_DELIVERED: 'Entrega não realizada',
  READY_FOR_PICKUP: 'Disponível para retirada',
  PICKED_UP: 'Retirado'
};

export function OrderStatus({ order, paymentLabel }: { order: Order; paymentLabel?: string }) {
  const reference = order.storeOrderName ?? order.storeOrderId;
  return (
    <>
      {reference
        ? <p>Pedido {reference}. {statusLabels[order.state]}</p>
        : order.state === 'review_changed' ? <p>A loja alterou as condições. Revise a sacola para continuar.</p>
        : <p>A confirmação da loja está pendente. Aguarde a verificação antes de iniciar outro pedido.</p>}
      {(order.state === 'awaiting_bank_transfer' || order.state === 'awaiting_store_payment' ||
        order.state === 'processing' || order.state === 'completed' || order.state === 'invoiced') &&
        <p>{order.paid ? 'Pagamento confirmado pela loja.'
          : paymentLabel ? `Pagamento via ${paymentLabel} aguardando confirmação da loja.`
          : order.storeOrderName ? 'Pagamento pendente na loja.' : 'Confirmação da transferência pendente.'}</p>}
      <p>Referência Boopay {order.id}</p>
      {Boolean(order.deliveryTracking?.length) && (
        <ul aria-label="Rastreamento de entrega">
          {order.deliveryTracking?.map(({ status, codes }, index) => (
            <li key={index}>
              <p>Entrega {index + 1} · {(status && deliveryLabels[status]) || 'Aguardando atualização da transportadora'}</p>
              {codes.map(({ number, company }, codeIndex) => (
                <p key={codeIndex}>{company ? company + ' · ' : ''}Código de rastreio {number}</p>
              ))}
            </li>
          ))}
        </ul>
      )}
      {order.statusStale && <p>A loja não respondeu agora. Exibindo a última atualização disponível.</p>}
    </>
  );
}
