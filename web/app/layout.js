import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
const body = Inter({ subsets: ["latin"], variable: "--font-body" });
const display = Space_Grotesk({ subsets: ["latin"], variable: "--font-space" });
export const metadata = { title: "BISON Wallet", icons: { icon: "/logo.png" } };
export default function Layout({ children }) {
  return <html lang="en" className={`${body.variable} ${display.variable}`}><body>{children}</body></html>;
}
