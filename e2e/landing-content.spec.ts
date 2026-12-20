import { expect, test } from "@playwright/test";
import { OPENSPEECH_WIDGET_URL } from "../components/landing/OpenSpeechWidget";

const MOCK_WIDGET_SCRIPT = `
  const host = document.createElement("div");
  host.id = "openspeech-widget-host";
  host.style.display = "block";
  const shadowRoot = host.attachShadow({ mode: "open" });
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", "Open chat");
  shadowRoot.appendChild(button);
  document.body.appendChild(host);
`;

test("support widget does not initialize on a direct non-landing visit @smoke", async ({
  page,
}) => {
  let widgetRequestCount = 0;
  await page.route(OPENSPEECH_WIDGET_URL, (route) => {
    widgetRequestCount += 1;
    return route.fulfill({
      contentType: "application/javascript",
      body: MOCK_WIDGET_SCRIPT,
    });
  });

  await page.goto("/privacy");
  await expect(page.locator("#openspeech-ai-chat-widget")).toHaveCount(0);
  await expect(page.locator("#openspeech-widget-host")).toHaveCount(0);
  expect(widgetRequestCount).toBe(0);
});

test("support widget remains scoped to the landing route @smoke", async ({
  page,
}) => {
  await page.route(OPENSPEECH_WIDGET_URL, (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: MOCK_WIDGET_SCRIPT,
    }),
  );

  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open chat" })).toBeVisible();

  await page.getByRole("link", { name: "Privacy", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("button", { name: "Open chat" })).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "Open chat" })).toBeVisible();
});

test("landing communicates review-first and no-send boundaries @smoke", async ({
  page,
}) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", {
      name: /linkedin notes, emails and job answers, written from facts you approved/i,
    }),
  ).toBeVisible();
  await expect(page.getByText(/never clicks send/i).first()).toBeVisible();
  await expect(page.getByText(/optional auto-fill/i)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Application answers", exact: true }),
  ).toBeVisible();
});

test("landing uses the editorial evergreen hierarchy and semantic navigation @smoke", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);

  await expect(page.locator("#main-content")).toHaveCount(1);
  await expect(
    page.getByRole("complementary", {
      name: /example of aletheia checking a draft against approved facts/i,
    }),
  ).toBeVisible();

  const typography = await page.evaluate(() => {
    const landing = document.querySelector<HTMLElement>(".landing-marketing");
    const heading = document.querySelector<HTMLElement>(".landing-hero-title");

    return {
      body: landing ? getComputedStyle(landing).fontFamily : "",
      heading: heading ? getComputedStyle(heading).fontFamily : "",
    };
  });

  expect(typography.body.toLowerCase()).toContain("dm");
  expect(typography.heading.toLowerCase()).toContain("cormorant");
});

test("landing remains readable with reduced motion and at mobile width @smoke", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(
    page.getByRole("heading", {
      name: /linkedin notes, emails and job answers, written from facts you approved/i,
    }),
  ).toBeVisible();

  const state = await page.evaluate(() => {
    const reveal = document.querySelector<HTMLElement>(
      "[data-landing-hero-item]",
    );
    return {
      hasHorizontalOverflow:
        document.documentElement.scrollWidth > window.innerWidth,
      transform: reveal ? getComputedStyle(reveal).transform : "missing",
      visibility: reveal ? getComputedStyle(reveal).visibility : "missing",
    };
  });

  expect(state.hasHorizontalOverflow).toBe(false);
  expect(state.transform).toBe("none");
  expect(state.visibility).toBe("visible");
});

test("landing exposes public trust resources and trial-only pricing @smoke", async ({
  page,
}) => {
  await page.goto("/");

  await expect(
    page.getByRole("link", { name: "Illustrative example →", exact: true }),
  ).toHaveAttribute("href", "/demo");
  await expect(
    page.getByRole("link", { name: /current status/i }),
  ).toHaveAttribute("href", "/status");
  await expect(
    page.getByText(/refill checkout is not available yet/i),
  ).toBeVisible();
  await expect(page.getByText("Starter", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Plus", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Pro", { exact: true })).toHaveCount(0);
});

test("public metadata uses route-specific canonical URLs @smoke", async ({
  page,
}) => {
  const publicRoutes = [
    "/",
    "/demo",
    "/install",
    "/status",
    "/privacy",
    "/terms",
  ];

  for (const route of publicRoutes) {
    await page.goto(route);
    const canonical = page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveCount(1);
    await expect(canonical).toHaveAttribute(
      "href",
      `https://www.aletheia.live${route === "/" ? "" : route}`,
    );
  }
});

test("crawler metadata exposes only public canonical routes @smoke", async ({
  request,
}) => {
  const [robots, sitemap, image] = await Promise.all([
    request.get("/robots.txt"),
    request.get("/sitemap.xml"),
    request.get("/opengraph-image"),
  ]);

  await expect(robots).toBeOK();
  await expect(sitemap).toBeOK();
  await expect(image).toBeOK();
  expect(
    (await robots.text()).includes("https://www.aletheia.live/sitemap.xml"),
  ).toBe(true);
  const sitemapText = await sitemap.text();
  expect(sitemapText).toContain("https://www.aletheia.live/demo");
  expect(sitemapText).toContain("https://www.aletheia.live/install");
  expect(sitemapText).not.toContain("/auth/login");
  expect(image.headers()["content-type"]).toContain("image/png");
});

test("draft check shows its finished state without motion and can be replayed @smoke", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const check = page.getByRole("complementary", {
    name: /example of aletheia checking a draft/i,
  });
  await expect(check.getByText(/isn’t in your facts/u)).toBeVisible();
  await expect(check.getByRole("button", { name: "Play again" })).toBeHidden();

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const reason = check.getByText(/isn’t in your facts/u);
  await expect(reason).toBeVisible({ timeout: 8_000 });
  await check.getByRole("button", { name: "Play again" }).click();
  await expect(reason).toBeHidden();
  await expect(reason).toBeVisible({ timeout: 8_000 });
});

test("every story step becomes readable while scrolling @smoke", async ({
  page,
}) => {
  await page.goto("/");
  const items = page.locator("[data-story-item]");
  for (let index = 0; index < (await items.count()); index += 1) {
    await items
      .nth(index)
      .evaluate((item) =>
        item.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    await expect(items.nth(index)).toBeVisible();
    await expect(items.nth(index)).toHaveCSS("opacity", "1");
  }
});

test("shared links and titles describe each public page @smoke", async ({
  page,
}) => {
  const titles = new Set<string>();
  for (const route of ["/", "/demo", "/install", "/status"]) {
    await page.goto(route);
    const title = await page.title();
    expect(title.match(/Aletheia/gu)).toHaveLength(1);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      title,
    );
    titles.add(title);
  }
  expect(titles.size).toBe(4);
});

test("draft check waits until a phone visitor can see it @smoke", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/");
  const reason = page.getByText(/isn’t in your facts/u);
  await page.waitForTimeout(5_000);
  await expect(reason).toBeHidden();
  await page
    .locator("[data-check-draft]")
    .evaluate((draft) =>
      draft.scrollIntoView({ block: "center", behavior: "instant" }),
    );
  await expect(reason).toBeVisible({ timeout: 8_000 });
});
