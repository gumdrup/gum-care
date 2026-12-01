/**
 * What each scheduled job runs. These are the same functions the old /api/cron/* routes call,
 * bundled from web/src/lib, so the logic lives in one place. Each one is safe to repeat:
 * reminders and alerts are claimed in Mongo (unique indexes) before anything is sent.
 */
import { sweepCutoffPackages } from "@/lib/fulfilment/alerts";
import { sendStorePurchaseDigests } from "@/lib/partner/purchases";
import { escalateUnclaimedDeliveries } from "@/lib/personal-shopper/alerts";
import { escalateStaleTillSpends } from "@/lib/personal-shopper/till-spend";
import { processDueReminders } from "@/lib/reminders/service";
import { processStoreSetupReminders } from "@/lib/stores/service";
import type { ScheduledJobName } from "@/shared/jobs";

export const scheduledHandlers: Record<ScheduledJobName, () => Promise<unknown>> = {
  "open-packages": () => sweepCutoffPackages(),
  reminders: async () => {
    const reminders = await processDueReminders();
    const storeSetup = await processStoreSetupReminders();
    return { ...reminders, storeSetup };
  },
  "escalate-deliveries": async () => {
    const deliveries = await escalateUnclaimedDeliveries();
    const tillSpends = await escalateStaleTillSpends();
    return { ...deliveries, tillSpendsEscalated: tillSpends.escalated };
  },
  "purchase-digest": () => sendStorePurchaseDigests(),
};
