import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getOrderView } from "@/lib/gifting/service";
import { OrderStatusClient } from "./OrderStatusClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Gift receipt · Gumdrup",
  robots: { index: false, follow: false },
};

export default async function OrderStatusPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  const order = await getOrderView(reference);
  if (!order) {
    notFound();
  }

  return <OrderStatusClient initialOrder={order} />;
}
