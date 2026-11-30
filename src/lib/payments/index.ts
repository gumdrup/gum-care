import { createFakePaymentProvider } from "./fake";
import { createFlutterwavePaymentProvider } from "./flutterwave";
import type { PaymentProvider } from "./provider";

export type PaymentProviderName = "fake" | "flutterwave";

export function getPaymentProviderName(): PaymentProviderName {
  const configured = process.env.PAYMENT_PROVIDER?.trim().toLowerCase();
  if (configured === "fake" || configured === "flutterwave") return configured;
  return process.env.NODE_ENV === "production" ? "flutterwave" : "fake";
}

/** The provider is selected behind this interface so it can be swapped later. */
export function getPaymentProvider(): PaymentProvider {
  const name = getPaymentProviderName();
  if (name === "fake") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("The fake payment provider is not allowed in production.");
    }
    return createFakePaymentProvider();
  }
  return createFlutterwavePaymentProvider();
}

export type {
  BankOption,
  InitializePaymentRequest,
  InitializePaymentResult,
  PaymentEvent,
  PaymentProvider,
  PaymentSplit,
  RefundRequest,
  RefundResult,
  WebhookVerification,
} from "./provider";
export { ProviderNotConfiguredError, ProviderRequestError } from "./provider";
