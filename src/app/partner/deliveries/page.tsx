import { redirect } from "next/navigation";

export default function PartnerDeliveriesRedirectPage() {
  redirect("/partner?tab=deliveries");
}
