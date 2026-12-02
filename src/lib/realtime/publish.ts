/**
 * What Next tells the socket service after something changes. Events carry IDs and statuses
 * only; screens refetch through their normal authorised API. Never throws, and does nothing
 * when REALTIME_URL isn't set (screens then fall back to polling).
 */
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { simpleDeliveryStatus } from "@/lib/personal-shopper/service";
import { publishRealtime } from "@/lib/worker/client";
import { rooms } from "@/shared/events";

function configured(): boolean {
  return Boolean(process.env.REALTIME_URL?.trim() && process.env.WORKER_SHARED_SECRET?.trim());
}

/** A Personal Shopper order changed (sent to store, claimed, dispatched, delivered, till spend). */
export async function publishOrderChanged(orderId: string, options: { tillSpend?: boolean } = {}): Promise<void> {
  if (!configured() || !ObjectId.isValid(orderId)) return;
  try {
    const { personalShopperOrders } = getCollections(await getDb());
    const order = await personalShopperOrders.findOne({ _id: new ObjectId(orderId) });
    if (!order) return;
    const unclaimed = await personalShopperOrders.countDocuments({ storeId: order.storeId, status: "open" });
    const store = rooms.store(order.storeId);
    const her = rooms.user(order.ownerUserId);
    const data = { orderId, status: order.status };
    const tillStatus = order.tillSpend?.status ?? "none";
    await Promise.allSettled([
      publishRealtime(store, "delivery.updated", data),
      publishRealtime(store, "alerts.updated", { unclaimed }),
      publishRealtime(her, "delivery.updated", data),
      publishRealtime(rooms.basket(order.basketId), "basket.delivery", {
        basketId: order.basketId,
        status: simpleDeliveryStatus(order.status),
      }),
      ...(options.tillSpend
        ? [
            publishRealtime(store, "till-spend.updated", { orderId, status: tillStatus }),
            publishRealtime(her, "till-spend.updated", { orderId, status: tillStatus }),
          ]
        : []),
    ]);
  } catch {
    // Realtime is best effort.
  }
}

/** A partner store's setup, activation, bank, or status changed (store portal + Control dashboard). */
export async function publishStoreChanged(
  storeId: string,
  status: string,
  reason?: string,
): Promise<void> {
  if (!configured() || !storeId.trim()) return;
  try {
    const data = reason ? { storeId, status, reason } : { storeId, status };
    await Promise.allSettled([
      publishRealtime(rooms.admin("root"), "store.updated", data),
      publishRealtime(rooms.store(storeId), "store.updated", data),
    ]);
  } catch {
    // Realtime is best effort.
  }
}
