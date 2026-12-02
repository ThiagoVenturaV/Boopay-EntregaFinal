import { z } from 'zod';

const postcode = z.string().regex(/^\d{5}-?\d{3}$/);
export const shippingSelection = z.object({
  packageId: z.number().int().min(0).max(2_147_483_647),
  rateId: z.string().min(1).max(200)
}).strict();

export const storefrontDeliveryInput = z.object({
  postcode,
  state: z.enum(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
    'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  selections: z.array(shippingSelection).min(1).max(20).optional(),
  deliveryDraftId: z.string().uuid().optional()
}).strict();
