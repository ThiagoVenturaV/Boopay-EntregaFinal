import { OrderStatus, type Order } from './order-status';
import styles from './storefront.module.css';

export type HistoryOrder = Order & { seller: string };

export function OrderHistory({ orders }: { orders: HistoryOrder[] }) {
  return (
    <section className={styles.orderHistory} aria-label="Seus pedidos">
      {orders.length === 0 ? <p role="status">Nenhum pedido dos últimos sete dias nesta sessão.</p> : (
        <ul className={styles.orderList} aria-label="Pedidos recentes">
          {orders.map(order => (
            <li key={order.id}>
              <h2>{order.seller}</h2>
              <OrderStatus order={order} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
