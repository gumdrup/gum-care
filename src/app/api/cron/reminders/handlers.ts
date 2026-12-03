import { NextResponse } from "next/server";
import {
  processDormancySweep,
  type DormancySweepDeps,
} from "@/lib/lifecycle/dormancy";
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
    dormancyDeps?: DormancySweepDeps;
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

  // Run dormancy checks first so newly paused accounts never fire giver reminders in the same run.
  const dormancy =
    options.dormancyDeps !== undefined || !options.deps
      ? await processDormancySweep(options.dormancyDeps).catch(() => ({
          evaluated: 0,
          nudged: 0,
          paused: 0,
        }))
      : { evaluated: 0, nudged: 0, paused: 0 };

  const summary = await processDueReminders(options.deps);
  // Store setup reminders ride the same hourly schedule (3 and 7 days by default, from settings).
  const storeSetup = await processStoreSetupReminders(options.storeDeps);
  return NextResponse.json({ ok: true, ...summary, dormancy, storeSetup }, { status: 200 });
}
