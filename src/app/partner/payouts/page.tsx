import { redirect } from "next/navigation";

export default function PartnerPayoutsRedirect() {
  redirect("/partner?tab=payouts");
}
