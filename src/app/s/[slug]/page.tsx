import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicPageShell } from "@/components/PublicPageShell";
import { getAuthenticatedActor } from "@/lib/auth/guard";
import { getDb } from "@/lib/db/client";
import { getCollections } from "@/lib/db/collections";
import { formatKobo } from "@/lib/money";
import { getShopPage } from "@/lib/stores/shop-page";
import { ShopProductAction } from "./ShopProductAction";
import styles from "./shop.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = await getShopPage(slug).catch(() => null);
  if (!page) return { title: "Gumdrup", robots: { index: false, follow: false } };
  const title = `${page.displayName} on Gumdrup`;
  const description = `Skincare, hair care and body care from ${page.displayName}, ${page.area}. Add it to your Gumdrup basket, or gift it.`;
  const image = page.products[0]?.photoUrl;
  return {
    title,
    description,
    openGraph: { title, description, type: "website", ...(image ? { images: [image] } : {}) },
    twitter: { card: image ? "summary_large_image" : "summary", title, description },
  };
}

/**
 * gumdrup.com/s/<store>: a store's live catalogue (in-stock products with photos). No cart or
 * checkout: each product's one action goes through her basket or a woman's gift page.
 */
export default async function ShopPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = await getShopPage(slug);
  if (!page) notFound();

  // Signed-in women with a list add to their basket; everyone else gifts.
  const actor = await getAuthenticatedActor().catch(() => null);
  const hasList = actor
    ? Boolean(await getCollections(await getDb()).recipientProfiles.findOne({ userId: actor.userId }, { projection: { _id: 1 } }))
    : false;

  return (
    <PublicPageShell
      eyebrow={
        page.verified ? (
          <span className={styles.verifiedPartner}>
            <svg
              className={styles.verifiedBadge}
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"
                fill="currentColor"
              />
              <path
                d="m9 12 2 2 4-4"
                stroke="var(--color-success-bg)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Verified partner</span>
          </span>
        ) : (
          "Partner store"
        )
      }
      title={page.displayName}
      lead={`${page.area}, ${page.city}`}
      meta={page.acceptsWalkIns ? "Walk-ins welcome: redeem your Care Pass at the counter, or have it delivered." : "Delivery only: orders are shopped and delivered to you."}
      wide
    >
      {!hasList && (
        <section className={styles.startBand}>
          <p>
            Gumdrup baskets are gifted by friends and family. Start yours and add anything from {page.displayName}.
          </p>
          <Link href="/my-list" className={styles.startLink}>
            Start a basket
          </Link>
        </section>
      )}
      <ul className={styles.grid}>
        {page.products.map((p) => (
          <li key={p.id} className={styles.card}>
            <div className={styles.media}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.photoUrl} alt={p.name} className={styles.photo} loading="lazy" />
            </div>
            <div className={styles.body}>
              <span className={styles.category}>{p.categoryName}</span>
              <h2 className={styles.name}>
                {p.name}
                {p.brandName ? <span className={styles.brand}> · {p.brandName}</span> : null}
              </h2>
              <strong className={styles.price}>{formatKobo(p.priceKobo)}</strong>
              <ShopProductAction slug={page.slug} productId={p.id} productName={p.name} mode={hasList ? "add" : "gift"} />
            </div>
          </li>
        ))}
      </ul>
    </PublicPageShell>
  );
}
