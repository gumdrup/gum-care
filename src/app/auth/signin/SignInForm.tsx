"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { GoogleLogo } from "@/components/GoogleLogo";
import styles from "./signin.module.css";

interface SignInFormProps {
  callbackUrl: string;
  initialError?: string;
}

function mapAuthError(code?: string): string | null {
  if (!code) return null;
  switch (code) {
    case "AccessDenied":
      return "Your account could not be verified. Please try again with a verified Google account.";
    case "CredentialsSignin":
      return "That code is invalid or expired. Please check your email or request a new code.";
    default:
      return "Sign in could not be completed. Please try again.";
  }
}

export function SignInForm({ callbackUrl, initialError }: SignInFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code" | "whatsapp" | "whatsapp-code">("email");
  const [email, setEmail] = useState("");
  const [waIdentifier, setWaIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"google" | "request" | "verify" | null>(
    null,
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    mapAuthError(initialError),
  );

  async function handleGoogleSignIn() {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy("google");
    await signIn("google", { callbackUrl });
  }

  async function handleRequestCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy("request");

    try {
      const response = await fetch("/api/auth/email-code/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        email?: string;
        error?: string;
      };

      if (!response.ok || !data.ok) {
        setErrorMessage(
          data.error ?? "Unable to send a sign-in code right now.",
        );
        return;
      }

      setEmail(data.email ?? email.trim().toLowerCase());
      setCode("");
      setStep("code");
      setStatusMessage(
        `We sent a 6-digit code to ${data.email ?? email}. It expires in 10 minutes.`,
      );
    } catch {
      setErrorMessage("Network error while sending code. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function handleVerifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy("verify");

    try {
      const result = await signIn("email-code", {
        email,
        code: code.trim(),
        redirect: false,
      });

      if (!result || result.error) {
        setErrorMessage(
          "That 6-digit code is incorrect or expired. Double-check it or send a new code.",
        );
        return;
      }

      if (callbackUrl.startsWith("/")) {
        router.push(callbackUrl);
        router.refresh();
      } else {
        // Back to the store or control app on its own subdomain.
        window.location.assign(callbackUrl);
      }
    } catch {
      setErrorMessage(
        "Could not verify your code right now. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleRequestWhatsAppCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy("request");

    try {
      const response = await fetch("/api/auth/whatsapp-code/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: waIdentifier }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        message?: string;
        devCode?: string;
        error?: string;
      };

      if (!response.ok || !data.ok) {
        setErrorMessage(
          data.error ?? "Unable to send a WhatsApp sign-in code right now.",
        );
        return;
      }

      setCode("");
      setStep("whatsapp-code");
      setStatusMessage(
        data.devCode
          ? `${data.message ?? "Code ready."} (Dev code: ${data.devCode})`
          : (data.message ??
            "If that WhatsApp number or username matches a verified account, we sent a 6-digit code on WhatsApp."),
      );
    } catch {
      setErrorMessage("Network error while sending WhatsApp code. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function handleVerifyWhatsAppCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy("verify");

    try {
      const result = await signIn("whatsapp-code", {
        identifier: waIdentifier.trim(),
        code: code.trim(),
        redirect: false,
      });

      if (!result || result.error) {
        setErrorMessage(
          "That 6-digit WhatsApp code is incorrect or expired. Double-check it or request a new code.",
        );
        return;
      }

      if (callbackUrl.startsWith("/")) {
        router.push(callbackUrl);
        router.refresh();
      } else {
        window.location.assign(callbackUrl);
      }
    } catch {
      setErrorMessage(
        "Could not verify your WhatsApp code right now. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={styles.stack}>
      {errorMessage && (
        <div role="alert" className={styles.noticeWarning}>
          <p>{errorMessage}</p>
          {errorMessage.includes("Create your list first") && (
            <p style={{ marginTop: "8px" }}>
              <Link href="/my-list">Create my list →</Link>
            </p>
          )}
        </div>
      )}

      {statusMessage && (
        <div role="status" className={styles.noticeSuccess}>
          {statusMessage}
        </div>
      )}

      <div className={styles.section}>
        <button
          type="button"
          className={styles.primaryButton}
          onClick={handleGoogleSignIn}
          disabled={busy !== null}
        >
          <GoogleLogo />
          <span>
            {busy === "google" ? "Opening Google..." : "Continue with Google"}
          </span>
        </button>
      </div>

      <div className={styles.divider} aria-hidden="true">
        <span>or use an email code</span>
      </div>

      {step === "email" ? (
        <form className={styles.form} onSubmit={handleRequestCode} noValidate>
          <div className={styles.field}>
            <label htmlFor="signin-email" className={styles.label}>
              Email address
            </label>
            <input
              id="signin-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={styles.input}
              disabled={busy !== null}
            />
          </div>

          <button
            type="submit"
            className={
              email.length < 1 ? styles.secondaryButton : styles.primaryButton
            }
            disabled={busy !== null || email.trim().length === 0}
          >
            {busy === "request" ? "Sending code..." : "Send 6-digit code"}
          </button>

          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.linkButton}
              disabled={busy !== null}
              onClick={() => {
                setStep("whatsapp");
                setErrorMessage(null);
                setStatusMessage(null);
              }}
            >
              Lost access to your email? Sign in with WhatsApp
            </button>
          </div>
        </form>
      ) : step === "whatsapp" ? (
        <form className={styles.form} onSubmit={handleRequestWhatsAppCode} noValidate>
          <div className={styles.field}>
            <label htmlFor="signin-wa-identifier" className={styles.label}>
              Verified WhatsApp number or Gumdrup username
            </label>
            <input
              id="signin-wa-identifier"
              name="identifier"
              type="text"
              required
              placeholder="e.g. 0803 123 4567 or @ada"
              value={waIdentifier}
              onChange={(event) => setWaIdentifier(event.target.value)}
              className={styles.input}
              disabled={busy !== null}
            />
          </div>

          <button
            type="submit"
            className={
              waIdentifier.trim().length < 3
                ? styles.secondaryButton
                : styles.primaryButton
            }
            disabled={busy !== null || waIdentifier.trim().length < 3}
          >
            {busy === "request" ? "Sending WhatsApp code..." : "Send WhatsApp code"}
          </button>

          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.linkButton}
              disabled={busy !== null}
              onClick={() => {
                setStep("email");
                setErrorMessage(null);
                setStatusMessage(null);
              }}
            >
              Back to email sign-in
            </button>
          </div>
        </form>
      ) : step === "whatsapp-code" ? (
        <form className={styles.form} onSubmit={handleVerifyWhatsAppCode} noValidate>
          <div className={styles.field}>
            <label htmlFor="signin-wa-code" className={styles.label}>
              6-digit WhatsApp code
            </label>
            <input
              id="signin-wa-code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              placeholder="123456"
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className={styles.codeInput}
              disabled={busy !== null}
            />
          </div>

          <button
            type="submit"
            className={styles.primaryButton}
            disabled={busy !== null || code.length !== 6}
          >
            {busy === "verify" ? "Checking code..." : "Sign in with WhatsApp"}
          </button>

          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.linkButton}
              disabled={busy !== null}
              onClick={() => {
                setStep("whatsapp");
                setCode("");
                setErrorMessage(null);
                setStatusMessage(null);
              }}
            >
              Change number or username
            </button>
            <button
              type="button"
              className={styles.linkButton}
              disabled={busy !== null}
              onClick={() => {
                setStep("email");
                setCode("");
                setErrorMessage(null);
                setStatusMessage(null);
              }}
            >
              Use email instead
            </button>
          </div>
        </form>
      ) : (
        <form className={styles.form} onSubmit={handleVerifyCode} noValidate>
          <div className={styles.field}>
            <label htmlFor="signin-code" className={styles.label}>
              6-digit code for {email}
            </label>
            <input
              id="signin-code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              placeholder="123456"
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className={styles.codeInput}
              disabled={busy !== null}
            />
          </div>

          <button
            type="submit"
            className={styles.primaryButton}
            disabled={busy !== null || code.length !== 6}
          >
            {busy === "verify" ? "Checking code..." : "Sign in with code"}
          </button>

          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.linkButton}
              disabled={busy !== null}
              onClick={() => {
                setStep("email");
                setCode("");
                setErrorMessage(null);
                setStatusMessage(null);
              }}
            >
              Change email
            </button>

            <button
              type="button"
              className={styles.linkButton}
              disabled={busy !== null}
              onClick={async () => {
                setErrorMessage(null);
                setStatusMessage(null);
                setBusy("request");
                try {
                  const res = await fetch("/api/auth/email-code/request", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email }),
                  });
                  const data = (await res.json()) as {
                    ok?: boolean;
                    error?: string;
                  };
                  if (!res.ok || !data.ok) {
                    setErrorMessage(data.error ?? "Unable to resend code.");
                  } else {
                    setStatusMessage(
                      `A fresh 6-digit code was sent to ${email}.`,
                    );
                  }
                } catch {
                  setErrorMessage("Network error while resending code.");
                } finally {
                  setBusy(null);
                }
              }}
            >
              Send a new code
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
