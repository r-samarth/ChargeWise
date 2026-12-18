import { describe, expect, it } from "vitest";
import { hoursLabel, isHighConfidenceVerified, isLowVerification, isOpen24x7, verificationPercent } from "../lib/stationTrust";
import { INDIA_STATES, STATIONS_PAGE_SIZE } from "../constants/indiaStates";

describe("station trust honesty", () => {
  it("verified only with high confidence", () => {
    expect(isHighConfidenceVerified("operational_status_verified", 0.96)).toBe(true);
    expect(isHighConfidenceVerified("operational_status_verified", 0.5)).toBe(false);
    expect(isHighConfidenceVerified("listed", 0.99)).toBe(false);
    expect(isHighConfidenceVerified("operational_status_verified", null)).toBe(false);
  });
  it("24/7 only on explicit evidence", () => {
    expect(isOpen24x7("24/7")).toBe(true);
    expect(isOpen24x7(null)).toBe(false);
    expect(hoursLabel(null)).toBe("Hours unknown");
    expect(hoursLabel("06:00-22:00")).toBe("06:00-22:00");
  });
  it("percent + low verification", () => {
    expect(verificationPercent(0.42)).toBe(42);
    expect(verificationPercent(undefined)).toBeNull();
    expect(isLowVerification("listed", 0.9)).toBe(true);
    expect(isLowVerification("location_verified", 0.4)).toBe(true);
  });
  it("pan-India coverage and small pages", () => {
    expect(INDIA_STATES).toHaveLength(36);
    expect(STATIONS_PAGE_SIZE).toBeLessThanOrEqual(24);
  });
});
