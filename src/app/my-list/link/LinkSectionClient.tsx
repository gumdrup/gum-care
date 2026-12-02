"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmDialog";
import type { ProfileSummaryForOwner } from "@/lib/profile/service";
import { claimUsernameAction } from "../actions";
import styles from "../my-list.module.css";

interface LinkSectionClientProps {
  initialProfile: ProfileSummaryForOwner;
  usernameChangeLimitDays: number;
}

export function LinkSectionClient({
  initialProfile,
  usernameChangeLimitDays,
}: LinkSectionClientProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const [profile, setProfile] =
    useState<ProfileSummaryForOwner>(initialProfile);
  const [username, setUsername] = useState(initialProfile.username ?? "");
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setProfile(initialProfile);
    if (initialProfile.username) {
      setUsername((prev) => prev || initialProfile.username || "");
    }
  }, [initialProfile]);

  async function handleClaimUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = username.trim().toLowerCase();
    if (profile.username && cleaned && cleaned !== profile.username.toLowerCase()) {
      const ok = await confirm({
        title: `Change your link to gumdrup.com/${cleaned}?`,
        description: `Your old link will redirect, and you won't be able to change your link again for ${usernameChangeLimitDays} days.`,
        confirmLabel: "Change link",
        tone: "primary",
      });
      if (!ok) return;
    }
    setErrorMessage(null);
    setSuccessMessage(null);
    startTransition(async () => {
      const res = await claimUsernameAction(username);
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfile(res.profile);
      setUsername(res.profile.username ?? username);
      setSuccessMessage(
        res.previousUsername
          ? `Your link is now gumdrup.com/${res.profile.username}. Your old link will redirect.`
          : `Claimed gumdrup.com/${res.profile.username}.`,
      );
      router.refresh();
    });
  }

  async function handleCopyShareLink() {
    const targetPath =
      profile.sharePath ?? (profile.username ? `/${profile.username}` : null);
    if (!targetPath) return;
    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${targetPath}`
        : `https://gumdrup.com${targetPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setSuccessMessage(`Share link: ${fullUrl}`);
    }
  }

  const missingName = !profile.name?.trim() || profile.name.trim().length < 2;
  const missingPhone = !profile.phone?.trim();
  const missingWhatsApp = !profile.whatsappConfirmed;
  const missingCycle = !profile.schedule;
  const missingDelivery =
    !profile.city ||
    !profile.address?.street?.trim() ||
    !profile.address?.area?.trim();

  const missingItems: Array<{ label: string; href: string }> = [];
  if (missingWhatsApp) {
    missingItems.push({ label: "WhatsApp verification", href: "/my-list/actions" });
  }
  if (missingName) {
    missingItems.push({ label: "Name", href: "/my-list/details" });
  }
  if (missingPhone) {
    missingItems.push({ label: "Phone number", href: "/my-list/details" });
  }
  if (missingCycle) {
    missingItems.push({ label: "Restock day", href: "/my-list/cycle" });
  }
  if (missingDelivery) {
    missingItems.push({
      label: "Delivery city & address",
      href: "/my-list/location",
    });
  }

  const firstMissing = missingItems[0] ?? null;
  const isPrivateMode = profile.basketFundingMode === "me";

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

      {profile.username && (
        <section className={styles.shareCard} aria-label="Your shareable link">
          <div className={styles.shareText}>
            {profile.sharePath && !profile.waitlistedCity ? (
              <>
                <span className={styles.badgeSuccess}>Ready to share</span>
                <h2 className={styles.cardTitle}>
                  gumdrup.com/{profile.username}
                </h2>
                <p className={styles.hint}>
                  Your public page shows only your name, gifting cutoff date (
                  {profile.schedule?.giftingCutoffDate}), optional monthly goal,
                  and baskets. Never your address, area, or phone number.
                </p>
              </>
            ) : profile.waitlistedCity ? (
              <>
                <span className={styles.badgeWarning}>
                  Waitlisted ({profile.waitlistedCity})
                </span>
                <h2 className={styles.cardTitle}>
                  gumdrup.com/{profile.username}
                </h2>
                <p className={styles.hint}>
                  Your link is reserved. It will go live as soon as your city
                  opens.
                </p>
              </>
            ) : isPrivateMode && missingItems.length === 0 ? (
              <>
                <span className={styles.badgeWarning}>Private (Me only)</span>
                <h2 className={styles.cardTitle}>
                  gumdrup.com/{profile.username}
                </h2>
                <p className={styles.hint}>
                  Your page is private because &ldquo;Me&rdquo; is selected
                  under Who pays on My Basket. Switch to Friends / Family or
                  Both to make your link public.
                </p>
              </>
            ) : (
              <>
                <span className={styles.badgeWarning}>
                  Finish setup to go public
                </span>
                <h2 className={styles.cardTitle}>
                  gumdrup.com/{profile.username}
                </h2>
                <p className={styles.hint}>
                  Your link stays private until you complete{" "}
                  {missingItems.map((m) => m.label).join(", ")}
                  {isPrivateMode
                    ? ' and switch "Who pays" to Friends / Family or Both.'
                    : "."}
                </p>
              </>
            )}
          </div>
          <div className={styles.rowActions}>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={handleCopyShareLink}
            >
              {copied ? "Link copied" : "Copy link"}
            </button>
            {profile.sharePath && !profile.waitlistedCity ? (
              <Link
                href={profile.sharePath}
                className={styles.secondaryButton}
                target="_blank"
                rel="noopener noreferrer"
              >
                Preview page
              </Link>
            ) : firstMissing && !profile.waitlistedCity ? (
              <Link href={firstMissing.href} className={styles.secondaryButton}>
                Complete {firstMissing.label.toLowerCase()}
              </Link>
            ) : isPrivateMode && !profile.waitlistedCity ? (
              <Link href="/my-list" className={styles.secondaryButton}>
                Change on My Basket
              </Link>
            ) : null}
          </div>
        </section>
      )}

      <section className={styles.card} aria-labelledby="username-step">
        <h2 id="username-step" className={styles.cardTitle}>
          {profile.username ? "Update your link" : "Claim your link"}
        </h2>
        <p className={styles.hint}>
          Anyone who guesses your link can see your page. You can change your
          username once every {usernameChangeLimitDays} days, and your old link
          will redirect.
        </p>

        <form onSubmit={handleClaimUsername} className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="owner-username" className={styles.label}>
              Username (3–20 lowercase letters, numbers, dots, underscores)
            </label>
            <div className={styles.prefixInput}>
              <span className={styles.prefix}>gumdrup.com/</span>
              <input
                id="owner-username"
                type="text"
                required
                minLength={3}
                maxLength={20}
                className={styles.input}
                placeholder="ada.okonkwo"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase())}
              />
            </div>
          </div>

          <button
            type="submit"
            className={styles.primaryButton}
            disabled={isPending || username.trim().length < 3}
          >
            {profile.username ? "Update username" : "Claim username"}
          </button>
        </form>
      </section>
    </div>
  );
}
