"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import type {
  CashierInitiationResultDto,
  CashierLookupResultDto,
  VerifiedReceiptDto,
} from "@/lib/care-pass/service";
import { formatKobo } from "@/lib/money";
import styles from "./partner.module.css";

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

interface CashierRedeemClientProps {
  storeId: string;
  initialPassParam?: string | null;
}

export function CashierRedeemClient({
  storeId,
  initialPassParam = null,
}: CashierRedeemClientProps) {
  const router = useRouter();
  const [rawCode, setRawCode] = useState(initialPassParam ?? "");
  const autoLookedUpRef = useRef(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [lookup, setLookup] = useState<CashierLookupResultDto | null>(null);
  const [amountNaira, setAmountNaira] = useState("");
  const [initiation, setInitiation] =
    useState<CashierInitiationResultDto | null>(null);
  const [pin, setPin] = useState("");
  const [receipt, setReceipt] = useState<VerifiedReceiptDto | null>(null);
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);

  const performPassLookup = useCallback(
    async (codeOrQr: string) => {
      const trimmed = codeOrQr.trim();
      if (!trimmed) return;
      setRedeemError(null);
      setInitiation(null);
      setReceipt(null);
      setRedeemBusy(true);
      try {
        const res = await fetch("/api/partner/redeem/lookup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rawCodeOrQr: trimmed, storeId }),
        });
        const data = await res.json();
        if (!res.ok) {
          setRedeemError(data.error ?? "Could not find that Care Pass.");
          return;
        }
        setLookup(data as CashierLookupResultDto);
      } catch {
        setRedeemError("Network error while looking up Care Pass.");
      } finally {
        setRedeemBusy(false);
      }
    },
    [storeId],
  );

  useEffect(() => {
    if (!initialPassParam || autoLookedUpRef.current) return;
    autoLookedUpRef.current = true;
    void performPassLookup(initialPassParam);
  }, [initialPassParam, performPassLookup]);

  useEffect(() => {
    if (!scannerOpen) return;
    let stream: MediaStream | null = null;
    let frameTimer: number | null = null;
    let cancelled = false;

    async function startScanner() {
      setScannerError(null);
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setScannerError("Camera unavailable. Type the 6-character code below.");
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const Ctor = (
          window as unknown as {
            BarcodeDetector?: new (opts: {
              formats: string[];
            }) => BarcodeDetectorLike;
          }
        ).BarcodeDetector;

        if (!Ctor) {
          setScannerError(
            "Browser QR scanning unsupported. Type the 6-character code below.",
          );
          return;
        }

        const detector = new Ctor({ formats: ["qr_code"] });
        frameTimer = window.setInterval(async () => {
          if (!videoRef.current || cancelled) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const value = codes[0]?.rawValue?.trim();
            if (value) {
              setRawCode(value);
              setScannerOpen(false);
              void performPassLookup(value);
            }
          } catch {
            // Keep scanning on transient frame errors.
          }
        }, 400);
      } catch {
        setScannerError(
          "Could not open camera. Check permissions or type the 6-character code.",
        );
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      if (frameTimer !== null) window.clearInterval(frameTimer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [scannerOpen, performPassLookup]);

  function resetRedeemFlow() {
    setRawCode("");
    setLookup(null);
    setAmountNaira("");
    setInitiation(null);
    setPin("");
    setReceipt(null);
    setRedeemError(null);
    setScannerOpen(false);
  }

  async function handleLookup(event: FormEvent) {
    event.preventDefault();
    await performPassLookup(rawCode);
  }

  async function handleRequestApproval(event: FormEvent) {
    event.preventDefault();
    if (!lookup) return;
    setRedeemError(null);
    const numeric = Number(amountNaira);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setRedeemError("Enter a valid till total in Naira.");
      return;
    }

    setRedeemBusy(true);
    try {
      const res = await fetch("/api/partner/redeem/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawCodeOrQr: lookup.passCode,
          storeId,
          amountKobo: Math.round(numeric * 100),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRedeemError(data.error ?? "Could not request approval.");
        return;
      }
      setInitiation(data as CashierInitiationResultDto);
      setPin("");
    } catch {
      setRedeemError("Network error requesting approval.");
    } finally {
      setRedeemBusy(false);
    }
  }

  async function handleVerifyPin(event: FormEvent) {
    event.preventDefault();
    if (!initiation || initiation.status !== "awaiting_pin") return;
    setRedeemError(null);
    setRedeemBusy(true);
    try {
      const res = await fetch("/api/partner/redeem/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          redemptionId: initiation.redemptionId,
          storeId,
          pin: pin.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRedeemError(data.error ?? "Could not verify PIN.");
        return;
      }
      setReceipt(data as VerifiedReceiptDto);
      setInitiation(null);
      router.refresh();
    } catch {
      setRedeemError("Network error verifying PIN.");
    } finally {
      setRedeemBusy(false);
    }
  }

  return (
    <>
      {redeemError && (
        <p className={styles.bannerWarn} role="alert">
          {redeemError}
        </p>
      )}

      {receipt ? (
        <section className={styles.receiptBox} role="status">
          <span className={styles.kicker} style={{ color: "inherit" }}>
            Verified receipt · {receipt.receiptCode}
          </span>
          <p className={styles.receiptAmount}>
            {formatKobo(receipt.amountKobo)}
          </p>
          <p style={{ margin: 0 }}>
            Approved for <strong>{receipt.recipientFirstName}</strong> ·{" "}
            {formatDateTime(receipt.completedAt)}
          </p>
          {receipt.counterShortfallKobo > 0 && (
            <p style={{ margin: 0 }}>
              Collect <strong>{formatKobo(receipt.counterShortfallKobo)}</strong> from her at the counter.
            </p>
          )}
          <div className={styles.actions} style={{ marginTop: "8px" }}>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={resetRedeemFlow}
            >
              Next customer
            </button>
          </div>
        </section>
      ) : (
        <section className={styles.card}>
          {!lookup ? (
            <>
              <div className={styles.cardTop}>
                <h2 className={styles.cardTitle}>1. Scan or enter Care Pass</h2>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setScannerOpen((prev) => !prev)}
                >
                  {scannerOpen ? "Close camera" : "Scan QR"}
                </button>
              </div>

              {scannerOpen && (
                <div className={styles.scannerWrap}>
                  <video
                    ref={videoRef}
                    className={styles.scannerVideo}
                    muted
                    playsInline
                  />
                  {scannerError && (
                    <p className={styles.bannerInfo}>{scannerError}</p>
                  )}
                </div>
              )}

              <form className={styles.form} onSubmit={handleLookup}>
                <div className={styles.field}>
                  <label htmlFor="pass-code" className={styles.label}>
                    6-character code or QR value
                  </label>
                  <input
                    id="pass-code"
                    type="text"
                    required
                    className={styles.input}
                    placeholder="e.g. GD4K9P"
                    value={rawCode}
                    onChange={(e) => setRawCode(e.target.value)}
                  />
                </div>
                <div className={styles.actions}>
                  <button
                    type="submit"
                    className={styles.primaryBtn}
                    disabled={redeemBusy || rawCode.trim().length < 4}
                  >
                    {redeemBusy ? "Checking…" : "Find Care Pass"}
                  </button>
                </div>
              </form>
            </>
          ) : !initiation ? (
            <>
              <div className={styles.cardTop}>
                <h2 className={styles.cardTitle}>
                  2. Till total for {lookup.recipientFirstName}
                </h2>
                <span className={styles.badgeOk}>Pass {lookup.passCode}</span>
              </div>

              <form className={styles.form} onSubmit={handleRequestApproval}>
                <div className={styles.field}>
                  <label htmlFor="till-amount" className={styles.label}>
                    Till total (₦)
                  </label>
                  <input
                    id="till-amount"
                    type="number"
                    min={1}
                    step="1"
                    required
                    className={styles.input}
                    placeholder="e.g. 8500"
                    value={amountNaira}
                    onChange={(e) => setAmountNaira(e.target.value)}
                  />
                </div>
                <div className={styles.actions}>
                  <button
                    type="submit"
                    className={styles.primaryBtn}
                    disabled={redeemBusy || !amountNaira}
                  >
                    {redeemBusy ? "Requesting…" : "Request PIN"}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={resetRedeemFlow}
                  >
                    Change customer
                  </button>
                </div>
              </form>
            </>
          ) : initiation.status === "insufficient_credits" ? (
            <>
              <div className={styles.cardTop}>
                <h2 className={styles.cardTitle}>No Gumdrup credit here</h2>
                <span className={styles.badgeWarn}>
                  {formatKobo(initiation.requestedAmountKobo)}
                </span>
              </div>
              <p className={styles.bannerInfo} role="status">
                {initiation.message}
              </p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => {
                    setInitiation(null);
                    setAmountNaira("");
                    setRedeemError(null);
                  }}
                >
                  Enter new amount
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={resetRedeemFlow}
                >
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <div className={styles.cardTop}>
                <h2 className={styles.cardTitle}>3. Enter 4-digit PIN</h2>
                <span className={styles.badgeOk}>
                  {formatKobo(initiation.requestedAmountKobo)}
                </span>
              </div>
              {initiation.counterShortfallKobo > 0 && (
                <p className={styles.bannerInfo}>
                  Gumdrup credit covers {formatKobo(initiation.requestedAmountKobo)} of the{" "}
                  {formatKobo(initiation.tillAmountKobo)} till. Collect{" "}
                  <strong>{formatKobo(initiation.counterShortfallKobo)}</strong> at the counter.
                </p>
              )}
              <p className={styles.subtitle}>
                Ask <strong>{initiation.recipientFirstName}</strong> for the
                4-digit PIN on her Care Pass.
              </p>
              <form className={styles.form} onSubmit={handleVerifyPin}>
                <div className={styles.field}>
                  <label htmlFor="pin-input" className={styles.label}>
                    4-digit PIN
                  </label>
                  <input
                    id="pin-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    required
                    className={`${styles.input} ${styles.pinInput}`}
                    placeholder="0000"
                    value={pin}
                    onChange={(e) =>
                      setPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                    }
                  />
                </div>
                <div className={styles.actions}>
                  <button
                    type="submit"
                    className={styles.primaryBtn}
                    disabled={redeemBusy || pin.length !== 4}
                  >
                    {redeemBusy ? "Verifying…" : "Verify & complete"}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setInitiation(null);
                      setPin("");
                      setRedeemError(null);
                    }}
                  >
                    Back
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}
