import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    authInterrupts: true,
  },
  async redirects() {
    return [
      // Marketing materials link to gumdrup.com/partner: show the partner pitch.
      // Care Pass QR links (/partner?pass=…) and old tab links still open the
      // store portal, whose cashier screen also lives at /partner/redeem.
      {
        source: "/partner",
        missing: [
          { type: "query", key: "pass" },
          { type: "query", key: "tab" },
        ],
        destination: "/partner-with-us",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
