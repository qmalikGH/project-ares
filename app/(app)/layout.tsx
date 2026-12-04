import AppShell from "@/components/layout/AppShell";
import { ViewerProvider } from "@/components/layout/ViewerContext";
import { getCurrentUserIdOrNull } from "@/lib/auth/current-user";

import { TimezoneCookieSetter } from "../TimezoneCookieSetter";

export default async function AuthedLayout({ children }: { children: React.ReactNode }) {
  // proxy.ts let this request through: either a session, or a visitor of the
  // public read-only view. Only the owner's browser reports its timezone.
  const isOwner = (await getCurrentUserIdOrNull()) !== null;
  return (
    <ViewerProvider isOwner={isOwner}>
      {isOwner && <TimezoneCookieSetter />}
      <AppShell isOwner={isOwner}>{children}</AppShell>
    </ViewerProvider>
  );
}
