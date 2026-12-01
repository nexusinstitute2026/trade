import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ProfitHub AI Multi-Market Scanner (v2.0)",
  description:
    "Real-time Deriv synthetic market scanner and ProfitHub bot recommender with Multi-AI validation and Firebase paper trading.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-surface-950 text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
