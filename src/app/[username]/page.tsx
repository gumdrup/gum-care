import type { Metadata } from "next";
import { getGiftShareMeta } from "@/lib/gifting/service";
import { GiftPageBody } from "./gift-page-body";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const meta = await getGiftShareMeta(username);
  const title = meta ? `Gift for ${meta.displayName} · Gumdrup` : "Gumdrup";
  const description = meta
    ? `Cover skincare, hair care, or body care from ${meta.displayName}'s monthly restock on Gumdrup.`
    : "Chip in toward her monthly care restock on Gumdrup.";

  return {
    title,
    description,
    robots: {
      index: false,
      follow: false,
      googleBot: {
        index: false,
        follow: false,
      },
    },
    openGraph: {
      title,
      description,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function PublicGiftPage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { username } = await params;
  return <GiftPageBody username={username} basketSlug={null} query={await searchParams} />;
}
