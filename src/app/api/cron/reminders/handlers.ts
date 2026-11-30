import { NextResponse } from "next/server";
import {
  processDueReminders,
  type ReminderServiceDeps,
} from "@/lib/reminders/service";
import {
  processStoreSetupReminders,
  type PartnerStoreServiceDeps,
} from "@/lib/stores/service";

export async function handleRunRemindersSchedule(
  request: Request,
  options: {
    cronSecret?: string;
    deps?: ReminderServiceDeps;
    storeDeps?: PartnerStoreServiceDeps;
  } = {},
): Promise<NextResponse> {
  const secret = (options.cronSecret ?? process.env.CRON_SECRET)?.trim();
  const authHeader = request.headers.get("authorization")?.trim() ?? "";

  if (secret && authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!secret && process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured." },
      { status: 500 },
    );
  }

  const summary = await processDueReminders(options.deps);
  // Store setup reminders ride the same hourly schedule (3 and 7 days by default, from settings).
  const storeSetup = await processStoreSetupReminders(options.storeDeps);
  return NextResponse.json({ ok: true, ...summary, storeSetup }, { status: 200 });
}
