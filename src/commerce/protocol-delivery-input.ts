import type { CheckoutProtocol } from './protocol-version';

export type CheckoutDestination = { postcode: string; city?: string; state?: string };
export type CheckoutRate = { packageId: number; rateId: string };

export function protocolDeliveryRequest(protocol: CheckoutProtocol, destination: CheckoutDestination,
  selections?: CheckoutRate[], deliveryDraftId?: string) {
  const { postcode, city, state } = destination;
  const checkout = protocol === 'acp' ? {
    fulfillment_details: { address: { country: 'BR', postal_code: postcode, city, state } },
    selected_fulfillment_options: selections?.map(({ packageId, rateId }) => ({
      type: 'shipping', shipping: { option_id: packageId + ':' + rateId }
    }))
  } : {
    fulfillment: { methods: [{
      type: 'shipping', selected_destination_id: 'destination',
      destinations: [{ id: 'destination', address_country: 'BR', postal_code: postcode,
        address_locality: city, address_region: state }],
      groups: selections?.map(({ packageId, rateId }) => ({ id: String(packageId), selected_option_id: rateId }))
    }] }
  };
  return { checkout, deliveryDraftId };
}
