import { describe, it, expect, beforeEach } from "vitest";
import { CONSENT_PATH, isRequestId, rememberConsent, takePendingConsent } from "@/lib/pendingConsent";

const ID = "lumo_ar_AbCdEf123456_-xyzXYZ0987";
const NOW = 1_800_000_000_000;

describe("pendingConsent", () => {
  beforeEach(() => sessionStorage.clear());

  it("accepts only backend-shaped request ids", () => {
    expect(isRequestId(ID)).toBe(true);
    expect(isRequestId("lumo_ar_short")).toBe(false);
    expect(isRequestId("https://evil.example/")).toBe(false);
    expect(isRequestId("lumo_ar_abc/../../x12345")).toBe(false);
    expect(isRequestId(null)).toBe(false);
  });

  it("remembers a request and gives back the consent path once", () => {
    rememberConsent(`?request=${ID}`, NOW);
    expect(takePendingConsent(NOW + 1000)).toBe(`${CONSENT_PATH}?request=${ID}`);
    expect(takePendingConsent(NOW + 2000)).toBeNull();
  });

  it("ignores a search without a valid request id", () => {
    rememberConsent("?request=javascript:alert(1)", NOW);
    rememberConsent("", NOW);
    expect(takePendingConsent(NOW)).toBeNull();
  });

  it("drops a request older than the backend keeps it", () => {
    rememberConsent(`?request=${ID}`, NOW);
    expect(takePendingConsent(NOW + 16 * 60 * 1000)).toBeNull();
  });

  it("drops a tampered entry", () => {
    sessionStorage.setItem("lumo.pendingOAuthConsent", JSON.stringify({ id: "/evil", at: NOW }));
    expect(takePendingConsent(NOW)).toBeNull();
    sessionStorage.setItem("lumo.pendingOAuthConsent", "{not json");
    expect(takePendingConsent(NOW)).toBeNull();
  });
});
