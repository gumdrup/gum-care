"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { InstallAppButton } from "@/components/InstallAppButton";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { AuthorizedPartnerStore } from "@/lib/partner/auth";
import type { PartnerAlertPollDto } from "@/lib/personal-shopper/service";
import styles from "./partner.module.css";

interface PartnerRouteMeta {
  key: "redeem" | "deliveries" | "products" | "credit" | "setup";
  href: string;
  label: string;
  title: string;
  subtitle: string;
}

function getPartnerRoutes(isManager: boolean): PartnerRouteMeta[] {
  return [
    {
      key: "redeem",
      // Plain /partner redirects to the partner pitch (next.config.ts).
      href: "/partner/redeem",
      label: "Cashier Redeem",
      title: "Cashier Redemption",
      subtitle: "Scan a Care Pass, enter the till total, and verify her 4-digit PIN.",
    },
    {
      key: "deliveries",
      href: "/partner/deliveries",
      label: "Deliveries",
      title: "Personal Shopper Deliveries",
      subtitle: "Claim paid delivery orders, confirm drop-off, and verify till spend.",
    },
    {
      key: "products",
      href: "/partner/products",
      label: "Store Products",
      title: "Store Products",
      subtitle: isManager
        ? "Manage your branch's care catalogue and shelf prices."
        : "View-only branch catalogue and current shelf prices.",
    },
    {
      key: "credit",
      href: "/partner/credit",
      label: "Credit owed",
      title: "Customer credit",
      subtitle: "Gifts paid to your account, credit customers have redeemed, and what you still owe them.",
    },
    {
      key: "setup",
      href: "/partner/setup",
      label: "Bank & address",
      title: "Bank & address",
      subtitle: "Change the account you are paid into, or your store address.",
    },
  ];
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
    const notes = [659.25, 880];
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
    // Ignore autoplay blocks before user gesture.
  }
}

interface PartnerShellProps {
  actorEmail: string;
  isRootAdmin: boolean;
  isManager: boolean;
  stores: AuthorizedPartnerStore[];
  activeStore: AuthorizedPartnerStore;
  initialUnclaimedCount: number;
  signOutAction: () => Promise<void>;
  children: ReactNode;
}

export function PartnerShell({
  actorEmail,
  isRootAdmin,
  isManager,
  stores,
  activeStore,
  initialUnclaimedCount,
  signOutAction,
  children,
}: PartnerShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [unclaimedCount, setUnclaimedCount] = useState(initialUnclaimedCount);
  const [soundAlertsOn, setSoundAlertsOn] = useState(false);
  const [browserPushGranted, setBrowserPushGranted] = useState(
    () =>
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted",
  );
  const lastAlertKeyRef = useRef<string | null>(null);

  const routes = getPartnerRoutes(isManager);
  const cleanPath = pathname.replace(/\/+$/, "") || "/partner";
  const activeRoute = routes.find((r) => cleanPath.startsWith(r.href)) ?? routes[0]!;

  useEffect(() => {
    setUnclaimedCount(initialUnclaimedCount);
  }, [initialUnclaimedCount]);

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
            if (soundAlertsOn) playDeliveryAlertChime();
            if (
              browserPushGranted &&
              typeof window !== "undefined" &&
              "Notification" in window
            ) {
              try {
                new Notification("New Gumdrup Delivery Order", {
                  body: `${data.unclaimedCount} unclaimed ${data.unclaimedCount === 1 ? "order" : "orders"} at ${activeStore.displayName}.`,
                });
              } catch {
                // Ignore notification exceptions.
              }
            }
            if (activeRoute.key === "deliveries") {
              router.refresh();
            }
          } else if (soundAlertsOn) {
            playDeliveryAlertChime();
          }
        } else {
          lastAlertKeyRef.current = null;
        }
      } catch {
        // Keep polling quietly on transient network hiccups.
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
    activeRoute.key,
    soundAlertsOn,
    browserPushGranted,
    router,
  ]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title =
      unclaimedCount > 0
        ? `(${unclaimedCount}) New Delivery · Gumdrup Partner`
        : `Partner Portal · ${activeStore.displayName} · Gumdrup`;
  }, [unclaimedCount, activeStore.displayName]);

  function handleSwitchStore(nextStoreId: string) {
    document.cookie = `gumdrup_partner_store_id=${encodeURIComponent(nextStoreId)}; path=/partner; max-age=2592000; SameSite=Lax`;
    router.refresh();
  }

  function handleToggleSoundAlerts() {
    const next = !soundAlertsOn;
    setSoundAlertsOn(next);
    if (next) playDeliveryAlertChime();
  }

  async function handleEnableBrowserNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const permission = await Notification.requestPermission();
    setBrowserPushGranted(permission === "granted");
  }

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
        <Link href="/partner/redeem" className={styles.brandLockup}>
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={82}
            height={36}
            priority
          />
          <span>Partner</span>
        </Link>
        <div className={styles.mobileBarRight}>
          <span className={styles.pill}>{activeRoute.label}</span>
          <InstallAppButton context="partner" variant="compact" />
        </div>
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
            <Link href="/partner/redeem" className={styles.brandLockup}>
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
              <span className={styles.storeName}>{activeStore.displayName}</span>
              <span className={isManager ? styles.badgeOk : styles.badgeNeutral}>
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
                onChange={(e) => handleSwitchStore(e.target.value)}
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
            {routes
              .filter((item) => (item.key !== "credit" && item.key !== "setup") || isManager)
              .map((item) => {
                const isActive = activeRoute.key === item.key;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={
                      isActive
                        ? `${styles.navBtn} ${styles.navBtnActive}`
                        : styles.navBtn
                    }
                    onClick={() => setDrawerOpen(false)}
                  >
                    <span>{item.label}</span>
                    {item.key === "deliveries" && unclaimedCount > 0 && (
                      <span className={styles.badgeWarn}>{unclaimedCount}</span>
                    )}
                  </Link>
                );
              })}

            {isRootAdmin && (
              <Link
                href="/admin"
                className={styles.navBtn}
                onClick={() => setDrawerOpen(false)}
              >
                <span>Root Admin</span>
              </Link>
            )}
          </nav>

          <InstallAppButton
            context="partner"
            variant="sidebar"
            onOpen={() => setDrawerOpen(false)}
          />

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
                  {unclaimedCount} unclaimed{" "}
                  {unclaimedCount === 1 ? "delivery" : "deliveries"} waiting
                </strong>
                <div className={styles.storeMeta}>
                  Claim within 20 minutes to avoid escalation.
                </div>
              </div>
              {activeRoute.key !== "deliveries" && (
                <Link href="/partner/deliveries" className={styles.primaryBtn}>
                  Open Deliveries
                </Link>
              )}
            </div>
          )}

          <header className={styles.intro}>
            <span className={styles.kicker}>
              Partner Portal · {activeStore.displayName}
            </span>
            <h1 className={styles.title}>{activeRoute.title}</h1>
            <p className={styles.subtitle}>{activeRoute.subtitle}</p>
          </header>

          {children}
        </main>
      </div>
    </div>
  );
}
