import { forbidden, redirect } from "next/navigation";
import { serializeRefundDue } from "@/app/api/admin/refunds/handlers";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { createMongoGiftStore } from "@/lib/gifting/store";
import { RefundsList } from "./RefundsList";

export const dynamic = "force-dynamic";

export default async function AdminRefundsPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/admin/refunds");
  }
  if (actor.role !== "root" && actor.role !== "location_admin") {
    forbidden();
  }

  const store = createMongoGiftStore();
  const docs = await store.listRefundDues();
  const initialRefunds = docs.map(serializeRefundDue);

  return <RefundsList initialRefunds={initialRefunds} />;
}
