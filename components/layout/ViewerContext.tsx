"use client";

// Whether the person looking at the page is the signed-in owner or a visitor
// of the public read-only view. Cosmetic only: it hides controls a visitor
// cannot use. The server enforces read-only on its own (lib/auth/viewer.ts).
//
// Without a provider the answer is "visitor": a control that forgot to ask is
// hidden rather than shown to someone who cannot use it.
import { createContext, useContext } from "react";

const ViewerContext = createContext<{ isOwner: boolean }>({ isOwner: false });

export function ViewerProvider({ isOwner, children }: { isOwner: boolean; children: React.ReactNode }) {
  return <ViewerContext.Provider value={{ isOwner }}>{children}</ViewerContext.Provider>;
}

export function useIsOwner(): boolean {
  return useContext(ViewerContext).isOwner;
}
