import { createBachsPaymentProvider } from "./bachs";
import { createFakePaymentProvider } from "./fake";
import type { PaymentProvider } from "./provider";

export type PaymentProviderName = "fake" | "bachs";

export function getPaymentProviderName(): PaymentProviderName {
  const configured = process.env.PAYMENT_PROVIDER?.trim().toLowerCase();
  if (configured === "fake" || configured === "bachs") return configured;
  return process.env.NODE_ENV === "production" ? "bachs" : "fake";
}

export function getPaymentProvider(): PaymentProvider {
  const name = getPaymentProviderName();
  if (name === "fake") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("The fake payment provider is not allowed in production.");
    }
    return createFakePaymentProvider();
  }
  return createBachsPaymentProvider();
}

export type {
  CheckoutRequest,
  CheckoutSession,
  PaymentEvent,
  PaymentProvider,
  RefundRequest,
  RefundResult,
  WebhookVerification,
} from "./provider";
export { ProviderNotConfirmedError } from "./provider";
