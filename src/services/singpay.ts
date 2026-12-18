export * from './payment';
export {
  initiatePayment as initiateSingPay,
  pollPaymentStatus as pollSingPayStatus,
} from './payment';
export type {
  PaymentInitiateParams as SingPayInitiateParams,
  PaymentInitiateResult as SingPayInitiateResult,
  PaymentStatusResult as SingPayStatusResult,
} from './payment';
