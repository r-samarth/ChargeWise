// Honest trust helpers. Never upgrade a station beyond its evidence.
export const HIGH_CONFIDENCE_PCT = 80;
export const LOW_CONFIDENCE_PCT = 60;
const VERIFIED_STATUSES = new Set(["live_availability_confirmed", "operational_status_verified"]);

export function verificationPercent(confidence?: number | null): number | null {
  if (confidence === null || confidence === undefined || !Number.isFinite(confidence)) return null;
  const pct = confidence <= 1 ? confidence * 100 : confidence;
  return Math.max(0, Math.min(100, Math.round(pct)));
}
/** "Verified" only for a verified status AND high confidence (when known). */
export function isHighConfidenceVerified(status: string, confidence?: number | null): boolean {
  if (!VERIFIED_STATUSES.has(status)) return false;
  const pct = verificationPercent(confidence);
  return pct === null ? false : pct >= HIGH_CONFIDENCE_PCT;
}
export function isLowVerification(
  status: string, confidence?: number | null, auditVerdict?: string | null,
): boolean {
  if (auditVerdict != null) return auditVerdict !== "confirmed_operational";
  if (["listed", "unknown_or_stale", "temporarily_unavailable"].includes(status)) return true;
  const pct = verificationPercent(confidence);
  return pct !== null && pct < LOW_CONFIDENCE_PCT;
}
/** 24h badge only on explicit 24/7-style evidence. */
export function isOpen24x7(openingHours?: string | null): boolean {
  if (!openingHours) return false;
  const h = openingHours.trim().toLowerCase().replace(/\s+/g, " ");
  return ["24/7", "24x7", "24*7", "open 24 hours", "24 hours", "00:00-24:00", "0:00-24:00"].includes(h);
}
export function hoursLabel(openingHours?: string | null): string {
  if (isOpen24x7(openingHours)) return "Open 24/7";
  return openingHours?.trim() ? openingHours.trim() : "Hours unknown";
}
