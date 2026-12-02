import { z } from 'zod';

export const orderTrackingCode = z.object({
  number: z.string().trim().min(1).max(100),
  company: z.string().trim().min(1).max(100).nullable()
}).strict();

export const orderDeliveryTracking = z.array(z.object({
  status: z.string().regex(/^[A-Z_]{1,40}$/).nullable(),
  codes: z.array(orderTrackingCode).max(10)
})).max(20);

export type { OrderDeliveryTracking } from './storefront-wire';
