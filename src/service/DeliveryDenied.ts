export const DELIVERY_DENIED_HINT = 'Ask this contact to allow delivery: open their profile and request permission to send, then retry after approval.';

export class DeliveryDeniedError extends Error {
  constructor() { super(DELIVERY_DENIED_HINT); }
}
