"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "./admin.module.css";

interface AdminShellProps {
  role: "root" | "location_admin";
  actorEmail: string;
  signOutAction: () => Promise<void>;
  children: ReactNode;
}

interface NavItem {
  href: string;
  label: string;
  exact?: boolean;
}

const FULFILMENT_NAV: NavItem[] = [
  { href: "/admin", label: "Overview", exact: true },
  { href: "/admin/packages", label: "Packages" },
  { href: "/admin/vendors", label: "Vendors" },
  { href: "/admin/earnings", label: "Earnings" },
];

const ROOT_OPERATIONS_NAV: NavItem[] = [
  { href: "/admin/stores", label: "Partner Stores" },
  { href: "/admin/categories", label: "Categories" },
  { href: "/admin/products-review", label: "Product Review" },
  { href: "/admin/payouts", label: "Store Payouts" },
  { href: "/admin/payables", label: "Payables" },
  { href: "/admin/team", label: "Team" },
  { href: "/admin/cities", label: "Cities" },
  { href: "/admin/catalogue", label: "Catalogue" },
  { href: "/admin/packaging", label: "Packaging" },
  { href: "/admin/refunds", label: "Refunds" },
  { href: "/admin/settings", label: "Settings" },
];

export function AdminShell({
  role,
  actorEmail,
  signOutAction,
  children,
}: AdminShellProps) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Close mobile drawer whenever route changes.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  // Close on Escape key.
  useEffect(() => {
    if (!drawerOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setDrawerOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  function isActive(item: NavItem): boolean {
    if (item.exact) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  const roleLabel = role === "root" ? "Root admin" : "Location admin";

  return (
    <div className={styles.shell}>
      {/* Mobile top bar (hidden on desktop where sidebar is always visible) */}
      <header className={styles.mobileBar}>
        <button
          type="button"
          className={styles.menuButton}
          aria-label="Open admin menu"
          aria-expanded={drawerOpen}
          aria-controls="admin-sidebar"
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

        <Link href="/admin" className={styles.brandLink}>
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={82}
            height={36}
            priority
            className={styles.brandLogo}
          />
          <span>Admin</span>
        </Link>

        <span className={styles.rolePill}>{roleLabel}</span>
      </header>

      {/* Mobile drawer backdrop */}
      {drawerOpen && (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="Close admin menu"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <div className={styles.layoutBody}>
        <aside
          id="admin-sidebar"
          className={
            drawerOpen
              ? `${styles.sidebar} ${styles.sidebarOpen}`
              : styles.sidebar
          }
          aria-label="Admin navigation"
        >
          <div className={styles.sidebarHeader}>
            <Link href="/admin" className={styles.brandLink}>
              <Image
                src="/brand/logo-mark-sm.png"
                alt="Gumdrup"
                width={88}
                height={38}
                priority
                className={styles.brandLogo}
              />
              <span>Admin</span>
            </Link>

            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close admin menu"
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
            <span className={styles.rolePill}>{roleLabel}</span>
            <span className={styles.sidebarEmail}>{actorEmail}</span>
          </div>

          <nav className={styles.sidebarNav}>
            <div className={styles.navGroup}>
              <span className={styles.navGroupLabel}>Fulfilment</span>
              {FULFILMENT_NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive(item) ? "page" : undefined}
                  className={
                    isActive(item)
                      ? `${styles.navLink} ${styles.navLinkActive}`
                      : styles.navLink
                  }
                >
                  {item.label}
                </Link>
              ))}
            </div>

            {role === "root" && (
              <div className={styles.navGroup}>
                <span className={styles.navGroupLabel}>Operations</span>
                {ROOT_OPERATIONS_NAV.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive(item) ? "page" : undefined}
                    className={
                      isActive(item)
                        ? `${styles.navLink} ${styles.navLinkActive}`
                        : styles.navLink
                    }
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            )}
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

        <main className={styles.main}>{children}</main>
      </div>
    </div>
  );
}
