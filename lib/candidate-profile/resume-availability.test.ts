import { describe, expect, it } from "vitest";
import {
  RESUME_UPLOAD_AGAIN_MESSAGE,
  resumeClaimsAvailability,
} from "./resume-availability";

const resume = { verified: true, isPrimary: true, hasText: true };

describe("resumeClaimsAvailability", () => {
  it("accepts a verified primary résumé with text", () => {
    expect(resumeClaimsAvailability(resume)).toEqual({ available: true });
  });

  it("asks for another upload of an unverified résumé", () => {
    expect(resumeClaimsAvailability({ ...resume, verified: false })).toEqual({
      available: false,
      message: RESUME_UPLOAD_AGAIN_MESSAGE,
    });
  });

  it.each([
    [{ isPrimary: false }, /primary/],
    [{ hasText: false }, /No text/],
    [{ verified: false, truncated: true }, /50,000 characters/],
  ])("explains %j", (change, message) => {
    expect(resumeClaimsAvailability({ ...resume, ...change })).toMatchObject({
      available: false,
      message: expect.stringMatching(message),
    });
  });
});
