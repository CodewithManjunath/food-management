import type { Metadata, Viewport } from "next";
import { AuthProvider } from "@/components/auth-provider";
import { AppHeader } from "@/components/app-header";
import "./globals.css";

export const metadata: Metadata = {
  title: "GoodFood — Community Food Rescue",
  description: "Share surplus food with nearby communities and verified organisations.",
  applicationName: "GoodFood",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#047857",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          <AppHeader />
          <main className="page-shell">{children}</main>
        </AuthProvider>
      </body>
    </html>
  );
}
