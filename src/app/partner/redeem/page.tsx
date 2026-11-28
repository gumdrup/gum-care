import { redirect } from "next/navigation";

export default function PartnerRedeemRedirect() {
  redirect("/partner?tab=redeem");
}
