"use client";

import {
  useEffect,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import type { CountryCode } from "libphonenumber-js";
import { useConfirm } from "@/components/ConfirmDialog";
import { PhoneInput } from "@/components/PhoneInput";
import {
  DEFAULT_PHONE_COUNTRY,
  parseAndValidatePhone,
  toNationalInputValue,
} from "@/lib/phone/validate";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import { saveAccountAction } from "../actions";
import { WhatsAppVerifyCard } from "../WhatsAppVerifyCard";
import styles from "../my-list.module.css";

interface DetailsSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
  headerImageMaxSizeBytes: number;
}

export function DetailsSectionClient({
  initialProfile,
  headerImageMaxSizeBytes,
}: DetailsSectionClientProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [name, setName] = useState(initialProfile.name);
  const [phoneCountry, setPhoneCountry] = useState<CountryCode>(
    DEFAULT_PHONE_COUNTRY,
  );
  const [phone, setPhone] = useState(() =>
    toNationalInputValue(initialProfile.phone, DEFAULT_PHONE_COUNTRY),
  );
  const [imageBusy, setImageBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setProfile(initialProfile);
  }, [initialProfile]);

  const maxMbLabel = (headerImageMaxSizeBytes / (1024 * 1024)).toFixed(1);

  function handleSaveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    const phoneCheck = parseAndValidatePhone(phone, phoneCountry);
    if (!phoneCheck.ok) {
      setErrorMessage(phoneCheck.message);
      return;
    }
    startTransition(async () => {
      const res = await saveAccountAction({ name, phone: phoneCheck.e164 });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setPhone(toNationalInputValue(res.profile.phone, phoneCountry));
      setSuccessMessage("Saved your name and phone number privately.");
      router.refresh();
    });
  }

  async function handleHeaderImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setImageBusy(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/me/header-image", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json()) as {
        headerImage?: {
          url: string;
          moderationStatus: "approved" | "pending" | "rejected";
        };
        error?: string;
      };

      if (!response.ok || !data.headerImage) {
        setErrorMessage(data.error ?? "Could not upload header image.");
        return;
      }

      setProfile((prev) => ({
        ...prev,
        headerImage: data.headerImage ?? null,
      }));
      if (data.headerImage.moderationStatus === "approved") {
        setSuccessMessage("Header image uploaded and approved.");
      } else if (data.headerImage.moderationStatus === "pending") {
        setSuccessMessage(
          "Header image uploaded and is pending review. It will not appear on your public page until approved.",
        );
      } else {
        setErrorMessage(
          "That image did not pass our safety check and will not be shown. Please choose another image.",
        );
      }
      router.refresh();
    } catch {
      setErrorMessage("Network error while uploading header image.");
    } finally {
      setImageBusy(false);
      event.target.value = "";
    }
  }

  async function handleRemoveHeaderImage() {
    const ok = await confirm({
      title: "Remove header banner?",
      description: "This removes your custom banner image from your public page.",
      confirmLabel: "Remove image",
      tone: "warning",
    });
    if (!ok) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setImageBusy(true);
    try {
      const response = await fetch("/api/me/header-image", {
        method: "DELETE",
      });
      if (!response.ok) {
        setErrorMessage("Could not remove header image.");
        return;
      }
      setProfile((prev) => ({ ...prev, headerImage: null }));
      setSuccessMessage("Header image removed.");
      router.refresh();
    } catch {
      setErrorMessage("Network error while removing header image.");
    } finally {
      setImageBusy(false);
    }
  }

  return (
    <div className={styles.stack}>
      {errorMessage && (
        <div role="alert" className={styles.bannerWarning}>
          {errorMessage}
        </div>
      )}
      {successMessage && (
        <div role="status" className={styles.bannerSuccess}>
          {successMessage}
        </div>
      )}

      <section className={styles.card} aria-labelledby="account-step">
        <h2 id="account-step" className={styles.cardTitle}>
          Your details
        </h2>
        <p className={styles.hint}>
          Your phone number stays private and is used only for delivery
          coordination.
        </p>

        <form onSubmit={handleSaveAccount} className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="owner-name" className={styles.label}>
              Your name
            </label>
            <input
              id="owner-name"
              type="text"
              required
              className={styles.input}
              placeholder="Ada"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="owner-phone" className={styles.label}>
              Phone number (private)
            </label>
            <PhoneInput
              id="owner-phone"
              required
              countryCode={phoneCountry}
              onCountryChange={setPhoneCountry}
              value={phone}
              onChange={setPhone}
            />
            <span className={styles.fieldHint}>
              Private — shared only with a store concierge if delivery is
              booked.
            </span>
          </div>

          <button
            type="submit"
            className={styles.primaryButton}
            disabled={isPending}
          >
            Save details
          </button>
        </form>
      </section>

      <WhatsAppVerifyCard
        profile={profile}
        onProfileUpdated={(next) => setProfile(next)}
      />

      <section className={styles.card} aria-labelledby="header-image-step">
        <h2 id="header-image-step" className={styles.cardTitle}>
          Header image (optional)
        </h2>
        <p className={styles.hint}>
          Public banner for your link. JPG or PNG up to {maxMbLabel} MB.
        </p>

        {profile.headerImage && (
          <div className={styles.headerPreview}>
            {profile.headerImage.url && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={profile.headerImage.url}
                alt="Your header banner preview"
                className={styles.headerBannerImg}
              />
            )}
            <span
              className={
                profile.headerImage.moderationStatus === "approved"
                  ? styles.badgeSuccess
                  : styles.badgeWarning
              }
            >
              {profile.headerImage.moderationStatus === "approved"
                ? "Approved & live"
                : profile.headerImage.moderationStatus === "pending"
                  ? "Pending review (hidden from public page)"
                  : "Not approved (hidden from public page)"}
            </span>
          </div>
        )}

        <div className={styles.rowActions}>
          <label className={styles.secondaryButton}>
            {imageBusy
              ? "Uploading..."
              : profile.headerImage
                ? "Replace header image"
                : "Upload header image"}
            <input
              type="file"
              accept="image/jpeg,image/png"
              className="sr-only"
              disabled={imageBusy}
              onChange={handleHeaderImageUpload}
            />
          </label>

          {profile.headerImage && (
            <button
              type="button"
              className={styles.ghostButton}
              disabled={imageBusy}
              onClick={handleRemoveHeaderImage}
            >
              Remove image
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
