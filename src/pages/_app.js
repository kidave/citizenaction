import Head from "next/head";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import "@/styles/main.css";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

import Layout from "@/components/layout/Layout";
import ErrorBoundary from "@/components/system/ErrorBoundary";
import RouteLoader from "@/components/system/RouteLoader";
import AppProviders from "@/components/system/AppProviders";
import FloatingMenu from "@/components/layout/FloatingMenu";
import { FloatingMenuProvider } from "@/components/layout/FloatingMenuContext";

const GoogleOneTap = dynamic(() => import("@/components/auth/GoogleOneTap"), {
  ssr: false,
});

function MyApp({ Component, pageProps }) {
  const getLayout = Component.getLayout || ((page) => page);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  // Keep browser zoom available in browser tabs. Render the viewport value
  // from React state so Next Head preserves it across client-side navigation.
  useEffect(() => {
    const standaloneMedia = window.matchMedia("(display-mode: standalone)");
    const updateStandalone = () => {
      setIsStandalone(
        standaloneMedia.matches || window.navigator.standalone === true,
      );
    };

    updateStandalone();
    standaloneMedia.addEventListener?.("change", updateStandalone);

    return () => {
      standaloneMedia.removeEventListener?.("change", updateStandalone);
    };
  }, []);

  useEffect(() => {
    const splash = document.getElementById("app-splash");
    if (!splash) return;

    splash.classList.add("is-hidden");
    const timeoutId = window.setTimeout(() => splash.remove(), 220);
    return () => window.clearTimeout(timeoutId);
  }, []);

  return (
    <>
      <Head>
        <title key="title">Citizen Action | Civic Documentation &amp; Participation</title>
        <meta
          name="description"
          content="A civic documentation and participation platform for sharing local initiatives, public information, governance and geographic context."
        />
        <meta
          name="viewport"
          content={
            isStandalone
              ? "width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no"
              : "width=device-width, initial-scale=1, viewport-fit=cover"
          }
        />
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#ffffff" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Citizen Action" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <link rel="icon" href="/favicon.ico" />
      </Head>

      <AppProviders>
        <FloatingMenuProvider>
          <GoogleOneTap />
          <Layout>
            <RouteLoader />
            <ErrorBoundary>
              <main className="w-full min-w-0">
                {getLayout(<Component {...pageProps} />)}
              </main>
            </ErrorBoundary>
          </Layout>

          <FloatingMenu />
        </FloatingMenuProvider>
      </AppProviders>

      <Analytics mode="production" />
      <SpeedInsights />
    </>
  );
}

export default MyApp;
