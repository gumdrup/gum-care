"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { InstallAppButton } from "@/components/InstallAppButton";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { AccountLifecycleStatus } from "@/lib/db/collections";
import type { OnboardingDraftPayload } from "@/lib/profile/action-handlers";
import { completeOnboardingAction } from "./actions";
import { ONBOARDING_DRAFT_STORAGE_KEY } from "./GuestOnboardingFlow";
import styles from "./my-list.module.css";

export type ListSectionKey =
  | "basket"
  | "actions"
  | "pass"
  | "details"
  | "link"
  | "cycle"
  | "delivery"
  | "history"
  | "self-buy";

interface SectionMeta {
  key: ListSectionKey;
  href: string;
  label: string;
  mobilePill: string;
  title: string;
  subtitle: string;
}

const ALL_SECTIONS: SectionMeta[] = [
  {
    key: "basket",
    href: "/my-list",
    label: "My Basket",
    mobilePill: "My Basket",
    title: "My Basket",
    subtitle: "Pick skincare, hair care, and body care for your monthly restock.",
  },
  {
    key: "actions",
    href: "/my-list/actions",
    label: "Actions",
    mobilePill: "Actions",
    title: "Actions",
    subtitle: "Verify WhatsApp, start delivery, or redeem ready Care Credits.",
  },
  {
    key: "pass",
    href: "/my-list/care-pass",
    label: "Care Pass",
    mobilePill: "Care Pass",
    title: "Care Pass",
    subtitle: "Redeem Care Credits in store or book Personal Shopper delivery.",
  },
  {
    key: "details",
    href: "/my-list/details",
    label: "Details",
    mobilePill: "Details",
    title: "Details",
    subtitle: "Name, private phone, and optional header banner.",
  },
  {
    key: "link",
    href: "/my-list/link",
    label: "My Link",
    mobilePill: "My Link",
    title: "My Link",
    subtitle: "Share or update your Gumdrup link.",
  },
  {
    key: "cycle",
    href: "/my-list/cycle",
    label: "Restock & goal",
    mobilePill: "Restock",
    title: "Restock & goal",
    subtitle: "Your restock day sets your gifting cutoff. Add an optional monthly goal.",
  },
  {
    key: "delivery",
    href: "/my-list/location",
    label: "Location & Stores",
    mobilePill: "Location & Stores",
    title: "Location & Stores",
    subtitle: "Your private address and nearby partner beauty stores.",
  },
  {
    key: "history",
    href: "/my-list/history",
    label: "Past Baskets & Notes",
    mobilePill: "Past Baskets",
    title: "Past Baskets & Notes",
    subtitle: "Past restocks, gift notes, and privacy controls.",
  },
  {
    key: "self-buy",
    href: "/my-list/self-buy",
    label: "Set aside for myself",
    mobilePill: "Set aside",
    title: "Set aside for myself",
    subtitle: "Pre-fund Care Credits at your store anytime.",
  },
];

const PRIMARY_SECTIONS = ALL_SECTIONS.slice(0, 7);

function resolveSectionFromPathname(pathname: string): SectionMeta {
  const clean = pathname.replace(/\/+$/, "") || "/my-list";
  const matched = ALL_SECTIONS.find(
    (section) => section.href !== "/my-list" && clean.startsWith(section.href),
  );
  return matched ?? ALL_SECTIONS[0]!;
}

interface OwnerWorkspaceShellProps {
  userName: string;
  userEmail: string;
  isAdmin: boolean;
  /** The control app, where admin lives now. */
  adminUrl: string;
  readyForSelfBuy?: boolean;
  basketCountLabel?: string;
  pendingActionsCount?: number;
  accountStatus?: AccountLifecycleStatus;
  dormancyNudged?: boolean;
  signOutAction: () => Promise<void>;
  children: ReactNode;
}

export function OwnerWorkspaceShell({
  userName,
  userEmail,
  isAdmin,
  adminUrl,
  readyForSelfBuy = true,
  basketCountLabel,
  pendingActionsCount = 0,
  accountStatus = "active",
  dormancyNudged = false,
  signOutAction,
  children,
}: OwnerWorkspaceShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [publishingDraft, setPublishingDraft] = useState(false);
  const [lifecycleStatus, setLifecycleStatus] = useState<AccountLifecycleStatus>(accountStatus);
  const [hasDormancyNudge, setHasDormancyNudge] = useState(dormancyNudged);
  const [resumingAccount, setResumingAccount] = useState(false);
  const [onboardingNotice, setOnboardingNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [isRefreshing, startRefreshTransition] = useTransition();
  const hydratedDraftRef = useRef(false);

  useEffect(() => setLifecycleStatus(accountStatus), [accountStatus]);
  useEffect(() => setHasDormancyNudge(dormancyNudged), [dormancyNudged]);

  async function handleResumeOrKeepOpen() {
    setResumingAccount(true);
    setOnboardingNotice(null);
    try {
      const res = await fetch("/api/me/account/resume", { method: "POST" });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setOnboardingNotice({
          kind: "error",
          text: data.error ?? "Could not update your basket status right now.",
        });
        return;
      }
      const wasPaused = lifecycleStatus === "paused_dormant";
      setLifecycleStatus("active");
      setHasDormancyNudge(false);
      setOnboardingNotice({
        kind: "ok",
        text: wasPaused
          ? "Your basket is open again! Friends can gift your restock and your Care Credits are ready."
          : "Confirmed — your basket stays open for friends.",
      });
      router.refresh();
    } catch {
      setOnboardingNotice({
        kind: "error",
        text: "Network error updating your basket status. Please try again.",
      });
    } finally {
      setResumingAccount(false);
    }
  }

  const activeMeta = resolveSectionFromPathname(pathname);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  // If the user just completed guest onboarding and signed up, publish their draft automatically.
  useEffect(() => {
    if (hydratedDraftRef.current) return;
    hydratedDraftRef.current = true;

    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(ONBOARDING_DRAFT_STORAGE_KEY);
    } catch {
      return;
    }
    if (!raw) return;

    let draft: OnboardingDraftPayload;
    try {
      draft = JSON.parse(raw) as OnboardingDraftPayload;
    } catch {
      sessionStorage.removeItem(ONBOARDING_DRAFT_STORAGE_KEY);
      return;
    }

    void (async () => {
      setPublishingDraft(true);
      try {
        const res = await completeOnboardingAction(draft);
        sessionStorage.removeItem(ONBOARDING_DRAFT_STORAGE_KEY);
        if (!res.ok) {
          setOnboardingNotice({ kind: "error", text: res.error });
          return;
        }
        setOnboardingNotice({
          kind: "ok",
          text:
            res.profile.basketFundingMode === "me"
              ? "Your Gumdrup basket is saved and ready!"
              : res.profile.whatsappConfirmed
                ? "Your Gumdrup list is live and ready to share!"
                : "Your Gumdrup basket is saved! Verify WhatsApp in Actions when you're ready to share your link.",
        });
        startRefreshTransition(() => {
          router.replace("/my-list");
          router.refresh();
        });
      } catch {
        setOnboardingNotice({
          kind: "error",
          text: "Could not finish saving your basket. Refresh the page to try again.",
        });
      } finally {
        setPublishingDraft(false);
      }
    })();
  }, [router]);

  return (
    <div className={styles.workspaceShell}>
      {/* Mobile top bar */}
      <header className={styles.mobileBar}>
        <button
          type="button"
          className={styles.menuButton}
          aria-label="Open menu"
          aria-expanded={drawerOpen}
          aria-controls="my-list-sidebar"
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

        <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={84}
            height={37}
            priority
            className={styles.brandLogo}
          />
        </Link>

        <div className={styles.mobileBarRight}>
          <span className={styles.sectionPill}>{activeMeta.mobilePill}</span>
          <InstallAppButton context="my-list" variant="compact" />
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
          id="my-list-sidebar"
          className={
            drawerOpen
              ? `${styles.sidebar} ${styles.sidebarOpen}`
              : styles.sidebar
          }
          aria-label="Your list sections"
        >
          <div className={styles.sidebarHeader}>
            <Link href="/" className={styles.brandLockup} aria-label="Gumdrup">
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={94}
                height={41}
                priority
                className={styles.brandLogo}
              />
            </Link>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close menu"
              onClick={() => setDrawerOpen(false)}
            >
              <svg
                width="20"
                height="20"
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

          <div className={styles.sidebarAccount}>
            <strong className={styles.sidebarName}>
              {userName || "Your list"}
            </strong>
            <span className={styles.sidebarEmail}>{userEmail}</span>
          </div>

          <nav className={styles.sidebarNav}>
            <div className={styles.navGroup}>
              <span className={styles.navGroupLabel}>My list</span>
              {PRIMARY_SECTIONS.map((section) => {
                const isActive = activeMeta.key === section.key;
                return (
                  <Link
                    key={section.key}
                    href={section.href}
                    aria-current={isActive ? "page" : undefined}
                    className={
                      isActive
                        ? `${styles.sidebarLink} ${styles.sidebarLinkActive}`
                        : styles.sidebarLink
                    }
                    onClick={() => setDrawerOpen(false)}
                  >
                    <span>{section.label}</span>
                    {section.key === "basket" && basketCountLabel && (
                      <span className={styles.sidebarCount}>
                        {basketCountLabel}
                      </span>
                    )}
                    {section.key === "actions" && pendingActionsCount > 0 && (
                      <span className={styles.badgeWarning}>
                        {pendingActionsCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>

            <div className={styles.navGroup}>
              <span className={styles.navGroupLabel}>More</span>
              <Link
                href="/my-list/history"
                aria-current={activeMeta.key === "history" ? "page" : undefined}
                className={
                  activeMeta.key === "history"
                    ? `${styles.sidebarLink} ${styles.sidebarLinkActive}`
                    : styles.sidebarLink
                }
                onClick={() => setDrawerOpen(false)}
              >
                Past Baskets &amp; Notes
              </Link>
              {readyForSelfBuy && (
                <Link
                  href="/my-list/self-buy"
                  aria-current={
                    activeMeta.key === "self-buy" ? "page" : undefined
                  }
                  className={
                    activeMeta.key === "self-buy"
                      ? `${styles.sidebarLink} ${styles.sidebarLinkActive}`
                      : styles.sidebarLink
                  }
                  onClick={() => setDrawerOpen(false)}
                >
                  Set aside for myself
                </Link>
              )}
              {isAdmin && (
                <a href={adminUrl} className={styles.sidebarLink} onClick={() => setDrawerOpen(false)}>
                  Admin
                </a>
              )}
            </div>
          </nav>

          <InstallAppButton
            context="my-list"
            variant="sidebar"
            onOpen={() => setDrawerOpen(false)}
          />

          <div className={styles.sidebarFooter}>
            <ThemeToggle variant="bg" />
            <form action={signOutAction} className={styles.signOutForm}>
              <button type="submit" className={styles.signOutButton}>
                Sign out
              </button>
            </form>
          </div>
        </aside>

        <main className={styles.workspaceMain}>
          <header className={styles.workspaceIntro}>
            <h1 className={styles.pageTitle}>{activeMeta.title}</h1>
            <p className={styles.pageSubtitle}>{activeMeta.subtitle}</p>
          </header>

          {lifecycleStatus === "paused_dormant" && (
            <section
              className={styles.card}
              role="alert"
              style={{ marginBottom: "16px" }}
            >
              <h2 className={styles.cardTitle}>Your gifting link is paused</h2>
              <p className={styles.hint}>
                We paused friend reminders and new gifts while your unused Care
                Credits waited. Your credits are safe — tap below whenever
                you&apos;re ready to reopen your basket.
              </p>
              <div className={styles.rowActions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={resumingAccount}
                  onClick={handleResumeOrKeepOpen}
                >
                  {resumingAccount ? "Resuming…" : "Resume my basket"}
                </button>
                <Link href="/my-list/care-pass" className={styles.secondaryButton}>
                  Open Care Pass
                </Link>
              </div>
            </section>
          )}

          {lifecycleStatus === "active" && hasDormancyNudge && (
            <section
              className={styles.card}
              role="status"
              style={{ marginBottom: "16px" }}
            >
              <h2 className={styles.cardTitle}>Still using your Gumdrup basket?</h2>
              <p className={styles.hint}>
                You have unredeemed Care Credits from earlier cycles. Redeem with
                your Care Pass or confirm below so your gifting link stays open
                for friends.
              </p>
              <div className={styles.rowActions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={resumingAccount}
                  onClick={handleResumeOrKeepOpen}
                >
                  {resumingAccount ? "Confirming…" : "Keep my basket open"}
                </button>
                <Link href="/my-list/care-pass" className={styles.secondaryButton}>
                  View Care Credits
                </Link>
              </div>
            </section>
          )}

          {(lifecycleStatus === "frozen" || lifecycleStatus === "closed") && (
            <section
              className={styles.card}
              role="alert"
              style={{ marginBottom: "16px" }}
            >
              <h2 className={styles.cardTitle}>
                {lifecycleStatus === "closed"
                  ? "This account is closed"
                  : "Your gifting link is paused by support"}
              </h2>
              <p className={styles.hint}>
                New gifts and friend reminders are currently disabled on this
                account. Please contact{" "}
                <a href="mailto:hello@gumdrup.com">hello@gumdrup.com</a> if you
                need help with your account or remaining Care Credits.
              </p>
            </section>
          )}

          {onboardingNotice && (
            <div
              role={onboardingNotice.kind === "error" ? "alert" : "status"}
              className={
                onboardingNotice.kind === "error"
                  ? styles.bannerWarning
                  : styles.bannerSuccess
              }
              style={{ marginBottom: "16px" }}
            >
              {onboardingNotice.text}
            </div>
          )}

          {publishingDraft || isRefreshing ? (
            <section className={styles.card} role="status" aria-live="polite">
              <h2 className={styles.cardTitle}>Saving your basket…</h2>
              <p className={styles.hint}>
                Setting up your location, partner store baskets, and restock
                schedule.
              </p>
            </section>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
