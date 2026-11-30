import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import type { SerializedAuditEntry } from "@/lib/settings/action-handler";
import { isSettingKey, SETTING_METADATA, type SettingKey } from "@/lib/settings/schema";
import {
  getRecentSettingsAuditLogs,
  getSettings,
  updateSettings,
  type SettingsAuditEntry,
  type SettingsServiceDeps,
} from "@/lib/settings/service";

/** Label and help text per setting, so the control app needn't copy them. */
const SETTING_LABELS = Object.fromEntries(
  Object.values(SETTING_METADATA).map((m) => [m.key, { label: m.label, description: m.description }]),
) as Record<SettingKey, { label: string; description: string }>;

function serializeAudit(entries: SettingsAuditEntry[]): SerializedAuditEntry[] {
  return entries.map((entry) => ({
    id: entry.id,
    settingKey: entry.settingKey,
    actorEmail: entry.actorEmail,
    changedAt: entry.changedAt.toISOString(),
    oldValue: entry.oldValue,
    newValue: entry.newValue,
  }));
}

export interface SettingsRouteDeps {
  auth?: AuthGuardDeps;
  settings?: SettingsServiceDeps;
}

export async function handleGetSettings(
  deps: SettingsRouteDeps = {},
): Promise<NextResponse> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);

    const [settings, auditLogs] = await Promise.all([
      getSettings(deps.settings),
      getRecentSettingsAuditLogs(25, deps.settings),
    ]);

    return NextResponse.json(
      { settings, auditLogs: serializeAudit(auditLogs), labels: SETTING_LABELS },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    return NextResponse.json(
      { error: "Unable to load settings.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}

export async function handlePatchSettings(
  request: Request,
  deps: SettingsRouteDeps = {},
): Promise<NextResponse> {
  try {
    const actor = await requireActor({ allowedRoles: ["root"] }, deps.auth);

    const rawBody: unknown = await request.json();
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json(
        {
          error: "Request body must be a JSON object of settings to update.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }

    const patchRecord = rawBody as Record<string, unknown>;
    const unknownKeys = Object.keys(patchRecord).filter(
      (key) => !isSettingKey(key),
    );
    if (unknownKeys.length > 0) {
      return NextResponse.json(
        {
          error: `Unknown setting key(s): ${unknownKeys.join(", ")}`,
          code: "VALIDATION_ERROR",
        },
        { status: 400 },
      );
    }

    const result = await updateSettings(
      patchRecord as Partial<Record<SettingKey, unknown>>,
      { userId: actor.userId, email: actor.email },
      deps.settings,
    );

    const auditLogs = await getRecentSettingsAuditLogs(25, deps.settings);

    // Same as the old admin's save action: refresh pages that render settings.
    if (!deps.settings?.store) {
      revalidatePath("/admin/settings");
      revalidatePath("/admin/catalogue");
      revalidatePath("/my-list");
    }

    return NextResponse.json(
      {
        settings: result.settings,
        changedKeys: result.changedKeys,
        auditLogs: serializeAudit(auditLogs),
        labels: SETTING_LABELS,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }

    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error:
            error.issues[0]?.message ?? "One or more setting values are invalid.",
          code: "VALIDATION_ERROR",
          issues: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 400 },
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON request body.", code: "INVALID_JSON" },
        { status: 400 },
      );
    }

    return NextResponse.json(
      { error: "Unable to save settings.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
