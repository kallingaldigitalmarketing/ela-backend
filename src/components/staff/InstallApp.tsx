"use client";

import { useEffect, useState } from "react";
import { Check, Download, Loader2, Share, SquarePlus } from "lucide-react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/** Browsers announce once per page that the app can be installed, often before React is ready. */
let offered: InstallEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    offered = e as InstallEvent;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    offered = null;
    listeners.forEach((f) => f());
  });
}

/** Lets the staff pages be installed, and shows a plain message when offline. */
export function AdminAppSetup() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production") void navigator.serviceWorker?.register("/staff-sw.js").catch(() => {});
  }, []);
  return null;
}

export const inApp = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

type Device = "iphone" | "android" | "computer";

/** The install button, or the steps for browsers that only allow it from their own menu. */
export function InstallApp() {
  const [ready, setReady] = useState(false);
  const [device, setDevice] = useState<Device | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent;
    setDevice(/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iphone" : /Android/.test(ua) ? "android" : "computer");
    setDone(inApp());
    const update = () => setReady(offered !== null);
    const installed = () => setDone(true);
    update();
    listeners.add(update);
    window.addEventListener("appinstalled", installed);
    return () => {
      listeners.delete(update);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  async function install() {
    if (!offered) return;
    setBusy(true);
    try {
      await offered.prompt();
      if ((await offered.userChoice).outcome === "accepted") setDone(true);
      offered = null;
      setReady(false);
    } finally {
      setBusy(false);
    }
  }

  if (!device) return <div className="h-14" />;
  if (done)
    return (
      <p className="flex items-center justify-center gap-2 rounded-xl bg-forest/10 px-4 py-3.5 text-sm font-medium text-forest-deep">
        <Check className="h-4 w-4" /> The admin app is on this device
      </p>
    );
  if (ready)
    return (
      <button onClick={install} disabled={busy} className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download Admin App
      </button>
    );
  return (
    <ol className="space-y-3 rounded-2xl bg-muted p-5 text-left text-sm text-foreground/85">
      {(device === "iphone"
        ? [
            <>Open this page in <b>Safari</b>.</>,
            <>Tap <b>Share</b> <Share className="inline h-4 w-4 -translate-y-0.5" />.</>,
            <>Choose <b>Add To Home Screen</b> <SquarePlus className="inline h-4 w-4 -translate-y-0.5" />, then <b>Add</b>.</>,
          ]
        : device === "android"
          ? [<>Open this page in <b>Chrome</b>.</>, <>Tap the <b>three-dot menu</b>.</>, <>Choose <b>Install app</b> or <b>Add to Home screen</b>.</>]
          : [<>Open this page in <b>Chrome</b> or <b>Edge</b>.</>, <>Open the browser menu and choose <b>Install Ela &amp; Co. Admin</b>.</>, <>In Chrome it is under <b>Cast, Save And Share</b>. In Edge it is under <b>Apps</b>.</>]
      ).map((step, i) => (
        <li key={i} className="flex gap-3">
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-forest text-[11px] font-semibold text-white">{i + 1}</span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}
