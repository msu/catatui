// Accessibility helpers: the live region, the modal dialog hook, error text, and tab list keys.
// See src/md/plans/accessibility.md.
import type * as React from "react";
import { useEffect, useRef, useState } from "react";

// ---- The live region: one polite, hidden region for the whole window ----

let setLive: ((text: string) => void) | undefined;
let liveTimer: ReturnType<typeof setTimeout> | undefined;

// Say the text with the screen reader (polite). The same text again is said again.
export function announce(text: string) {
  if (!setLive) return;
  clearTimeout(liveTimer);
  setLive("");
  liveTimer = setTimeout(() => setLive?.(text), 50);
}

// Put this one time in the window.
export function LiveRegion() {
  const [text, setText] = useState("");
  useEffect(() => {
    setLive = setText;
    return () => { setLive = undefined; };
  }, []);
  return <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{text}</div>;
}

// ---- Modal dialogs: focus stays in the dialog, Escape closes, focus goes back to the opener ----

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";
// The open dialogs. Only the last one gets the keys.
const stack: HTMLElement[] = [];

function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0 && !el.closest("[hidden], [inert]"));
}

// ref: put it on the dialog element. onEscape: Escape calls it (leave it out to ignore Escape).
// ready: false while the dialog is not drawn yet (for example while it loads).
export function useModal<T extends HTMLElement = HTMLDivElement>(onEscape?: () => void, ready = true) {
  const ref = useRef<T>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const escRef = useRef(onEscape);
  escRef.current = onEscape;
  useEffect(() => {
    const el = ref.current;
    if (!ready || !el) return;
    stack.push(el);
    // No autoFocus in the dialog: focus the first control, or the dialog.
    if (!el.contains(document.activeElement)) {
      const first = focusables(el)[0];
      if (first) first.focus();
      else { el.tabIndex = -1; el.focus(); }
    }
    // Tab and Shift+Tab: in the capture phase, so a key handler in the dialog cannot stop it.
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || stack.at(-1) !== el) return;
      const list = focusables(el);
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = !!active && el.contains(active);
      if (e.shiftKey && (!inside || active === first)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (!inside || active === last)) { e.preventDefault(); first.focus(); }
    };
    // Escape: only if no other handler used the key.
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || stack.at(-1) !== el || !escRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      escRef.current();
    };
    document.addEventListener("keydown", onTab, true);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("keydown", onTab, true);
      document.removeEventListener("keydown", onEsc);
      const i = stack.indexOf(el);
      if (i >= 0) stack.splice(i, 1);
      // Focus goes back to the opener. If it is gone, to the message box.
      if (opener?.isConnected) opener.focus();
      else document.querySelector<HTMLElement>(".composer textarea")?.focus();
    };
  }, [ready]);
  return ref;
}

// ---- Errors ----

// An error text that the screen reader says at once. id: for aria-describedby on the field.
export function ErrorText({ id, text, className = "" }: { id?: string; text?: string; className?: string }) {
  if (!text) return null;
  return <p id={id} className={`error ${className}`.trim()} role="alert">{text}</p>;
}

// The props for a field with an error: aria-invalid and aria-describedby.
export const fieldError = (id: string, error?: string) => (error ? { "aria-invalid": true, "aria-describedby": id } : {});

// ---- Tab lists ----

// Left, Right, Home, and End in a role="tablist": move to the tab and select it.
export function tabKeys(e: React.KeyboardEvent<HTMLElement>) {
  const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
  const i = tabs.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  let j = -1;
  if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
  else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
  else if (e.key === "Home") j = 0;
  else if (e.key === "End") j = tabs.length - 1;
  if (j < 0) return;
  e.preventDefault();
  tabs[j].focus();
  tabs[j].click();
}
