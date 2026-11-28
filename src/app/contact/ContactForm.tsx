"use client";

import { useState, type FormEvent } from "react";
import styles from "@/components/public-pages.module.css";

type Topic = "general" | "support" | "refund" | "privacy" | "press";

export function ContactForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState<Topic>("general");
  const [orderReference, setOrderReference] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/public/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          topic,
          orderReference: orderReference.trim() || undefined,
          message: message.trim(),
        }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        setError(payload.error ?? "Could not send your message right now.");
        return;
      }
      setSuccess(
        payload.message ??
          "Thanks for reaching out — we've received your message and will reply shortly.",
      );
      setName("");
      setEmail("");
      setTopic("general");
      setOrderReference("");
      setMessage("");
    } catch {
      setError("Network error while sending your message. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      {error && (
        <p className={styles.bannerWarn} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.bannerOk} role="status">
          {success}
        </p>
      )}

      <div className={styles.twoCol}>
        <div className={styles.field}>
          <label htmlFor="contact-name" className={styles.label}>
            Your name
          </label>
          <input
            id="contact-name"
            type="text"
            required
            maxLength={80}
            placeholder="Ada"
            className={styles.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="contact-email" className={styles.label}>
            Your email
          </label>
          <input
            id="contact-email"
            type="email"
            required
            maxLength={254}
            placeholder="you@example.com"
            className={styles.input}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.twoCol}>
        <div className={styles.field}>
          <label htmlFor="contact-topic" className={styles.label}>
            Topic
          </label>
          <select
            id="contact-topic"
            className={styles.input}
            value={topic}
            onChange={(e) => setTopic(e.target.value as Topic)}
          >
            <option value="general">General question</option>
            <option value="support">Care basket or Care Pass support</option>
            <option value="refund">Refund enquiry</option>
            <option value="privacy">Privacy &amp; data request</option>
            <option value="press">Press &amp; brand enquiry</option>
          </select>
        </div>

        <div className={styles.field}>
          <label htmlFor="contact-ref" className={styles.label}>
            Order reference (optional)
          </label>
          <input
            id="contact-ref"
            type="text"
            maxLength={80}
            placeholder="e.g. ord_..."
            className={styles.input}
            value={orderReference}
            onChange={(e) => setOrderReference(e.target.value)}
          />
        </div>
      </div>

      <div className={styles.field}>
        <label htmlFor="contact-message" className={styles.label}>
          Message
        </label>
        <textarea
          id="contact-message"
          required
          minLength={10}
          maxLength={2000}
          placeholder="Tell us how we can help..."
          className={styles.textarea}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>

      <div>
        <button
          type="submit"
          className={styles.primaryBtn}
          disabled={submitting}
        >
          {submitting ? "Sending…" : "Send message"}
        </button>
      </div>
    </form>
  );
}
