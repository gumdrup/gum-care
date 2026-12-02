"use client";

import { useState, useTransition } from "react";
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
import {
  confirmNoWhatsAppAction,
  sendWhatsAppCodeAction,
  verifyWhatsAppCodeAction,
} from "./actions";
import styles from "./my-list.module.css";

interface WhatsAppVerifyCardProps {
  profile: ProfileSummaryForOwner;
  onProfileUpdated?: (next: ProfileSummaryForOwner) => void;
}

export function WhatsAppVerifyCard({
  profile,
  onProfileUpdated,
}: WhatsAppVerifyCardProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(!profile.whatsappConfirmed);
  const [waCountry, setWaCountry] = useState<CountryCode>(DEFAULT_PHONE_COUNTRY);
  const [waPhone, setWaPhone] = useState(() =>
    profile.whatsappPhone
      ? toNationalInputValue(profile.whatsappPhone, DEFAULT_PHONE_COUNTRY)
      : "",
  );
  const [sameAsPhone, setSameAsPhone] = useState(false);
  const [noWhatsappToggle, setNoWhatsappToggle] = useState(
    profile.noWhatsappConfirmed,
  );
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [devCodeHint, setDevCodeHint] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSameAsPhoneToggle(checked: boolean) {
    setError(null);
    setSameAsPhone(checked);
    setCodeSentTo(null);
    setDevCodeHint(null);
    if (checked) {
      setNoWhatsappToggle(false);
      setWaPhone(toNationalInputValue(profile.phone, waCountry));
    }
  }

  function handleNoWhatsappToggle(checked: boolean) {
    setError(null);
    setNoWhatsappToggle(checked);
    setCodeSentTo(null);
    setDevCodeHint(null);
    if (checked) {
      setSameAsPhone(false);
    }
  }

  function handleSendCode() {
    setError(null);
    setSuccess(null);
    const rawTarget = sameAsPhone ? profile.phone : waPhone;
    const checked = parseAndValidatePhone(rawTarget, waCountry);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }

    startTransition(async () => {
      const res = await sendWhatsAppCodeAction({ phone: checked.e164 });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setCodeSentTo(res.pendingPhone);
      setDevCodeHint(res.devCode ?? null);
      setCode("");
      setSuccess(`Sent a 6-digit code to ${res.pendingPhone} on WhatsApp.`);
    });
  }

  function handleVerifyCode() {
    setError(null);
    setSuccess(null);
    const cleaned = code.replace(/\D/g, "");
    if (cleaned.length !== 6) {
      setError("Enter the 6-digit code sent to your WhatsApp.");
      return;
    }

    startTransition(async () => {
      const res = await verifyWhatsAppCodeAction({ code: cleaned });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setCodeSentTo(null);
      setDevCodeHint(null);
      setCode("");
      setEditing(false);
      setSuccess("WhatsApp verified — your Gumdrup link can now go live.");
      onProfileUpdated?.(res.profile);
      router.refresh();
    });
  }

  async function handleConfirmNoWhatsApp() {
    const ok = await confirm({
      title: "Use email alerts only?",
      description:
        "You won't receive WhatsApp updates for deliveries or Care Pass codes — we'll send them to your email instead.",
      confirmLabel: "Use email only",
      tone: "warning",
    });
    if (!ok) return;
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const res = await confirmNoWhatsAppAction();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setCodeSentTo(null);
      setDevCodeHint(null);
      setEditing(false);
      setSuccess("Confirmed email-only alerts — your Gumdrup link can now go live.");
      onProfileUpdated?.(res.profile);
      router.refresh();
    });
  }

  return (
    <section className={styles.card} aria-labelledby="whatsapp-verify-heading">
      <div className={styles.listHeader}>
        <div>
          <h2 id="whatsapp-verify-heading" className={styles.cardTitle}>
            WhatsApp alerts
          </h2>
          <p className={styles.hint}>
            {profile.whatsappConfirmed
              ? "Used for restock-ready alerts and store delivery coordination."
              : "Confirm your WhatsApp number (or opt out) to activate your public link."}
          </p>
        </div>
        {profile.whatsappVerified ? (
          <span className={styles.badgeSuccess}>Verified</span>
        ) : profile.noWhatsappConfirmed ? (
          <span className={styles.badgeSuccess}>Email only</span>
        ) : (
          <span className={styles.badgeWarning}>Required for link</span>
        )}
      </div>

      {error && (
        <div role="alert" className={styles.bannerWarning}>
          {error}
        </div>
      )}
      {success && (
        <div role="status" className={styles.bannerSuccess}>
          {success}
        </div>
      )}

      {!editing && profile.whatsappConfirmed ? (
        <div className={styles.locationSummaryBar}>
          <span>
            {profile.whatsappVerified && profile.whatsappPhone ? (
              <>
                <strong>WhatsApp:</strong> {profile.whatsappPhone}
              </>
            ) : (
              <>
                <strong>No WhatsApp:</strong> Notifications go to your email.
              </>
            )}
          </span>
          <button
            type="button"
            className={styles.removeBrandBtn}
            onClick={() => {
              setEditing(true);
              setError(null);
              setSuccess(null);
            }}
          >
            Update
          </button>
        </div>
      ) : (
        <div className={styles.form}>
          {!noWhatsappToggle && (
            <>
              <div className={styles.field}>
                <label htmlFor="owner-whatsapp" className={styles.label}>
                  WhatsApp number
                </label>
                <PhoneInput
                  id="owner-whatsapp"
                  countryCode={waCountry}
                  onCountryChange={(next) => {
                    setWaCountry(next);
                    setSameAsPhone(false);
                  }}
                  value={waPhone}
                  onChange={(val) => {
                    setWaPhone(val);
                    setSameAsPhone(false);
                  }}
                />
              </div>

              {profile.phone && (
                <label className={styles.reminderToggle}>
                  <input
                    type="checkbox"
                    checked={sameAsPhone}
                    disabled={isPending}
                    onChange={(e) => handleSameAsPhoneToggle(e.target.checked)}
                  />
                  <span>
                    <strong>Same as my phone number</strong> ({profile.phone})
                  </span>
                </label>
              )}

              {!codeSentTo ? (
                <div className={styles.rowActions}>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    disabled={isPending || (!waPhone.trim() && !sameAsPhone)}
                    onClick={handleSendCode}
                  >
                    {isPending ? "Sending code…" : "Send 6-digit WhatsApp code"}
                  </button>
                </div>
              ) : (
                <div className={styles.form}>
                  <div className={styles.field}>
                    <label htmlFor="wa-otp-code" className={styles.label}>
                      Enter 6-digit code sent to {codeSentTo}
                    </label>
                    <input
                      id="wa-otp-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      className={styles.input}
                      placeholder="123456"
                      value={code}
                      onChange={(e) =>
                        setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                      }
                    />
                    {devCodeHint && (
                      <span className={styles.fieldHint}>
                        Dev preview code: <strong>{devCodeHint}</strong>
                      </span>
                    )}
                  </div>
                  <div className={styles.rowActions}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={isPending || code.length !== 6}
                      onClick={handleVerifyCode}
                    >
                      {isPending ? "Verifying…" : "Verify WhatsApp"}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={isPending}
                      onClick={handleSendCode}
                    >
                      Resend code
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          <div className={styles.reminderBox}>
            <label className={styles.reminderToggle}>
              <input
                type="checkbox"
                checked={noWhatsappToggle}
                disabled={isPending}
                onChange={(e) => handleNoWhatsappToggle(e.target.checked)}
              />
              <span>
                <strong>I don&apos;t have WhatsApp</strong>
                <span className={styles.reminderSub}>
                  Send restock-ready and delivery alerts to my email only.
                </span>
              </span>
            </label>

            {noWhatsappToggle && (
              <button
                type="button"
                className={styles.primaryButton}
                disabled={isPending}
                onClick={handleConfirmNoWhatsApp}
              >
                {isPending ? "Saving…" : "Confirm no WhatsApp"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
