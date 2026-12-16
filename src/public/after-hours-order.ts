import { publicApi } from './api';

export interface AfterHoursReceipt {
  reference: string;
  status: 'PENDING_SHOP_CONFIRMATION' | 'SHOP_CONFIRMED';
  paymentTaken: false;
  stockReserved: false;
}

export function requestAfterHoursOrder(slug: string, cart: {
  requestId: string;
  customerName: string;
  customerPhone: string;
  fulfillmentMethod?: 'PICKUP' | 'DELIVERY';
  deliveryAddress?: string;
  lines: Array<{ productId: string; variantId?: string; quantity: number }>;
}, cloudBase: string) {
  // The caller generates and retains the request ID for retries of the same basket.
  return publicApi<AfterHoursReceipt>(`/storefront-requests/${encodeURIComponent(slug)}`, {
    method: 'POST', body: JSON.stringify(cart), cache: 'no-store',
  }, cloudBase);
}

export function checkAfterHoursOrder(reference: string, cloudBase: string) {
  return publicApi<AfterHoursReceipt>(`/storefront-requests/status/${encodeURIComponent(reference)}`, { cache: 'no-store' }, cloudBase);
}
