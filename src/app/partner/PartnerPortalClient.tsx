"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type DragEvent,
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
import type {
  PartnerAlertPollDto,
  PartnerDeliveryOrderDto,
} from "@/lib/personal-shopper/service";
import type { CareCategoryDto } from "@/lib/stores/categories";
import type { StoreProductDto } from "@/lib/stores/products";
import {
  deactivatePartnerProductAction,
  refreshPartnerDeliveriesAction,
  submitPartnerProductAction,
  updatePartnerProductPriceAction,
} from "./actions";
import { PartnerDeliveriesTab } from "./PartnerDeliveriesTab";
import styles from "./partner.module.css";

export type PartnerTabKey = "redeem" | "deliveries" | "products" | "payouts";

interface PartnerPortalClientProps {
  initialTab: PartnerTabKey;
  initialPassParam?: string | null;
  actorEmail: string;
  isRootAdmin: boolean;
  isManager: boolean;
  stores: AuthorizedPartnerStore[];
  activeStore: AuthorizedPartnerStore;
  slotLimit: number;
  categories: CareCategoryDto[];
  initialProducts: StoreProductDto[];
  initialPayoutOverview: PartnerStorePayoutOverviewDto | null;
  initialDeliveries: PartnerDeliveryOrderDto[];
  signOutAction: () => Promise<void>;
}

function playDeliveryAlertChime() {
  if (typeof window === "undefined") return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // Gentle E5 -> A5 bell chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.16, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.36);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Browser autoplay policy may block audio before user gesture.
  }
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
  isManager,
  stores,
  activeStore,
  slotLimit,
  categories,
  initialProducts,
  initialPayoutOverview,
  initialDeliveries,
  signOutAction,
}: PartnerPortalClientProps) {
  const router = useRouter();
  const [tab, setTab] = useState<PartnerTabKey>(initialTab);
  const [payoutSubTab, setPayoutSubTab] = useState<
    "redemptions" | "deliveries" | "history"
  >("redemptions");
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Deliveries & 3-Layer Alert state
  const [deliveries, setDeliveries] =
    useState<PartnerDeliveryOrderDto[]>(initialDeliveries);
  const [unclaimedCount, setUnclaimedCount] = useState(
    () => initialDeliveries.filter((d) => d.status === "open").length,
  );
  const [soundAlertsOn, setSoundAlertsOn] = useState(false);
  const [browserPushGranted, setBrowserPushGranted] = useState(
    () =>
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted",
  );
  const lastAlertKeyRef = useRef<string | null>(
    initialDeliveries.find((d) => d.status === "open")?.id ?? null,
  );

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
  const [importUrlDraft, setImportUrlDraft] = useState("");
  const [showUrlImport, setShowUrlImport] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [isDragOverPhoto, setIsDragOverPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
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

  async function uploadProductImageFile(file: File) {
    setProdError(null);
    setProdSuccess(null);
    setUploadingPhoto(true);
    try {
      const formData = new FormData();
      formData.set("storeId", activeStore.id);
      formData.set("file", file);
      const res = await fetch("/api/partner/products/image", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setProdError(data.error ?? "Could not upload product photo.");
        return;
      }
      setProdPhotoUrl(data.url);
      setImportUrlDraft("");
      setShowUrlImport(false);
      setProdSuccess("Product photo uploaded to Gumdrup storage.");
    } catch {
      setProdError("Network error uploading product photo.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleProductFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await uploadProductImageFile(file);
  }

  function handleProductDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!uploadingPhoto && !isPending) {
      setIsDragOverPhoto(true);
    }
  }

  function handleProductDragLeave(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOverPhoto(false);
  }

  async function handleProductDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOverPhoto(false);
    if (uploadingPhoto || isPending) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    await uploadProductImageFile(file);
  }

  async function handleImportProductImageUrl() {
    const raw = importUrlDraft.trim();
    if (!raw) return;
    setProdError(null);
    setProdSuccess(null);
    setUploadingPhoto(true);
    try {
      const res = await fetch("/api/partner/products/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: activeStore.id, imageUrl: raw }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setProdError(data.error ?? "Could not import image from that URL.");
        return;
      }
      setProdPhotoUrl(data.url);
      setImportUrlDraft("");
      setShowUrlImport(false);
      setProdSuccess("Image downloaded and saved permanently to Gumdrup.");
    } catch {
      setProdError("Network error importing product image URL.");
    } finally {
      setUploadingPhoto(false);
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
        photoUrl: prodPhotoUrl.trim() || importUrlDraft.trim(),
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
      setImportUrlDraft("");
      setShowUrlImport(false);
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

  // Layer 2 In-Dashboard 12-second Alert Polling + Audio Chime + Browser Notification
  useEffect(() => {
    let mounted = true;
    const pollAlerts = async () => {
      try {
        const res = await fetch(
          `/api/partner/alerts?storeId=${encodeURIComponent(activeStore.id)}`,
          { cache: "no-store" },
        );
        if (!res.ok || !mounted) return;
        const data = (await res.json()) as PartnerAlertPollDto;
        if (!mounted) return;

        setUnclaimedCount(data.unclaimedCount);
        const latestId = data.unclaimedOrders[0]?.id ?? null;

        if (data.unclaimedCount > 0) {
          const isBrandNew = latestId && latestId !== lastAlertKeyRef.current;
          if (isBrandNew) {
            lastAlertKeyRef.current = latestId;
            if (soundAlertsOn) {
              playDeliveryAlertChime();
            }
            if (
              browserPushGranted &&
              typeof window !== "undefined" &&
              "Notification" in window
            ) {
              try {
                new Notification("New Gumdrup Personal Shopper Delivery!", {
                  body: `${data.unclaimedCount} unclaimed ${data.unclaimedCount === 1 ? "order" : "orders"} waiting in ${activeStore.displayName}.`,
                });
              } catch {
                // Ignore browser notification exceptions.
              }
            }
            const refreshed = await refreshPartnerDeliveriesAction({
              storeId: activeStore.id,
            });
            if (mounted && refreshed.ok) {
              setDeliveries(refreshed.deliveries);
            }
          } else if (soundAlertsOn) {
            playDeliveryAlertChime();
          }
        } else {
          lastAlertKeyRef.current = null;
        }
      } catch {
        // Keep polling quietly on transient network errors.
      }
    };

    const intervalId = window.setInterval(pollAlerts, 60_000);
    return () => {
      mounted = false;
      window.clearInterval(intervalId);
    };
  }, [
    activeStore.id,
    activeStore.displayName,
    soundAlertsOn,
    browserPushGranted,
  ]);

  // Dynamic browser tab title indicator for unclaimed Personal Shopper orders
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title =
      unclaimedCount > 0
        ? `(${unclaimedCount}) New Delivery! · Gumdrup Partner`
        : `Partner Portal · ${activeStore.displayName} · Gumdrup`;
  }, [unclaimedCount, activeStore.displayName]);

  async function handleToggleSoundAlerts() {
    const next = !soundAlertsOn;
    setSoundAlertsOn(next);
    if (next) {
      playDeliveryAlertChime();
    }
  }

  async function handleEnableBrowserNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const permission = await Notification.requestPermission();
    setBrowserPushGranted(permission === "granted");
  }

  const tabMeta: Record<PartnerTabKey, { title: string; subtitle: string }> = {
    redeem: {
      title: "Cashier Redemption",
      subtitle:
        "Scan the customer's Care Pass QR or enter her 6-character code, enter the till total, and verify her single-use 4-digit PIN.",
    },
    deliveries: {
      title: "Personal Shopper Deliveries",
      subtitle:
        "Claim paid Personal Shopper orders, confirm drop-off address & swaps with the customer, verify till spend with her 4-digit PIN, and earn concierge + delivery payouts.",
    },
    products: {
      title: "Store Products",
      subtitle: isManager
        ? "Submit products into Gumdrup's care categories for review. Once approved, update shelf prices anytime without re-approval."
        : "Browse your branch's approved Gumdrup care catalogue and current shelf prices. Only store managers can add or edit products.",
    },
    payouts: {
      title: "Store Payouts",
      subtitle:
        "You receive 100% of every verified Care Pass redemption plus concierge and delivery allowances for completed Personal Shopper deliveries.",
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
            width={41}
            height={18}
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
            <div className={styles.storeNameRow}>
              <span className={styles.storeName}>
                {activeStore.displayName}
              </span>
              <span
                className={isManager ? styles.badgeOk : styles.badgeNeutral}
              >
                {isManager ? "Manager" : "Staff"}
              </span>
            </div>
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
                tab === "deliveries"
                  ? `${styles.navBtn} ${styles.navBtnActive}`
                  : styles.navBtn
              }
              onClick={() => {
                setTab("deliveries");
                setDrawerOpen(false);
              }}
            >
              <span>Deliveries</span>
              {unclaimedCount > 0 && (
                <span className={styles.badgeWarn}>{unclaimedCount}</span>
              )}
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
            {isManager && (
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
            )}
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
          {/* Layer 2 Alert Controls & Unclaimed Delivery Banner */}
          <div className={styles.alertControlsBar}>
            <div className={styles.actions}>
              <button
                type="button"
                className={
                  soundAlertsOn ? styles.primaryBtn : styles.secondaryBtn
                }
                onClick={handleToggleSoundAlerts}
              >
                {soundAlertsOn ? "Sound alerts on" : "Turn sound alerts on"}
              </button>
              {!browserPushGranted && (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={handleEnableBrowserNotifications}
                >
                  Enable browser alerts
                </button>
              )}
            </div>
          </div>

          {unclaimedCount > 0 && (
            <div className={styles.urgentAlertBanner} role="alert">
              <div>
                <strong>
                  {unclaimedCount} unclaimed Personal Shopper{" "}
                  {unclaimedCount === 1 ? "delivery" : "deliveries"} waiting!
                </strong>
                <div className={styles.storeMeta}>
                  Claim within 20 minutes before escalation alerts go out.
                </div>
              </div>
              {tab !== "deliveries" && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => setTab("deliveries")}
                >
                  Open Deliveries Queue
                </button>
              )}
            </div>
          )}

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

          {/* TAB 2: PERSONAL SHOPPER DELIVERIES */}
          {tab === "deliveries" && (
            <PartnerDeliveriesTab
              storeId={activeStore.id}
              deliveries={deliveries}
              onDeliveriesChange={(next) => {
                setDeliveries(next);
                setUnclaimedCount(
                  next.filter((d) => d.status === "open").length,
                );
              }}
            />
          )}

          {/* TAB 3: STORE PRODUCTS */}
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

              {!isManager ? (
                <p className={styles.bannerInfo} role="note">
                  <strong>View-only catalogue:</strong> You can reference live
                  branch products and prices below. Ask your store manager to
                  submit new items, update shelf prices, or deactivate products.
                </p>
              ) : (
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
                        <span className={styles.label}>
                          Product photo (max 5 MB)
                        </span>
                        <input
                          ref={photoInputRef}
                          id="p-photo-file"
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          disabled={uploadingPhoto || isPending}
                          className={styles.srOnlyInput}
                          onChange={handleProductFileUpload}
                        />

                        {prodPhotoUrl ? (
                          <div className={styles.uploadPreviewCard}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={prodPhotoUrl}
                              alt="Uploaded product preview"
                              className={styles.uploadThumb}
                            />
                            <div className={styles.uploadMeta}>
                              <span className={styles.badgeOk}>
                                Saved on Gumdrup
                              </span>
                              <div className={styles.uploadActionsRow}>
                                <button
                                  type="button"
                                  className={styles.linkBtn}
                                  disabled={uploadingPhoto || isPending}
                                  onClick={() => photoInputRef.current?.click()}
                                >
                                  Replace photo
                                </button>
                                <span className={styles.storeMeta}>·</span>
                                <button
                                  type="button"
                                  className={styles.linkBtn}
                                  disabled={uploadingPhoto || isPending}
                                  onClick={() => setProdPhotoUrl("")}
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className={styles.uploadBox}>
                            <label
                              htmlFor="p-photo-file"
                              className={
                                isDragOverPhoto
                                  ? `${styles.dropzone} ${styles.dropzoneActive}`
                                  : styles.dropzone
                              }
                              onDragEnter={handleProductDragOver}
                              onDragOver={handleProductDragOver}
                              onDragLeave={handleProductDragLeave}
                              onDrop={handleProductDrop}
                            >
                              <span
                                className={styles.dropzoneIcon}
                                aria-hidden="true"
                              >
                                <svg
                                  width="22"
                                  height="22"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.9"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                  <polyline points="17 8 12 3 7 8" />
                                  <line x1="12" y1="3" x2="12" y2="15" />
                                </svg>
                              </span>
                              <span className={styles.dropzoneTitle}>
                                {uploadingPhoto
                                  ? "Optimising & uploading photo…"
                                  : isDragOverPhoto
                                    ? "Drop photo to upload"
                                    : "Drop a product photo here, or tap to browse"}
                              </span>
                              <span className={styles.dropzoneHint}>
                                JPG, PNG, or WebP · Auto-converted to WebP on
                                Gumdrup
                              </span>
                            </label>

                            <div className={styles.uploadFooter}>
                              <button
                                type="button"
                                className={styles.linkBtn}
                                onClick={() => setShowUrlImport((v) => !v)}
                              >
                                {showUrlImport
                                  ? "Hide URL import"
                                  : "Or import from an image URL"}
                              </button>
                            </div>

                            {showUrlImport && (
                              <div className={styles.priceEditRow}>
                                <input
                                  type="url"
                                  className={styles.input}
                                  placeholder="https://..."
                                  value={importUrlDraft}
                                  onChange={(e) =>
                                    setImportUrlDraft(e.target.value)
                                  }
                                />
                                <button
                                  type="button"
                                  className={styles.secondaryBtn}
                                  disabled={
                                    uploadingPhoto || !importUrlDraft.trim()
                                  }
                                  onClick={handleImportProductImageUrl}
                                >
                                  {uploadingPhoto ? "Importing…" : "Import"}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {slotsFull && (
                      <div className={styles.field}>
                        <label htmlFor="p-replace" className={styles.label}>
                          Slots are full ({activeSlotsUsed}/{slotLimit}) — pick
                          an existing item to replace
                        </label>
                        <select
                          id="p-replace"
                          required
                          className={styles.input}
                          value={replaceId}
                          onChange={(e) => setReplaceId(e.target.value)}
                        >
                          <option value="">
                            Choose product to deactivate…
                          </option>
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
                        disabled={
                          isPending || uploadingPhoto || categories.length === 0
                        }
                      >
                        {uploadingPhoto
                          ? "Uploading photo…"
                          : isPending
                            ? "Submitting…"
                            : slotsFull
                              ? "Replace & submit for review"
                              : "Submit for Gumdrup review"}
                      </button>
                    </div>
                  </form>
                </section>
              )}

              <section className={styles.card}>
                <div className={styles.cardTop}>
                  <h2 className={styles.cardTitle}>
                    Your store catalogue ({products.length})
                  </h2>
                  {!isManager && (
                    <span className={styles.badgeNeutral}>View only</span>
                  )}
                </div>

                {products.length === 0 ? (
                  <p className={styles.subtitle}>
                    {isManager
                      ? "No products submitted yet. Add your first care product above."
                      : "No products listed for this branch yet."}
                  </p>
                ) : (
                  <div className={styles.list}>
                    {products.map((product) => (
                      <div key={product.id} className={styles.listRow}>
                        <div className={styles.productRowInfo}>
                          {product.photoUrl ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={product.photoUrl}
                              alt={product.name}
                              className={styles.catalogThumb}
                            />
                          ) : (
                            <div
                              className={styles.catalogThumbPlaceholder}
                              aria-hidden="true"
                            >
                              {product.name.slice(0, 1).toUpperCase()}
                            </div>
                          )}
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
                        </div>

                        {isManager && product.active && (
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

          {/* TAB 3: STORE PAYOUTS (Managers only) */}
          {tab === "payouts" && isManager && initialPayoutOverview && (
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
                    {initialPayoutOverview.pendingDeliveries.length > 0
                      ? ` · ${initialPayoutOverview.pendingDeliveries.length} Personal Shopper ${initialPayoutOverview.pendingDeliveries.length === 1 ? "delivery" : "deliveries"}`
                      : ""}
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

              <div
                className={styles.subTabBar}
                role="tablist"
                aria-label="Store payout sections"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={payoutSubTab === "redemptions"}
                  className={
                    payoutSubTab === "redemptions"
                      ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
                      : styles.subTabBtn
                  }
                  onClick={() => setPayoutSubTab("redemptions")}
                >
                  <span>Pending Redemptions</span>
                  <span className={styles.badgeNeutral}>
                    {initialPayoutOverview.pendingRedemptions.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={payoutSubTab === "deliveries"}
                  className={
                    payoutSubTab === "deliveries"
                      ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
                      : styles.subTabBtn
                  }
                  onClick={() => setPayoutSubTab("deliveries")}
                >
                  <span>Pending Deliveries</span>
                  <span className={styles.badgeNeutral}>
                    {initialPayoutOverview.pendingDeliveries.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={payoutSubTab === "history"}
                  className={
                    payoutSubTab === "history"
                      ? `${styles.subTabBtn} ${styles.subTabBtnActive}`
                      : styles.subTabBtn
                  }
                  onClick={() => setPayoutSubTab("history")}
                >
                  <span>Payout History</span>
                  <span className={styles.badgeNeutral}>
                    {initialPayoutOverview.payoutHistory.length}
                  </span>
                </button>
              </div>

              {payoutSubTab === "redemptions" && (
                <section className={styles.card}>
                  <h2 className={styles.cardTitle}>
                    Pending Care Pass redemptions
                  </h2>
                  {initialPayoutOverview.pendingRedemptions.length === 0 ? (
                    <p className={styles.subtitle}>
                      No unpaid redemptions queued right now. Every verified
                      Care Pass sale appears here immediately at 100% value.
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
              )}

              {payoutSubTab === "deliveries" && (
                <section className={styles.card}>
                  <h2 className={styles.cardTitle}>
                    Pending Personal Shopper concierge &amp; delivery payouts
                  </h2>
                  {initialPayoutOverview.pendingDeliveries.length === 0 ? (
                    <p className={styles.subtitle}>
                      No unpaid Personal Shopper deliveries queued right now.
                      Completed deliveries appear here automatically with your
                      concierge share and distance delivery allowance.
                    </p>
                  ) : (
                    <div className={styles.list}>
                      {initialPayoutOverview.pendingDeliveries.map((del) => (
                        <div key={del.id} className={styles.listRow}>
                          <div>
                            <strong>{del.deliveryArea}</strong> ·{" "}
                            {del.distanceKm.toFixed(1)} km
                            <div className={styles.storeMeta}>
                              Concierge {formatKobo(del.conciergeFeeKobo)} +
                              Delivery allowance{" "}
                              {formatKobo(del.deliveryAllowanceKobo)} ·{" "}
                              {formatDateTime(del.deliveredAt)}
                            </div>
                          </div>
                          <strong>{formatKobo(del.totalKobo)}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {payoutSubTab === "history" && (
                <section className={styles.card}>
                  <h2 className={styles.cardTitle}>Bank payout history</h2>
                  {initialPayoutOverview.payoutHistory.length === 0 ? (
                    <p className={styles.subtitle}>
                      Completed bank transfers from Gumdrup will appear here
                      with their transfer references.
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
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
