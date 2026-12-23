import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Avatar Studio",
  description: "Create a 3D avatar and try outfits on it in the browser.",
};

export const viewport: Viewport = { themeColor: "#0d0e10" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
