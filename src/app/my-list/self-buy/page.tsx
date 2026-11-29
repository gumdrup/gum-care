import Link from "next/link";
import { redirect } from "next/navigation";
import { SelfBuyClient } from "@/app/self-buy/SelfBuyClient";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { getSelfBuyCheckoutView } from "@/lib/records/service";
import styles from "../my-list.module.css";

export const dynamic = "force-dynamic";

export default async function MyListSelfBuyPage() {
  const actor = await getAuthenticatedActor().catch(() => null);
  if (!actor) {
    redirect("/auth/signin?callbackUrl=/my-list/self-buy");
  }

  const db = await getDb();
  const { recipientProfiles } = getCollections(db);

  const [selfBuyView, profileDoc] = await Promise.all([
    getSelfBuyCheckoutView({
      ownerUserId: actor.userId,
      ownerEmail: actor.email,
    }),
    recipientProfiles.findOne(
      { userId: actor.userId },
      { projection: { selfBuyReminderConsent: 1 } },
    ),
  ]);

  if (!selfBuyView) {
    return (
      <section className={styles.card}>
        <h2 className={styles.cardTitle}>
          Finish setting up your basket first
        </h2>
        <p className={styles.hint}>
          Add your location, cycle dates, and items on your basket before
          setting aside Care Credits.
        </p>
        <Link href="/my-list" className={styles.primaryButton}>
          Go to My Basket
        </Link>
      </section>
    );
  }

  const selfBuyOptedIn = Boolean(
    profileDoc?.selfBuyReminderConsent?.optedIn &&
      !profileDoc.selfBuyReminderConsent.cancelledAt,
  );
  const selfBuyWhatsappOptedIn =
    selfBuyOptedIn &&
    profileDoc?.selfBuyReminderConsent?.whatsappOptedIn !== false;

  return (
    <SelfBuyClient
      view={selfBuyView}
      signedToken={null}
      hideHeader
      initialSelfBuyOptedIn={selfBuyOptedIn}
      initialSelfBuyWhatsappOptedIn={selfBuyWhatsappOptedIn}
    />
  );
}
