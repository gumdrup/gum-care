import type { Metadata } from "next";
import { getGiftShareMeta } from "@/lib/gifting/service";
import { GiftPageBody } from "../gift-page-body";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string; basketSlug: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const meta = await getGiftShareMeta(username);
  const title = meta ? `Gift for ${meta.displayName} · Gumdrup` : "Gumdrup";
  return {
    title,
    description: meta ? `Gift something from one of ${meta.displayName}'s Gumdrup baskets.` : "Send thoughtful care gifts on Gumdrup.",
    robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
  };
}

/** /[username]/[basketSlug]: her header and that one basket, pre-selected. Unknown slugs fall back to /[username]. */
export default async function PublicBasketPage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string; basketSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { username, basketSlug } = await params;
  return <GiftPageBody username={username} basketSlug={basketSlug} query={await searchParams} />;
}
