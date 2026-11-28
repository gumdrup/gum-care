"use client";

import { useEffect, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "./my-list.module.css";

export type ListSectionKey =
  | "basket"
  | "pass"
  | "details"
  | "link"
  | "cycle"
  | "delivery"
  | "history"
  | "self-buy";

const PRIMARY_NAV: Array<{ key: ListSectionKey; label: string }> = [
  { key: "basket", label: "My Basket" },
  { key: "pass", label: "Care Pass" },
  { key: "details", label: "Details" },
  { key: "link", label: "My Link" },
  { key: "cycle", label: "Cycle" },
  { key: "delivery", label: "Location & Stores" },
];

const MOBILE_PILL_LABELS: Record<ListSectionKey, string> = {
  basket: "My Basket",
  pass: "Care Pass",
  details: "Details",
  link: "My Link",
  cycle: "Cycle",
  delivery: "Location & Stores",
  history: "Past Baskets",
  "self-buy": "Set aside",
};

interface OwnerWorkspaceShellProps {
  activeKey: ListSectionKey;
  title: string;
  subtitle: string;
  userName: string;
  userEmail: string;
  isAdmin: boolean;
  readyForSelfBuy?: boolean;
  basketCountLabel?: string;
  onSelectSection: (key: ListSectionKey) => void;
  signOutAction: () => Promise<void>;
  children: ReactNode;
}

export function OwnerWorkspaceShell({
  activeKey,
  title,
  subtitle,
  userName,
  userEmail,
  isAdmin,
  readyForSelfBuy = true,
  basketCountLabel,
  onSelectSection,
  signOutAction,
  children,
}: OwnerWorkspaceShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  function handleSelect(key: ListSectionKey) {
    onSelectSection(key);
    setDrawerOpen(false);
  }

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

        <span className={styles.sectionPill}>{MOBILE_PILL_LABELS[activeKey]}</span>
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
              {PRIMARY_NAV.map((section) => {
                const isActive = activeKey === section.key;
                return (
                  <button
                    key={section.key}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    className={
                      isActive
                        ? `${styles.sidebarLink} ${styles.sidebarLinkActive}`
                        : styles.sidebarLink
                    }
                    onClick={() => handleSelect(section.key)}
                  >
                    <span>{section.label}</span>
                    {section.key === "basket" && basketCountLabel && (
                      <span className={styles.sidebarCount}>
                        {basketCountLabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className={styles.navGroup}>
              <span className={styles.navGroupLabel}>More</span>
              <button
                type="button"
                aria-current={activeKey === "history" ? "page" : undefined}
                className={
                  activeKey === "history"
                    ? `${styles.sidebarLink} ${styles.sidebarLinkActive}`
                    : styles.sidebarLink
                }
                onClick={() => handleSelect("history")}
              >
                Past Baskets &amp; Notes
              </button>
              {readyForSelfBuy && (
                <button
                  type="button"
                  aria-current={activeKey === "self-buy" ? "page" : undefined}
                  className={
                    activeKey === "self-buy"
                      ? `${styles.sidebarLink} ${styles.sidebarLinkActive}`
                      : styles.sidebarLink
                  }
                  onClick={() => handleSelect("self-buy")}
                >
                  Set aside for myself
                </button>
              )}
              {isAdmin && (
                <Link
                  href="/admin"
                  className={styles.sidebarLink}
                  onClick={() => setDrawerOpen(false)}
                >
                  Admin
                </Link>
              )}
            </div>
          </nav>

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
            <span className={styles.microLabel}>My Gumdrup studio</span>
            <h1 className={styles.pageTitle}>{title}</h1>
            <p className={styles.pageSubtitle}>{subtitle}</p>
          </header>

          {children}
        </main>
      </div>
    </div>
  );
}
