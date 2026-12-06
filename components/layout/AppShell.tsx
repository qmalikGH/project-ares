"use client";

// AppShell (Sprint v0.8) — slim layout host for the floating pill nav.
// The old sidebar + mobile-bottom-nav grid has been replaced by a single
// FloatingNav (bottom on mobile, top-center on desktop).
// NotificationsBell + GarminSyncIndicator live as a small floating cluster
// in the opposite corner so they stay accessible without crowding the nav.
//
// v0.9 additions:
// - Service worker registration (production only) for app-shell offline cache
// - IOSInstallHint nudges first-time iPhone visitors to add to home screen
//
// Public read-only view: a visitor gets the sync status (no sync button), a
// "public view" line and a sign-in link instead of the bell and settings. No
// service worker and no install hint — the visitor is not using the app.
import { useEffect } from "react";
import Link from "next/link";
import { LogIn, Settings } from "lucide-react";
import { FloatingNav } from "./FloatingNav";
import { GarminSyncIndicator } from "./GarminSyncIndicator";
import { IOSInstallHint } from "./IOSInstallHint";
import { NotificationsBell } from "./NotificationsBell";

function SettingsLink({ size }: { size: "sm" | "md" }) {
  return (
    <Link
      href="/settings"
      aria-label="Einstellungen"
      className={`flex ${size === "md" ? "h-8 w-8" : "h-7 w-7"} items-center justify-center rounded-full transition-colors hover:bg-white/[0.06]`}
      style={{ color: "var(--color-foreground-secondary)" }}
    >
      <Settings className="h-4 w-4" />
    </Link>
  );
}

function SignInLink({ compact }: { compact?: boolean }) {
  // Icon only on phones: the full pill would run into the public-view line.
  if (compact) {
    return (
      <Link
        href="/login"
        aria-label="Anmelden"
        title="Anmelden"
        className="flex h-8 w-8 items-center justify-center rounded-full border transition-colors hover:bg-white/[0.06]"
        style={{ borderColor: "var(--color-border)", color: "var(--color-foreground-secondary)" }}
      >
        <LogIn className="h-3.5 w-3.5" />
      </Link>
    );
  }
  return (
    <Link
      href="/login"
      className="flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors hover:bg-white/[0.06]"
      style={{ borderColor: "var(--color-border)", color: "var(--color-foreground-secondary)" }}
    >
      <LogIn className="h-3.5 w-3.5" />
      Anmelden
    </Link>
  );
}

function PublicViewNotice() {
  return (
    <div
      className="px-6 pt-2 pb-3 pr-28 text-[11px] leading-snug sm:pr-6"
      style={{ color: "var(--color-foreground-tertiary)" }}
    >
      Öffentliche Ansicht · echte Trainingsdaten, nur lesbar ·{" "}
      <Link href="/" className="underline underline-offset-2 hover:text-[var(--color-foreground-secondary)]">
        Über das Projekt
      </Link>{" "}
      ·{" "}
      <Link href="/impressum" className="underline underline-offset-2 hover:text-[var(--color-foreground-secondary)]">
        Impressum
      </Link>
    </div>
  );
}

export default function AppShell({ children, isOwner }: { children: React.ReactNode; isOwner: boolean }) {
  useEffect(() => {
    if (
      !isOwner ||
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      process.env.NODE_ENV !== "production"
    ) {
      return;
    }
    navigator.serviceWorker
      .register("/sw.js")
      .catch((e) => console.error("[sw] register failed:", e));
  }, [isOwner]);

  return (
    <div className="min-h-screen">
      {/* Status / notifications cluster — bottom-left on mobile (next to nav),
          top-right on desktop. Glass pill, subtle. */}
      <div
        className="fixed top-6 right-4 z-40 hidden items-center gap-2 sm:flex"
        aria-label="Status"
      >
        <div
          className="flex items-center gap-2 rounded-full border px-3 py-1.5 backdrop-blur-[20px]"
          style={{
            borderColor: "var(--color-border)",
            background: "rgba(10,10,11,0.7)",
          }}
        >
          <GarminSyncIndicator compact />
          {isOwner ? (
            <>
              <NotificationsBell />
              <SettingsLink size="md" />
            </>
          ) : (
            <SignInLink />
          )}
        </div>
      </div>

      <div
        className="fixed right-4 z-40 flex items-center gap-2 sm:hidden"
        style={{ top: "max(env(safe-area-inset-top, 0px), 0.5rem)" }}
        aria-label="Status"
      >
        <GarminSyncIndicator compact />
        {isOwner ? (
          <>
            <NotificationsBell />
            <SettingsLink size="sm" />
          </>
        ) : (
          <SignInLink compact />
        )}
      </div>

      {/* The app is a phone-width column. On wide screens two hairlines frame
          it, so the empty space reads as intended rather than unfinished. */}
      <div className="mx-auto min-h-screen w-full max-w-lg pt-[max(env(safe-area-inset-top,0px),0.5rem)] pb-[calc(7rem+env(safe-area-inset-bottom,0px))] lg:border-x lg:border-[var(--color-rule)]">
        {!isOwner && <PublicViewNotice />}
        {children}
      </div>

      <FloatingNav />
      {isOwner && <IOSInstallHint />}
    </div>
  );
}
