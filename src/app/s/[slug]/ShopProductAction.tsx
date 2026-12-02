"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import styles from "./shop.module.css";

type AddResult =
  | { status: "added"; basketName: string; basketSlug: string }
  | { status: "already_there"; basketName: string }
  | { status: "start_basket" }
  | { status: "no_basket_here"; storeName: string };

/**
 * One action per product. Her: Add to my basket (her basket at this store). Anyone else:
 * Gift this, which goes to the woman's Gumdrup page, where gifting works as usual.
 */
export function ShopProductAction({
  slug,
  productId,
  productName,
  mode,
}: {
  slug: string;
  productId: string;
  productName: string;
  mode: "add" | "gift";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AddResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [username, setUsername] = useState("");

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/shop/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, productId }),
      });
      const data = (await res.json().catch(() => null)) as (AddResult & { error?: string }) | null;
      if (res.status === 401) {
        router.push(`/auth/signin?callbackUrl=${encodeURIComponent(`/s/${slug}`)}`);
        return;
      }
      if (!res.ok || !data) {
        setError(data?.error ?? "Couldn't add it right now.");
        return;
      }
      setResult(data);
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function gift(event: FormEvent) {
    event.preventDefault();
    const name = username.trim().replace(/^@/, "").replace(/^.*gumdrup\.com\//i, "").split(/[/?#]/)[0];
    if (name) router.push(`/${encodeURIComponent(name)}`);
  }

  function closeGiftForm() {
    setAsking(false);
    setUsername("");
  }

  if (mode === "add") {
    if (result?.status === "added" || result?.status === "already_there") {
      return (
        <p className={styles.note} role="status">
          {result.status === "added" ? "Added to " : "Already in "}
          {result.basketName}. <Link href="/my-list">View basket</Link>
        </p>
      );
    }
    if (result?.status === "no_basket_here") {
      return (
        <p className={styles.note} role="status">
          None of your baskets is at {result.storeName} yet. <Link href="/my-list">Choose this store for a basket</Link>
        </p>
      );
    }
    if (result?.status === "start_basket") {
      return (
        <p className={styles.note} role="status">
          <Link href="/my-list">Start a basket</Link> first, then add this.
        </p>
      );
    }
    return (
      <>
        <button type="button" className={styles.action} disabled={busy} onClick={() => void add()}>
          {busy ? "Adding…" : "Add to my basket"}
        </button>
        {error && (
          <p className={styles.note} role="alert">
            {error}
          </p>
        )}
      </>
    );
  }

  if (!asking) {
    return (
      <button type="button" className={styles.action} onClick={() => setAsking(true)}>
        Gift this
      </button>
    );
  }
  return (
    <form
      className={styles.giftForm}
      onSubmit={gift}
      onKeyDown={(e) => {
        if (e.key === "Escape") closeGiftForm();
      }}
    >
      <div className={styles.giftFormHeader}>
        <label className={styles.note} htmlFor={`gift-${productId}`}>
          Gifts go through her Gumdrup page. Her username or link:
        </label>
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close gift form"
          onClick={closeGiftForm}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6l-12 12" />
          </svg>
        </button>
      </div>
      <input
        id={`gift-${productId}`}
        className={styles.input}
        autoFocus
        autoComplete="off"
        placeholder="e.g. adaeze"
        aria-label={`Who is ${productName} for?`}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
      />
      <button type="submit" className={styles.action} disabled={!username.trim()}>
        Go to her page
      </button>
    </form>
  );
}
