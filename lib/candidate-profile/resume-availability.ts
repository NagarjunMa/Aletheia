import type { ResumeListItem } from "@/lib/resumes/service";
import { MAX_RESUME_TEXT_LENGTH } from "@/lib/resumes/contracts";

export const RESUME_UPLOAD_AGAIN_MESSAGE =
  "This résumé was uploaded before fact review existed. Upload it again to use it for facts and claims. If it is the same file, delete the old copy first. Otherwise, make the new one primary.";
const RESUME_TOO_LONG_MESSAGE = `This résumé has more than ${MAX_RESUME_TEXT_LENGTH.toLocaleString("en-US")} characters of text, so it cannot be used for facts and claims. Upload a shorter version and make it primary.`;

export type ResumeAvailability =
  { available: true } | { available: false; message: string };

/** Whether the server will accept this résumé for fact and claim review. */
export function resumeAvailability(
  resume: Pick<
    ResumeListItem,
    "review_verified" | "is_primary" | "parsed_text_chars"
  >,
): ResumeAvailability {
  if (!resume.is_primary)
    return {
      available: false,
      message: "Make this résumé primary to use it for facts and claims.",
    };
  if (!resume.parsed_text_chars)
    return {
      available: false,
      message:
        "No text could be read from this résumé. Upload a version with selectable text and make it primary.",
    };
  if (resume.review_verified) return { available: true };
  return {
    available: false,
    // Text at the limit was cut short, so a new upload would fail as well.
    message:
      resume.parsed_text_chars >= MAX_RESUME_TEXT_LENGTH
        ? RESUME_TOO_LONG_MESSAGE
        : RESUME_UPLOAD_AGAIN_MESSAGE,
  };
}
