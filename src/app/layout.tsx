import type { Metadata, Viewport } from "next";
import { Bodoni_Moda, Onest } from "next/font/google";
import { ConfirmProvider } from "@/components/ConfirmDialog";
import { NavigationProgress } from "@/components/NavigationProgress";
import "./globals.css";

const bodoniModa = Bodoni_Moda({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-bodoni-moda",
  display: "swap",
});

const onest = Onest({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-onest",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Gumdrup · Her care, covered.",
  description:
    "Her care, covered. Build a monthly basket of skincare, hair care, and body care at your favourite beauty store so friends and family can chip in online.",
  appleWebApp: {
    capable: true,
    title: "Gumdrup",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/brand/logo-64.png", sizes: "64x64", type: "image/png" },
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFF9FA" },
    { media: "(prefers-color-scheme: dark)", color: "#100A0D" },
  ],
};

const themeInitScript = `
(function() {
  try {
    var stored = localStorage.getItem("gumdrup-theme");
    if (stored === "light" || stored === "dark") {
      document.documentElement.dataset.theme = stored;
    }
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${bodoniModa.variable} ${onest.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <ConfirmProvider>
          <NavigationProgress />
          {children}
        </ConfirmProvider>
      </body>
    </html>
  );
}
