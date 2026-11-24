// Authenticator codes must match what Google/Microsoft Authenticator show: RFC 6238 test vectors.
import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, newTotpSecret, stepAt, verifyTotp } from "../src/auth/totp";

const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890")); // the RFC's SHA-1 key

describe("TOTP (RFC 6238)", () => {
  it("matches the RFC test vectors (last 6 digits)", () => {
    const key = base32Decode(RFC_SECRET);
    for (const [seconds, code] of [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
    ] as const) {
      expect(hotp(key, stepAt(seconds * 1000))).toBe(code);
    }
  });

  it("base32 round-trips and new secrets are 160-bit", () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
  });

  it("accepts one step of clock drift either side, never an older or reused step", () => {
    const now = 1234567890 * 1000;
    const step = stepAt(now);
    const key = base32Decode(RFC_SECRET);
    expect(verifyTotp(RFC_SECRET, hotp(key, step), null, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, hotp(key, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, hotp(key, step + 1), null, now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, hotp(key, step - 2), null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, hotp(key, step), step, now)).toBeNull(); // replay
    expect(verifyTotp(RFC_SECRET, "12345", null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", null, now)).toBeNull();
  });
});
