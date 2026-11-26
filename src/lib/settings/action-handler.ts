import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  isSettingKey,
  type AppSettings,
  type SettingKey,
} from "@/lib/settings/schema";
import {
  getRecentSettingsAuditLogs,
  updateSettings,
  type SettingsServiceDeps,
} from "@/lib/settings/service";

export interface SerializedAuditEntry {
  id: string;
  settingKey: SettingKey;
  actorEmail: string;
  changedAt: string;
  oldValue: unknown;
  newValue: unknown;
}

export type SaveSettingsActionResult =
  | {
      ok: true;
      settings: AppSettings;
      changedKeys: SettingKey[];
      auditLogs: SerializedAuditEntry[];
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 500;
      error: string;
    };

export async function runSaveSettingsAction(
  patch: Partial<Record<SettingKey, unknown>>,
  deps: { auth?: AuthGuardDeps; settings?: SettingsServiceDeps } = {},
): Promise<SaveSettingsActionResult> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] }, deps.auth);

    const unknownKeys = Object.keys(patch).filter((key) => !isSettingKey(key));
    if (unknownKeys.length > 0) {
      return {
        ok: false,
        status: 400,
        error: `Unknown setting key(s): ${unknownKeys.join(", ")}`,
      };
    }

    const result = await updateSettings(
      patch,
      { userId: actor.userId, email: actor.email },
      deps.settings,
    );

    const logs = await getRecentSettingsAuditLogs(25, deps.settings);

    if (!deps.settings?.store) {
      revalidatePath("/admin/settings");
      revalidatePath("/admin/catalogue");
      revalidatePath("/my-list");
    }

    return {
      ok: true,
      settings: result.settings,
      changedKeys: result.changedKeys,
      auditLogs: logs.map((entry) => ({
        id: entry.id,
        settingKey: entry.settingKey,
        actorEmail: entry.actorEmail,
        changedAt: entry.changedAt.toISOString(),
        oldValue: entry.oldValue,
        newValue: entry.newValue,
      })),
    };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return {
        ok: false,
        status: error.status,
        error: error.message,
      };
    }

    if (error instanceof ZodError) {
      return {
        ok: false,
        status: 400,
        error:
          error.issues[0]?.message ?? "One or more setting values are invalid.",
      };
    }

    return {
      ok: false,
      status: 500,
      error: "Could not save settings right now. Please try again.",
    };
  }
}
