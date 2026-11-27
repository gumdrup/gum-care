import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getOwnerHistory } from "@/lib/records/service";
import { HistoryClient } from "./HistoryClient";
import styles from "./history.module.css";

export const dynamic = "force-dynamic";

export default async function MyListHistoryPage() {
  const actor = await getAuthenticatedActor();
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/history");
  }

  const history = await getOwnerHistory(actor.userId);

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <Link href="/my-list" className={styles.brandLink} aria-label="Gumdrup">
          <Image
            src="/brand/logo-mark-sm.png"
            alt="Gumdrup"
            width={92}
            height={40}
            priority
          />
        </Link>
        <div className={styles.navActions}>
          <Link href="/my-list" className={styles.ghostLink}>
            Back to my list
          </Link>
          <ThemeToggle variant="surface" />
        </div>
      </header>

      <main className={styles.container}>
        <HistoryClient initialHistory={history} />
      </main>
    </div>
  );
}
