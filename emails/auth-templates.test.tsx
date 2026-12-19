import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTH_TEMPLATES, renderAuthTemplate } from "./auth-templates";

// Gmail clips messages above this size.
const GMAIL_CLIP_BYTES = 102_000;

describe("Supabase Auth email templates", () => {
  it.each(AUTH_TEMPLATES)(
    "$file is the current export",
    async ({ file, element }) => {
      const committed = readFileSync(
        join(process.cwd(), "supabase", "templates", file),
        "utf8",
      );
      // Out of date? Run `npm run email:export`.
      expect(committed).toBe(await renderAuthTemplate(element));
    },
  );

  it.each(AUTH_TEMPLATES)(
    "$file is complete and deliverable",
    async ({ file, subject, element }) => {
      const html = await renderAuthTemplate(element);
      expect(subject.length).toBeGreaterThan(0);
      expect(Buffer.byteLength(html)).toBeLessThan(GMAIL_CLIP_BYTES);
      expect(html).toContain('lang="en"');
      expect(html).toContain('alt="Aletheia home"');
      expect(html).toContain("{{ .Email }}");
      expect(html).toContain("With regards,");
      expect(html).toContain("The Aletheia team");
      if (file !== "password-changed.html")
        expect(html).toContain('href="{{ .ConfirmationURL }}"');
    },
  );
});
