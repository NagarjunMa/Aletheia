import { render } from "react-email";
import { describe, expect, it } from "vitest";
import WelcomeEmail from "./welcome";

// Plain text goes through html-to-text and its HTML parser, whose DOM helper is
// pinned by an override in package.json. This renders for real, with no mock.
describe("plain-text email rendering", () => {
  it("renders the welcome email as readable text without markup", async () => {
    const text = await render(<WelcomeEmail firstName="Dana" />, {
      plainText: true,
    });
    // html-to-text prints headings in capitals.
    expect(text).toMatch(/good to have you, dana\./iu);
    expect(text).toContain(
      "Every draft is built only from facts you have approved",
    );
    expect(text.length).toBeGreaterThan(200);
    expect(text).not.toMatch(/<\/?(html|body|table|td|div|p|a)\b/iu);
    // Links survive as text so the user can still follow them.
    expect(text).toMatch(/https?:\/\//u);
  });
});
