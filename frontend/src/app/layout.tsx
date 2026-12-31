import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ProfitHub AI Multi-Market Scanner (v2.0)",
  description:
    "Real-time Deriv synthetic market scanner and ProfitHub bot recommender with Multi-AI validation and Firebase paper trading.",
  other: {
    "deriv-site-verification":
      "d74ec10fd91356bfb76ac2c76979d70234426ba579025e60459c2645f07eec7e",
  },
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
