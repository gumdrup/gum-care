import { NextResponse } from "next/server";
import {
  isAuthorizationError,
  requireActor,
  toAuthErrorResponse,
  type AuthGuardDeps,
} from "@/lib/auth/guard";
import {
  HeaderImageError,
  processAndUploadHeaderImage,
  removeHeaderImageObject,
  type HeaderImageDeps,
} from "@/lib/media/header-image";
import {
  setProfileHeaderImage,
  type ProfileServiceDeps,
} from "@/lib/profile/service";
import { getSettings, type SettingsServiceDeps } from "@/lib/settings/service";

export interface HeaderImageRouteDeps {
  auth?: AuthGuardDeps;
  media?: HeaderImageDeps;
  profile?: ProfileServiceDeps;
  settings?: SettingsServiceDeps;
}

export async function handleUploadHeaderImage(
  request: Request,
  deps: HeaderImageRouteDeps = {},
): Promise<NextResponse> {
  try {
    const actor = await requireActor({}, deps.auth);
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof Blob)) {
      return NextResponse.json(
        { error: "Select a JPG or PNG image to upload.", code: "MISSING_FILE" },
        { status: 400 },
      );
    }

    const settings = await getSettings(deps.settings);
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const record = await processAndUploadHeaderImage(
      {
        userId: actor.userId,
        buffer,
        contentType: file.type || "application/octet-stream",
        maxSizeBytes: settings.headerImageMaxSizeBytes,
      },
      deps.media,
    );

    const { previousKey } = await setProfileHeaderImage(
      actor.userId,
      record,
      deps.profile,
    );

    if (previousKey && previousKey !== record.key) {
      await removeHeaderImageObject(previousKey, deps.media);
    }

    return NextResponse.json(
      {
        headerImage: {
          url: record.url,
          moderationStatus: record.moderationStatus,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    if (error instanceof HeaderImageError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    return NextResponse.json(
      { error: "Could not upload header image right now.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}

export async function handleDeleteHeaderImage(
  deps: HeaderImageRouteDeps = {},
): Promise<NextResponse> {
  try {
    const actor = await requireActor({}, deps.auth);
    const { previousKey } = await setProfileHeaderImage(
      actor.userId,
      null,
      deps.profile,
    );

    if (previousKey) {
      await removeHeaderImageObject(previousKey, deps.media);
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    if (isAuthorizationError(error)) {
      return toAuthErrorResponse(error);
    }
    return NextResponse.json(
      { error: "Could not remove header image right now.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
