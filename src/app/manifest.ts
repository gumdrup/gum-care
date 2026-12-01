import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gumdrup",
    short_name: "Gumdrup",
    description:
      "Her care, covered. Build a monthly basket of skincare, hair care, and body care so friends and family can chip in online.",
    start_url: "/my-list",
    display: "standalone",
    background_color: "#FFF9FA",
    theme_color: "#FF77B3",
    icons: [
      {
        src: "/brand/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/brand/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
