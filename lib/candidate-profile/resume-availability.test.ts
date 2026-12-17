import { describe, expect, it } from "vitest";
import {
  RESUME_UPLOAD_AGAIN_MESSAGE,
  resumeAvailability,
} from "./resume-availability";

const resume = {
  review_verified: true,
  is_primary: true,
  parsed_text_chars: 400,
};

describe("resumeAvailability", () => {
  it("accepts a verified primary résumé with text", () => {
    expect(resumeAvailability(resume)).toEqual({ available: true });
  });

  it("asks for another upload of an unverified résumé", () => {
    expect(resumeAvailability({ ...resume, review_verified: false })).toEqual({
      available: false,
      message: RESUME_UPLOAD_AGAIN_MESSAGE,
    });
  });

  it.each([
    [{ is_primary: false }, /primary/],
    [{ parsed_text_chars: 0 }, /No text/],
    [
      { review_verified: false, parsed_text_chars: 50_000 },
      /50,000 characters/,
    ],
  ])("explains %j", (change, message) => {
    expect(resumeAvailability({ ...resume, ...change })).toMatchObject({
      available: false,
      message: expect.stringMatching(message),
    });
  });
});
