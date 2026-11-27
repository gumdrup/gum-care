"use server";

import {
  runSavePackagingOptionAction,
  runTogglePackagingOptionAction,
  type PackagingActionResult,
} from "@/lib/packaging/action-handler";

export type { PackagingActionResult };

export async function savePackagingOptionAction(
  input: unknown,
): Promise<PackagingActionResult> {
  return runSavePackagingOptionAction(input);
}

export async function togglePackagingOptionAction(
  id: string,
  active: boolean,
): Promise<PackagingActionResult> {
  return runTogglePackagingOptionAction(id, active);
}
