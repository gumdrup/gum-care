import { redirect } from "next/navigation";

export default async function PartnerRedeemRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawPass = Array.isArray(params.pass) ? params.pass[0] : params.pass;
  redirect(rawPass ? `/partner?pass=${encodeURIComponent(rawPass)}` : "/partner");
}
