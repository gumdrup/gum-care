import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gumdrup",
    short_name: "Gumdrup",
    description:
      "Period care wishlists made warm and simple for the people who care about her.",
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
