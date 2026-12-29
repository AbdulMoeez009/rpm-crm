import "./globals.css";
import "./workspace.css";
import "./theme.css";
import { AuthProvider } from "@/components/auth-provider";

export const metadata = {
  title: "RPM NEXUS",
  description: "Business intelligence and client investigation workspace",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body><AuthProvider>{children}</AuthProvider></body>
    </html>
  );
}
