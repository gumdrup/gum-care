"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import styles from "./signin.module.css";

export function WaitlistForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [joined, setJoined] = useState<{ email: string; city: string } | null>(
    null,
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/public/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(name.trim() ? { name: name.trim() } : {}),
          email: email.trim(),
          city: city.trim(),
          countryName: "Nigeria",
        }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        email?: string;
        city?: string;
        error?: string;
      };

      if (!response.ok || !data.ok) {
        setErrorMessage(
          data.error ?? "Could not add you to the waitlist right now.",
        );
        return;
      }

      setJoined({
        email: data.email ?? email.trim(),
        city: data.city ?? city.trim(),
      });
    } catch {
      setErrorMessage("Network error while joining the waitlist. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (joined) {
    return (
      <div className={styles.stack}>
        <div role="status" className={styles.noticeSuccess}>
          <strong>You&apos;re on the Gumdrup waitlist!</strong> We saved{" "}
          <strong>{joined.email}</strong> for <strong>{joined.city}</strong> and
          will email you as soon as early access opens.
        </div>

        <Link href="/partner-with-us" className={styles.primaryButton}>
          I own a beauty store
        </Link>

        <Link href="/" className={styles.secondaryButton}>
          Back to homepage
        </Link>
      </div>
    );
  }

  const canSubmit = email.trim().length > 0 && city.trim().length >= 2;

  return (
    <div className={styles.stack}>
      {errorMessage && (
        <div role="alert" className={styles.noticeWarning}>
          <p>{errorMessage}</p>
        </div>
      )}

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <div className={styles.field}>
          <label htmlFor="waitlist-name" className={styles.label}>
            Your name (optional)
          </label>
          <input
            id="waitlist-name"
            name="name"
            type="text"
            autoComplete="name"
            maxLength={100}
            placeholder="e.g. Ada Okonkwo"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={styles.input}
            disabled={submitting}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="waitlist-email" className={styles.label}>
            Email address
          </label>
          <input
            id="waitlist-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={styles.input}
            disabled={submitting}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="waitlist-city" className={styles.label}>
            City
          </label>
          <input
            id="waitlist-city"
            name="city"
            type="text"
            autoComplete="address-level2"
            required
            maxLength={60}
            placeholder="e.g. Abuja, Lagos, Port Harcourt"
            value={city}
            onChange={(event) => setCity(event.target.value)}
            className={styles.input}
            disabled={submitting}
          />
        </div>

        <button
          type="submit"
          className={canSubmit ? styles.primaryButton : styles.secondaryButton}
          disabled={submitting || !canSubmit}
        >
          {submitting ? "Joining waitlist..." : "Join the waitlist"}
        </button>
      </form>
    </div>
  );
}
