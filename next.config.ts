import type { NextConfig } from "next";

/** An app origin from env (no trailing slash), or the production default. */
function appUrl(raw: string | undefined, fallback: string): string {
  const value = raw?.trim().replace(/\/+$/, "");
  return value && /^https?:\/\//.test(value) ? value : fallback;
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    authInterrupts: true,
  },
  async redirects() {
    // The store portal and admin moved to their own apps; every old link lands on
    // the matching screen there. Query strings (e.g. ?pass=) pass through.
    const store = appUrl(process.env.STORE_APP_URL, "https://store.gumdrup.com");
    const control = appUrl(process.env.CONTROL_APP_URL, "https://control.gumdrup.com");
    const temp = { permanent: false } as const;
    return [
      // Marketing materials link to gumdrup.com/partner: show the partner pitch.
      {
        source: "/partner",
        missing: [
          { type: "query", key: "pass" },
          { type: "query", key: "tab" },
        ],
        destination: "/partner-with-us",
        ...temp,
      },
      // Care Pass QR codes printed before the move: /partner?pass=… -> cashier screen.
      { source: "/partner", has: [{ type: "query", key: "pass" }], destination: `${store}/`, ...temp },
      { source: "/partner", has: [{ type: "query", key: "tab", value: "deliveries" }], destination: `${store}/deliveries`, ...temp },
      { source: "/partner", has: [{ type: "query", key: "tab", value: "products" }], destination: `${store}/products`, ...temp },
      { source: "/partner", has: [{ type: "query", key: "tab", value: "(credit|payouts)" }], destination: `${store}/credit`, ...temp },
      { source: "/partner", destination: `${store}/`, ...temp },
      { source: "/partner/redeem", destination: `${store}/`, ...temp },
      { source: "/partner/deliveries", destination: `${store}/deliveries`, ...temp },
      { source: "/partner/products", destination: `${store}/products`, ...temp },
      { source: "/partner/credit", destination: `${store}/credit`, ...temp },
      { source: "/partner/setup", destination: `${store}/setup`, ...temp },
      { source: "/partner/:path*", destination: `${store}/`, ...temp },

      { source: "/admin", destination: `${control}/`, ...temp },
      { source: "/admin/stores", destination: `${control}/stores`, ...temp },
      { source: "/admin/products-review", destination: `${control}/product-review`, ...temp },
      { source: "/admin/refunds", destination: `${control}/refunds`, ...temp },
      { source: "/admin/categories", destination: `${control}/categories`, ...temp },
      { source: "/admin/payouts", destination: `${control}/payouts`, ...temp },
      { source: "/admin/team", destination: `${control}/team`, ...temp },
      { source: "/admin/settings", destination: `${control}/settings`, ...temp },
      { source: "/admin/:path*", destination: `${control}/`, ...temp },
    ];
  },
};

export default nextConfig;
