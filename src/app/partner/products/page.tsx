import { redirect } from "next/navigation";

export default function PartnerProductsRedirect() {
  redirect("/partner?tab=products");
}
