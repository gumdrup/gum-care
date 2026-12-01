import { createFakePaymentProvider } from "./fake";
import { createFlutterwavePaymentProvider } from "./flutterwave";
import { createPaystackPaymentProvider } from "./paystack";
import type { PaymentProvider } from "./provider";

export type PaymentProviderName = "fake" | "flutterwave" | "paystack";

/** `PAYMENT_PROVIDER` picks one; production defaults to Paystack (fee capped at ₦2,000). */
export function getPaymentProviderName(): PaymentProviderName {
  const configured = process.env.PAYMENT_PROVIDER?.trim().toLowerCase();
  if (configured === "fake" || configured === "flutterwave" || configured === "paystack") return configured;
  return process.env.NODE_ENV === "production" ? "paystack" : "fake";
}

/**
 * Whether a store's subaccount code belongs to the given provider: Paystack codes start
 * ACCT_, Flutterwave codes RS_. The fake provider (development and tests) accepts any.
 * A store whose code is from another provider cannot take payment until Root sets it up
 * again on the current one.
 */
export function subaccountMatchesProvider(code: string | null | undefined, provider: PaymentProviderName): boolean {
  if (!code) return false;
  if (provider === "fake") return true;
  return provider === "paystack" ? code.startsWith("ACCT_") : code.startsWith("RS_");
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
  return name === "paystack" ? createPaystackPaymentProvider() : createFlutterwavePaymentProvider();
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
