import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  MapPin,
  Radio,
} from "lucide-react";
import { hoursLabel, isHighConfidenceVerified, isOpen24x7, verificationPercent } from "../lib/stationTrust";

const LABELS: Record<
  string,
  { label: string; style: "verified" | "accent" | "warning" | "muted" }
> = {
  live_availability_confirmed: {
    label: "Live Availability Confirmed",
    style: "verified",
  },
  operational_status_verified: {
    label: "Operational Status Verified",
    style: "verified",
  },
  location_verified: {
    label: "Location Verified",
    style: "accent",
  },
  listed: {
    label: "Listed (Unverified)",
    style: "muted",
  },
  temporarily_unavailable: {
    label: "Temporarily Unavailable",
    style: "warning",
  },
  unknown_or_stale: {
    label: "Unknown or Stale",
    style: "muted",
  },
};

export function VerificationBadge({ status, confidenceScore }: { status: string; confidenceScore?: number | null }) {
  // Downgrade a "verified" claim that lacks high-confidence evidence.
  const downgraded = confidenceScore !== undefined && LABELS[status]?.style === "verified" && !isHighConfidenceVerified(status, confidenceScore);
  const cfg = downgraded ? { label: "Listed · verification pending", style: "muted" as const } : LABELS[status] || {
    label: status.replace(/_/g, " "),
    style: "muted" as const,
  };

  const cls =
    cfg.style === "verified"
      ? "cw-pill cw-pill-verified"
      : cfg.style === "accent"
      ? "cw-pill cw-pill-accent"
      : cfg.style === "warning"
      ? "cw-pill cw-pill-warning"
      : "cw-pill";

  const Icon =
    status === "live_availability_confirmed"
      ? Radio
      : status === "operational_status_verified"
      ? CheckCircle2
      : status === "location_verified"
      ? MapPin
      : status === "temporarily_unavailable"
      ? AlertTriangle
      : status === "unknown_or_stale"
      ? Clock
      : HelpCircle;

  return (
    <span className={cls} title={`Verification status: ${cfg.label}`}>
      <Icon size={12} aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}

export function AvailabilityBadge({ status }: { status: string }) {
  const normalized = (status || "unknown").toLowerCase();
  const text =
    normalized === "available"
      ? "Live: Available"
      : normalized === "occupied"
      ? "Live: Occupied"
      : normalized === "unavailable"
      ? "Unavailable"
      : "Live Status: Unknown";

  const cls =
    normalized === "available"
      ? "cw-pill cw-pill-verified"
      : normalized === "occupied"
      ? "cw-pill cw-pill-warning"
      : normalized === "unavailable"
      ? "cw-pill cw-pill-danger"
      : "cw-pill";

  return (
    <span
      className={cls}
      title="ChargeWise never fabricates live charger occupancy."
    >
      {text}
    </span>
  );
}

export function VerificationPercentBadge({ confidenceScore }: { confidenceScore?: number | null }) {
  const pct = verificationPercent(confidenceScore);
  const cls = pct !== null && pct >= 80 ? "cw-pill cw-pill-verified" : pct !== null && pct < 60 ? "cw-pill cw-pill-warning" : "cw-pill";
  return <span className={`${cls} cw-num`} title="How strongly station data is corroborated">{pct === null ? "Verification % unknown" : `${pct}% verified`}</span>;
}
export function OpeningHoursBadge({ openingHours }: { openingHours?: string | null }) {
  return <span className={isOpen24x7(openingHours) ? "cw-pill cw-pill-accent" : "cw-pill"}><Clock size={12} aria-hidden="true" /><span>{hoursLabel(openingHours)}</span></span>;
}
