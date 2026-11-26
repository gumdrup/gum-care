"use server";

import type { SettingKey } from "@/lib/settings/schema";
import {
  runSaveSettingsAction,
  type SaveSettingsActionResult,
  type SerializedAuditEntry,
} from "@/lib/settings/action-handler";

export type { SaveSettingsActionResult, SerializedAuditEntry };

export async function saveSettingsAction(
  patch: Partial<Record<SettingKey, unknown>>,
): Promise<SaveSettingsActionResult> {
  return runSaveSettingsAction(patch);
}
