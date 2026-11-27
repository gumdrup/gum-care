import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getOrderView } from "@/lib/gifting/service";
import { getPaymentProviderName } from "@/lib/payments";
import { FakeCheckoutClient } from "./FakeCheckoutClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Test payment · Gumdrup",
  robots: { index: false, follow: false },
};

export default async function FakeCheckoutPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  if (
    process.env.NODE_ENV === "production" ||
    getPaymentProviderName() !== "fake"
  ) {
    notFound();
  }

  const { reference } = await params;
  const order = await getOrderView(reference);
  if (!order) {
    notFound();
  }

  return <FakeCheckoutClient order={order} />;
}
