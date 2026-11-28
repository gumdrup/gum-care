"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { PartnerStorePayoutOverviewDto } from "@/lib/care-pass/payouts";
import type {
  CashierInitiationResultDto,
  CashierLookupResultDto,
  VerifiedReceiptDto,
} from "@/lib/care-pass/service";
import { formatKobo } from "@/lib/money";
import type { AuthorizedPartnerStore } from "@/lib/partner/auth";
import type { CareCategoryDto } from "@/lib/stores/categories";
import type { StoreProductDto } from "@/lib/stores/products";
import {
  deactivatePartnerProductAction,
  submitPartnerProductAction,
  updatePartnerProductPriceAction,
} from "./actions";
import styles from "./partner.module.css";

export type PartnerTabKey = "redeem" | "products" | "payouts";

interface PartnerPortalClientProps {
  initialTab: PartnerTabKey;
  initialPassParam?: string | null;
  actorEmail: string;
  isRootAdmin: boolean;
  stores: AuthorizedPartnerStore[];
  activeStore: AuthorizedPartnerStore;
  slotLimit: number;
  categories: CareCategoryDto[];
  initialProducts: StoreProductDto[];
  initialPayoutOverview: PartnerStorePayoutOverviewDto;
  signOutAction: () => Promise<void>;
}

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

export function PartnerPortalClient({
  initialTab,
  initialPassParam = null,
  actorEmail,
  isRootAdmin,
  stores,
  activeStore,
  slotLimit,
  categories,
  initialProducts,
  initialPayoutOverview,
  signOutAction,
}: PartnerPortalClientProps) {
  const router = useRouter();
  const [tab, setTab] = useState<PartnerTabKey>(initialTab);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Cashier Redeem state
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

  // Store Products state
  const [products, setProducts] = useState<StoreProductDto[]>(initialProducts);
  const [prodName, setProdName] = useState("");
  const [prodBrand, setProdBrand] = useState("");
  const [prodCategoryId, setProdCategoryId] = useState(categories[0]?.id ?? "");
  const [prodDesc, setProdDesc] = useState("");
  const [prodPriceNaira, setProdPriceNaira] = useState("");
  const [prodPhotoUrl, setProdPhotoUrl] = useState("");
  const [replaceId, setReplaceId] = useState("");
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [prodError, setProdError] = useState<string | null>(null);
  const [prodSuccess, setProdSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const activeSlotsUsed = products.filter(
    (p) =>
      p.active &&
      (p.approvalStatus === "approved" || p.approvalStatus === "pending"),
  ).length;
  const slotsFull = activeSlotsUsed >= slotLimit;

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
          body: JSON.stringify({
            rawCodeOrQr: trimmed,
            storeId: activeStore.id,
          }),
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
    [activeStore.id],
  );

  // Auto-lookup when opened via a scanned Care Pass QR URL (?pass=...)
  useEffect(() => {
    if (!initialPassParam || autoLookedUpRef.current) return;
    autoLookedUpRef.current = true;
    void performPassLookup(initialPassParam);
  }, [initialPassParam, performPassLookup]);

  // Camera QR Scanner lifecycle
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
        setScannerError(
          "Camera access is not available on this device. Enter the 6-character code instead.",
        );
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
            "Camera opened, but this browser does not support built-in QR decoding. Type the customer's 6-character code below.",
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
          "Could not open camera. Check permissions or type the 6-character code below.",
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
          storeId: activeStore.id,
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
      setRedeemError("Network error while requesting approval.");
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
          storeId: activeStore.id,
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
      setRedeemError("Network error while verifying PIN.");
    } finally {
      setRedeemBusy(false);
    }
  }

  function handleSubmitProduct(event: FormEvent) {
    event.preventDefault();
    setProdError(null);
    setProdSuccess(null);
    const naira = Number(prodPriceNaira);
    if (!Number.isFinite(naira) || naira <= 0) {
      setProdError("Enter a valid shelf price in Naira.");
      return;
    }

    startTransition(async () => {
      const res = await submitPartnerProductAction({
        storeId: activeStore.id,
        categoryId: prodCategoryId,
        name: prodName.trim(),
        brandName: prodBrand.trim() || null,
        description: prodDesc.trim(),
        photoUrl: prodPhotoUrl.trim(),
        priceKobo: Math.round(naira * 100),
        replaceProductId: slotsFull ? replaceId : undefined,
      });
      if (!res.ok) {
        setProdError(res.error);
        return;
      }
      setProducts(res.products);
      setProdName("");
      setProdBrand("");
      setProdDesc("");
      setProdPriceNaira("");
      setProdPhotoUrl("");
      setReplaceId("");
      setProdSuccess(res.message);
    });
  }

  function handleUpdatePrice(product: StoreProductDto) {
    setProdError(null);
    setProdSuccess(null);
    const raw = priceDrafts[product.id];
    const naira = Number(raw);
    if (!Number.isFinite(naira) || naira <= 0) {
      setProdError("Enter a valid shelf price in Naira.");
      return;
    }

    startTransition(async () => {
      const res = await updatePartnerProductPriceAction({
        storeId: activeStore.id,
        productId: product.id,
        priceKobo: Math.round(naira * 100),
      });
      if (!res.ok) {
        setProdError(res.error);
        return;
      }
      setProducts(res.products);
      setProdSuccess(res.message);
    });
  }

  function handleDeactivate(productId: string) {
    setProdError(null);
    setProdSuccess(null);
    startTransition(async () => {
      const res = await deactivatePartnerProductAction({
        storeId: activeStore.id,
        productId,
      });
      if (!res.ok) {
        setProdError(res.error);
        return;
      }
      setProducts(res.products);
      setProdSuccess(res.message);
    });
  }

  const tabMeta: Record<PartnerTabKey, { title: string; subtitle: string }> = {
    redeem: {
      title: "Cashier Redemption",
      subtitle:
        "Scan the customer's Care Pass QR or enter her 6-character code, enter the till total, and verify her single-use 4-digit PIN.",
    },
    products: {
      title: "Store Products",
      subtitle:
        "Submit products into Gumdrup's care categories for review. Once approved, update shelf prices anytime without re-approval.",
    },
    payouts: {
      title: "Store Payouts",
      subtitle:
        "You receive 100% of every verified Care Pass redemption (0% Gumdrup commission) directly to your store bank account.",
    },
  };

  return (
    <div className={styles.shell}>
      <header className={styles.mobileBar}>
        <button
          type="button"
          className={styles.menuBtn}
          aria-label="Open partner menu"
          onClick={() => setDrawerOpen(true)}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        <Link href="/partner" className={styles.brandLockup}>
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={82}
            height={36}
            priority
          />
          <span>Partner</span>
        </Link>
        <span className={styles.pill}>{tab}</span>
      </header>

      {drawerOpen && (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="Close menu"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <div className={styles.layoutBody}>
        <aside
          className={
            drawerOpen
              ? `${styles.sidebar} ${styles.sidebarOpen}`
              : styles.sidebar
          }
          aria-label="Partner portal navigation"
        >
          <div className={styles.sidebarHeader}>
            <Link href="/partner" className={styles.brandLockup}>
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={90}
                height={40}
                priority
              />
              <span>Partner</span>
            </Link>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label="Close menu"
              onClick={() => setDrawerOpen(false)}
            >
              ✕
            </button>
          </div>

          <div className={styles.storeBox}>
            <span className={styles.storeName}>{activeStore.displayName}</span>
            <span className={styles.storeMeta}>
              {activeStore.area}, {activeStore.city}
            </span>
            <span className={styles.storeMeta}>{actorEmail}</span>
            {stores.length > 1 && (
              <select
                aria-label="Switch partner store"
                className={styles.input}
                value={activeStore.id}
                onChange={(e) => {
                  router.push(
                    `/partner?tab=${tab}&storeId=${encodeURIComponent(e.target.value)}`,
                  );
                }}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName}
                  </option>
                ))}
              </select>
            )}
          </div>

          <nav className={styles.navList}>
            <button
              type="button"
              className={
                tab === "redeem"
                  ? `${styles.navBtn} ${styles.navBtnActive}`
                  : styles.navBtn
              }
              onClick={() => {
                setTab("redeem");
                setDrawerOpen(false);
              }}
            >
              <span>Cashier Redeem</span>
            </button>
            <button
              type="button"
              className={
                tab === "products"
                  ? `${styles.navBtn} ${styles.navBtnActive}`
                  : styles.navBtn
              }
              onClick={() => {
                setTab("products");
                setDrawerOpen(false);
              }}
            >
              <span>Store Products</span>
              <span className={styles.badgeNeutral}>
                {activeSlotsUsed}/{slotLimit}
              </span>
            </button>
            <button
              type="button"
              className={
                tab === "payouts"
                  ? `${styles.navBtn} ${styles.navBtnActive}`
                  : styles.navBtn
              }
              onClick={() => {
                setTab("payouts");
                setDrawerOpen(false);
              }}
            >
              <span>Store Payouts</span>
            </button>
            {isRootAdmin && (
              <Link href="/admin" className={styles.navBtn}>
                <span>Root Admin</span>
              </Link>
            )}
          </nav>

          <div className={styles.sidebarFooter}>
            <ThemeToggle variant="bg" />
            <form action={signOutAction}>
              <button type="submit" className={styles.signOutBtn}>
                Sign out
              </button>
            </form>
          </div>
        </aside>

        <main className={styles.main}>
          <header className={styles.intro}>
            <span className={styles.kicker}>
              Partner Store Portal · {activeStore.displayName}
            </span>
            <h1 className={styles.title}>{tabMeta[tab].title}</h1>
            <p className={styles.subtitle}>{tabMeta[tab].subtitle}</p>
          </header>

          {/* TAB 1: CASHIER REDEEM */}
          {tab === "redeem" && (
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
                    Approved for <strong>{receipt.recipientFirstName}</strong>{" "}
                    at <strong>{receipt.storeName}</strong> ·{" "}
                    {formatDateTime(receipt.completedAt)}.
                  </p>
                  <p style={{ margin: 0, fontSize: "0.86rem" }}>
                    100% of this amount is queued automatically for your store
                    bank payout.
                  </p>
                  <div className={styles.actions} style={{ marginTop: "8px" }}>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      onClick={resetRedeemFlow}
                    >
                      Serve next customer
                    </button>
                  </div>
                </section>
              ) : (
                <section className={styles.card}>
                  {!lookup ? (
                    <>
                      <div className={styles.cardTop}>
                        <h2 className={styles.cardTitle}>
                          1. Scan QR or enter 6-character code
                        </h2>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => setScannerOpen((prev) => !prev)}
                        >
                          {scannerOpen ? "Close camera" : "Scan QR with camera"}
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
                            Customer Care Pass code or scanned QR value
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
                            {redeemBusy ? "Checking pass…" : "Find Care Pass"}
                          </button>
                        </div>
                      </form>
                    </>
                  ) : !initiation ? (
                    <>
                      <div className={styles.cardTop}>
                        <h2 className={styles.cardTitle}>
                          2. Enter till total for {lookup.recipientFirstName}
                        </h2>
                        <span className={styles.badgeOk}>
                          Pass {lookup.passCode}
                        </span>
                      </div>

                      <form
                        className={styles.form}
                        onSubmit={handleRequestApproval}
                      >
                        <div className={styles.field}>
                          <label htmlFor="till-amount" className={styles.label}>
                            Till total (₦ Naira)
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
                            {redeemBusy
                              ? "Requesting approval…"
                              : "Request approval"}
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
                        <h2 className={styles.cardTitle}>
                          Adjust or split amount
                        </h2>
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
                        <h2 className={styles.cardTitle}>
                          3. Enter customer&apos;s 4-digit PIN
                        </h2>
                        <span className={styles.badgeOk}>
                          {formatKobo(initiation.requestedAmountKobo)}
                        </span>
                      </div>
                      <p className={styles.subtitle}>
                        Ask <strong>{initiation.recipientFirstName}</strong> for
                        the single-use 4-digit PIN displayed on her Gumdrup Care
                        Pass (expires in 2 minutes).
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
                              setPin(
                                e.target.value.replace(/\D/g, "").slice(0, 4),
                              )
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
                            Enter new amount
                          </button>
                        </div>
                      </form>
                    </>
                  )}
                </section>
              )}
            </>
          )}

          {/* TAB 2: STORE PRODUCTS */}
          {tab === "products" && (
            <>
              {prodError && (
                <p className={styles.bannerWarn} role="alert">
                  {prodError}
                </p>
              )}
              {prodSuccess && (
                <p className={styles.bannerOk} role="status">
                  {prodSuccess}
                </p>
              )}

              <section className={styles.card}>
                <div className={styles.cardTop}>
                  <h2 className={styles.cardTitle}>Submit a care product</h2>
                  <span
                    className={slotsFull ? styles.badgeWarn : styles.badgeOk}
                  >
                    {activeSlotsUsed} / {slotLimit} slots used
                  </span>
                </div>

                <form className={styles.form} onSubmit={handleSubmitProduct}>
                  <div className={styles.twoCol}>
                    <div className={styles.field}>
                      <label htmlFor="p-name" className={styles.label}>
                        Product name
                      </label>
                      <input
                        id="p-name"
                        type="text"
                        required
                        className={styles.input}
                        placeholder="e.g. Always Ultra Night Pads"
                        value={prodName}
                        onChange={(e) => setProdName(e.target.value)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label htmlFor="p-cat" className={styles.label}>
                        Gumdrup category
                      </label>
                      <select
                        id="p-cat"
                        className={styles.input}
                        value={prodCategoryId}
                        onChange={(e) => setProdCategoryId(e.target.value)}
                      >
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className={styles.twoCol}>
                    <div className={styles.field}>
                      <label htmlFor="p-brand" className={styles.label}>
                        Brand (optional)
                      </label>
                      <input
                        id="p-brand"
                        type="text"
                        className={styles.input}
                        placeholder="e.g. Always, Kotex, Nivea"
                        value={prodBrand}
                        onChange={(e) => setProdBrand(e.target.value)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label htmlFor="p-price" className={styles.label}>
                        Shelf price (₦ Naira)
                      </label>
                      <input
                        id="p-price"
                        type="number"
                        min={1}
                        required
                        className={styles.input}
                        placeholder="e.g. 2500"
                        value={prodPriceNaira}
                        onChange={(e) => setProdPriceNaira(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.twoCol}>
                    <div className={styles.field}>
                      <label htmlFor="p-desc" className={styles.label}>
                        Short description (optional)
                      </label>
                      <input
                        id="p-desc"
                        type="text"
                        maxLength={240}
                        className={styles.input}
                        placeholder="Pack of 8, cotton-soft top layer"
                        value={prodDesc}
                        onChange={(e) => setProdDesc(e.target.value)}
                      />
                    </div>
                    <div className={styles.field}>
                      <label htmlFor="p-photo" className={styles.label}>
                        Product photo URL (optional)
                      </label>
                      <input
                        id="p-photo"
                        type="url"
                        className={styles.input}
                        placeholder="https://..."
                        value={prodPhotoUrl}
                        onChange={(e) => setProdPhotoUrl(e.target.value)}
                      />
                    </div>
                  </div>

                  {slotsFull && (
                    <div className={styles.field}>
                      <label htmlFor="p-replace" className={styles.label}>
                        Slots are full ({activeSlotsUsed}/{slotLimit}) — pick an
                        existing item to replace
                      </label>
                      <select
                        id="p-replace"
                        required
                        className={styles.input}
                        value={replaceId}
                        onChange={(e) => setReplaceId(e.target.value)}
                      >
                        <option value="">Choose product to deactivate…</option>
                        {products
                          .filter(
                            (p) =>
                              p.active &&
                              (p.approvalStatus === "approved" ||
                                p.approvalStatus === "pending"),
                          )
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatKobo(p.priceKobo)})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div className={styles.actions}>
                    <button
                      type="submit"
                      className={styles.primaryBtn}
                      disabled={isPending || categories.length === 0}
                    >
                      {isPending
                        ? "Submitting…"
                        : slotsFull
                          ? "Replace & submit for review"
                          : "Submit for Gumdrup review"}
                    </button>
                  </div>
                </form>
              </section>

              <section className={styles.card}>
                <h2 className={styles.cardTitle}>
                  Your store catalogue ({products.length})
                </h2>

                {products.length === 0 ? (
                  <p className={styles.subtitle}>
                    No products submitted yet. Add your first care product
                    above.
                  </p>
                ) : (
                  <div className={styles.list}>
                    {products.map((product) => (
                      <div key={product.id} className={styles.listRow}>
                        <div>
                          <strong>{product.name}</strong>{" "}
                          <span
                            className={
                              !product.active
                                ? styles.badgeNeutral
                                : product.approvalStatus === "approved"
                                  ? styles.badgeOk
                                  : styles.badgeWarn
                            }
                          >
                            {!product.active
                              ? "Inactive"
                              : product.approvalStatus}
                          </span>
                          <div className={styles.storeMeta}>
                            {product.categoryName} · Current price:{" "}
                            <strong>{formatKobo(product.priceKobo)}</strong>
                            {product.rejectionReason
                              ? ` · Note: ${product.rejectionReason}`
                              : ""}
                          </div>
                        </div>

                        {product.active && (
                          <div className={styles.priceEditRow}>
                            <input
                              type="number"
                              min={1}
                              aria-label={`New price in Naira for ${product.name}`}
                              className={styles.priceInputSmall}
                              placeholder={String(
                                Math.round(product.priceKobo / 100),
                              )}
                              value={priceDrafts[product.id] ?? ""}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({
                                  ...prev,
                                  [product.id]: e.target.value,
                                }))
                              }
                            />
                            <button
                              type="button"
                              className={styles.secondaryBtn}
                              disabled={isPending || !priceDrafts[product.id]}
                              onClick={() => handleUpdatePrice(product)}
                            >
                              Update ₦
                            </button>
                            <button
                              type="button"
                              className={styles.secondaryBtn}
                              disabled={isPending}
                              onClick={() => handleDeactivate(product.id)}
                            >
                              Deactivate
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {/* TAB 3: STORE PAYOUTS */}
          {tab === "payouts" && (
            <>
              <div className={styles.metricsGrid}>
                <div className={styles.metricCard}>
                  <span className={styles.label}>Pending payout (100%)</span>
                  <span className={styles.metricValue}>
                    {formatKobo(initialPayoutOverview.pendingTotalKobo)}
                  </span>
                  <span className={styles.storeMeta}>
                    {initialPayoutOverview.pendingRedemptions.length} verified{" "}
                    {initialPayoutOverview.pendingRedemptions.length === 1
                      ? "sale"
                      : "sales"}
                  </span>
                </div>
                <div className={styles.metricCard}>
                  <span className={styles.label}>Paid out to date</span>
                  <span className={styles.metricValue}>
                    {formatKobo(initialPayoutOverview.settledTotalKobo)}
                  </span>
                  <span className={styles.storeMeta}>
                    {initialPayoutOverview.bankName} ••••
                    {initialPayoutOverview.bankLast4}
                  </span>
                </div>
              </div>

              <section className={styles.card}>
                <h2 className={styles.cardTitle}>
                  Pending Care Pass redemptions
                </h2>
                {initialPayoutOverview.pendingRedemptions.length === 0 ? (
                  <p className={styles.subtitle}>
                    No unpaid redemptions queued right now. Every verified Care
                    Pass sale appears here immediately at 100% value.
                  </p>
                ) : (
                  <div className={styles.list}>
                    {initialPayoutOverview.pendingRedemptions.map((item) => (
                      <div key={item.id} className={styles.listRow}>
                        <div>
                          <strong>{item.receiptCode}</strong> ·{" "}
                          {item.recipientFirstName}
                          <div className={styles.storeMeta}>
                            {formatDateTime(item.completedAt)}
                          </div>
                        </div>
                        <strong>{formatKobo(item.amountKobo)}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className={styles.card}>
                <h2 className={styles.cardTitle}>Bank payout history</h2>
                {initialPayoutOverview.payoutHistory.length === 0 ? (
                  <p className={styles.subtitle}>
                    Completed bank transfers from Gumdrup will appear here with
                    their transfer references.
                  </p>
                ) : (
                  <div className={styles.list}>
                    {initialPayoutOverview.payoutHistory.map((batch) => (
                      <div key={batch.id} className={styles.listRow}>
                        <div>
                          <strong>{batch.bankTransferReference}</strong>{" "}
                          <span className={styles.badgeOk}>Paid</span>
                          <div className={styles.storeMeta}>
                            {batch.redemptionCount}{" "}
                            {batch.redemptionCount === 1
                              ? "redemption"
                              : "redemptions"}{" "}
                            · {formatDateTime(batch.paidAt)}
                          </div>
                        </div>
                        <strong>{formatKobo(batch.totalAmountKobo)}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
