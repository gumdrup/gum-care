import { ZodError } from "zod";
import {
  isAuthorizationError,
  requireActor,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  listPackagingOptions,
  savePackagingOption,
  togglePackagingOptionActive,
  type PackagingOptionDto,
  type PackagingServiceDeps,
} from "./service";

export type PackagingActionResult =
  | {
      ok: true;
      option: PackagingOptionDto;
      options: PackagingOptionDto[];
    }
  | { ok: false; error: string };

export async function runSavePackagingOptionAction(
  rawInput: unknown,
  deps: { auth?: AuthGuardDeps; packaging?: PackagingServiceDeps } = {},
): Promise<PackagingActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);
    const option = await savePackagingOption(rawInput, deps.packaging);
    const options = await listPackagingOptions(deps.packaging);
    return { ok: true, option, options };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    if (error instanceof ZodError) {
      return {
        ok: false,
        error: error.issues[0]?.message ?? "Please check the packaging details.",
      };
    }
    return {
      ok: false,
      error: "Could not save packaging option right now. Please try again.",
    };
  }
}

export async function runTogglePackagingOptionAction(
  id: string,
  active: boolean,
  deps: { auth?: AuthGuardDeps; packaging?: PackagingServiceDeps } = {},
): Promise<PackagingActionResult> {
  try {
    await requireActor({ allowedRoles: ["root"] }, deps.auth);
    const option = await togglePackagingOptionActive(id, active, deps.packaging);
    if (!option) {
      return { ok: false, error: "Packaging option was not found." };
    }
    const options = await listPackagingOptions(deps.packaging);
    return { ok: true, option, options };
  } catch (error) {
    if (isAuthorizationError(error)) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error: "Could not update packaging option status. Please try again.",
    };
  }
}
