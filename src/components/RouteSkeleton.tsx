import styles from "./route-skeleton.module.css";

interface RouteSkeletonProps {
  variant: "workspace" | "gift" | "narrow";
  label?: string;
}

export function RouteSkeleton({
  variant,
  label = "Loading…",
}: RouteSkeletonProps) {
  if (variant === "narrow") {
    return (
      <div className={styles.page} aria-busy="true" aria-label={label}>
        <div className={styles.topbar}>
          <div className={styles.logoBlock} />
          <div className={styles.pillBlock} />
        </div>
        <main className={styles.narrowWrap}>
          <div className={styles.card}>
            <div className={styles.pillBlock} />
            <div className={styles.headingBlock} />
            <div className={styles.lineBlock} />
            <div className={styles.lineBlockShort} />
            <div className={styles.panelBlock} />
            <div className={styles.buttonBlock} />
          </div>
        </main>
      </div>
    );
  }

  if (variant === "gift") {
    return (
      <div className={styles.page} aria-busy="true" aria-label={label}>
        <div className={styles.topbar}>
          <div className={styles.logoBlock} />
          <div className={styles.pillBlock} />
        </div>
        <main className={styles.wideWrap}>
          <div className={styles.bannerCard} />
          <div className={styles.giftGrid}>
            <div className={styles.cardsColumn}>
              <div className={styles.itemCard} />
              <div className={styles.itemCard} />
              <div className={styles.itemCard} />
              <div className={styles.itemCard} />
            </div>
            <div className={styles.card}>
              <div className={styles.headingBlock} />
              <div className={styles.lineBlock} />
              <div className={styles.panelBlock} />
              <div className={styles.buttonBlock} />
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={styles.page} aria-busy="true" aria-label={label}>
      <div className={styles.workspaceWrap}>
        <aside className={styles.sidebarCard}>
          <div className={styles.logoBlock} />
          <div className={styles.navBlock} />
          <div className={styles.navBlock} />
          <div className={styles.navBlock} />
          <div className={styles.navBlock} />
        </aside>
        <main className={styles.mainStack}>
          <div className={styles.headingBlock} />
          <div className={styles.lineBlockShort} />
          <div className={styles.cardsColumn}>
            <div className={styles.card}>
              <div className={styles.lineBlock} />
              <div className={styles.panelBlock} />
            </div>
            <div className={styles.card}>
              <div className={styles.lineBlock} />
              <div className={styles.panelBlock} />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
