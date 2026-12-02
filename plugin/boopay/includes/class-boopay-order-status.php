<?php
defined('ABSPATH') || exit;

final class Boopay_Order_Status {
    private const PROOF_META = '_boopay_order_proof';
    private const TRACKING_META = '_wc_shipment_tracking_items';

    public static function hooks(): void {
        add_action('woocommerce_store_api_checkout_update_order_from_request', [self::class, 'save_proof'], 10, 2);
        add_action('woocommerce_order_status_changed', [self::class, 'report'], 10);
        add_action('woocommerce_payment_complete', [self::class, 'report'], 10);
        add_action('added_order_meta', [self::class, 'tracking_changed'], 10, 4);
        add_action('updated_order_meta', [self::class, 'tracking_changed'], 10, 4);
        add_action('deleted_order_meta', [self::class, 'tracking_deleted'], 10, 3);
    }

    public static function save_proof(WC_Order $order, WP_REST_Request $request): void {
        if ($request->get_method() !== 'POST' || $order->get_payment_method() !== 'bacs'
            || !Boopay_Plugin::credentials()) return;
        $proof = (string) $request->get_header('x-boopay-order-proof');
        if (!preg_match('/^[a-f0-9]{64}$/D', $proof)) return;
        if (!preg_match('/^Referência Boopay ([0-9a-f-]{36})$/D', $order->get_customer_note(), $matches)) return;
        if (!wp_is_uuid($matches[1], 4)) return;
        $order->update_meta_data(self::PROOF_META, ['reference' => $matches[1], 'proof' => $proof]);
    }

    public static function tracking_changed(int $meta_id, int $order_id, string $key, $items): void {
        if ($key === self::TRACKING_META && is_array($items)) self::report($order_id, $items);
    }

    public static function tracking_deleted(int $meta_id, int $order_id, string $key): void {
        if ($key === self::TRACKING_META) self::report($order_id, []);
    }

    public static function report(int $order_id, ?array $tracking = null): void {
        if (!Boopay_Plugin::credentials() || !function_exists('as_enqueue_async_action')) return;
        $order = wc_get_order($order_id);
        if (!$order instanceof WC_Order || $order->get_payment_method() !== 'bacs') return;
        if (!preg_match('/^Referência Boopay ([0-9a-f-]{36})$/D', $order->get_customer_note(), $matches)) return;
        if (!wp_is_uuid($matches[1], 4)) return;
        $status = $order->get_status();
        if (!in_array($status, ['pending', 'on-hold', 'processing', 'completed', 'cancelled', 'failed', 'refunded'], true)) return;

        $time = new DateTimeImmutable('now', new DateTimeZone('UTC'));
        $payload = [
            'version' => 1,
            'reference' => $matches[1],
            'order_id' => $order_id,
            'status' => $status,
            'paid' => $order->get_date_paid() !== null,
            'occurred_at' => $time->format('Y-m-d\\TH:i:s.v\\Z'),
        ];
        $tracking = $tracking ?? $order->get_meta(self::TRACKING_META);
        if (is_array($tracking)) $payload['tracking'] = self::tracking_codes($tracking);
        $saved = $order->get_meta(self::PROOF_META);
        $total = (string) $order->get_total();
        if (is_array($saved) && ($saved['reference'] ?? null) === $matches[1]
            && preg_match('/^[a-f0-9]{64}$/D', $saved['proof'] ?? '')
            && $order->get_currency() === 'BRL' && preg_match('/^\d{1,14}(?:\.\d{1,2})?$/D', $total)) {
            $payload['version'] = 2;
            $payload['proof'] = $saved['proof'];
            $payload['total'] = $total;
            $payload['currency'] = 'BRL';
        }
        Boopay_Catalog::enqueue('/v1/storefront/order-status', $payload);
    }

    private static function tracking_codes(array $items): array {
        $codes = [];
        foreach ($items as $item) {
            if (!is_array($item) || !is_string($item['tracking_number'] ?? null)) continue;
            $number = trim(sanitize_text_field($item['tracking_number']));
            if ($number === '' || strlen($number) > 100) continue;
            $carrier = ($item['custom_tracking_provider'] ?? '') ?: ($item['tracking_provider'] ?? '');
            $company = is_string($carrier) ? trim(sanitize_text_field($carrier)) : '';
            $codes[] = ['number' => $number, 'company' => $company !== '' && strlen($company) <= 100 ? $company : null];
            if (count($codes) === 20) break;
        }
        return $codes;
    }
}
