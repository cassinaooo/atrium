"use client";

// Forwards Core Web Vitals (LCP, INP, CLS, TTFB, FCP) through the telemetry seam
// so they land as Vercel events (trends) AND Sentry breadcrumbs (visible in error
// context). Vercel's <SpeedInsights/> already feeds the Speed Insights dashboard;
// this hook is what wires vitals into our own seam. Renders nothing.
import { useReportWebVitals } from "next/web-vitals";
import { reportVital } from "@/lib/telemetry";

export default function WebVitalsReporter(): null {
  useReportWebVitals((metric) => {
    reportVital({ name: metric.name, value: metric.value, rating: metric.rating, id: metric.id });
  });
  return null;
}
