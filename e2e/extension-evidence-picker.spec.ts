import {
  chromium,
  expect,
  test as base,
  type BrowserContext,
  type Route,
  type Worker,
} from "@playwright/test";
import { dirname, resolve } from "node:path";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import JSZip from "jszip";
import { extensionLoginCompletion } from "../ascendia-extension/lib/extension-login-proof.js";

const test = base.extend<{ slowReader: boolean; storeZip: boolean }>({
  slowReader: [false, { option: true }],
  storeZip: [false, { option: true }],
});

const first = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Policy prototype",
  kind: "technical_project",
};
const second = {
  id: "22222222-2222-4222-8222-222222222222",
  title: "Review guide",
  kind: "technical_project",
};
const jd =
  "Build and maintain a policy evaluation system, working with engineers to measure behavior and document deployment limits.";
const answer = Array.from({ length: 50 }, (_, index) => `word${index}`).join(
  " ",
);

declare const chrome: {
  tabs: {
    query: (_query: { url: string }) => Promise<Array<{ id: number }>>;
    get: (_tabId: number) => Promise<{ url?: string }>;
    sendMessage: (_tabId: number, _message: unknown) => Promise<unknown>;
  };
  storage: {
    session: { get: (_key: string | null) => Promise<Record<string, unknown>> };
    sync: { get: (_key: string | null) => Promise<Record<string, unknown>> };
    local: {
      set: (_values: Record<string, unknown>) => Promise<void>;
      get: (_key: string | null) => Promise<Record<string, unknown>>;
    };
  };
};

async function signIn(worker: Worker, id: string, expiresIn = 3600) {
  await worker.evaluate(
    async ({ userId, expiresIn }) => {
      await chrome.storage.local.set({
        profileExtractionConsent: true,
        aletheia_auth: {
          access_token: `token-${userId}`,
          refresh_token: "unused",
          expires_at: Math.floor(Date.now() / 1000) + expiresIn,
          supabase_url: "https://www.aletheia.live",
          supabase_anon_key: "synthetic-key",
          user: { id: userId, email: `${userId}@example.test` },
        },
      });
    },
    { userId: id, expiresIn },
  );
}

let browser: BrowserContext;
let scratchExtension: string | undefined;
test.beforeEach(async ({ slowReader, storeZip }) => {
  let extension = resolve("ascendia-extension/dist");
  if (storeZip) {
    const zip = await JSZip.loadAsync(
      await readFile(resolve(extension, "aletheia-extension.zip")),
    );
    scratchExtension = await mkdtemp(resolve(tmpdir(), "aletheia-store-zip-"));
    extension = scratchExtension;
    for (const file of Object.values(zip.files)) {
      if (file.dir) continue;
      const destination = resolve(extension, file.name);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, await file.async("nodebuffer"));
    }
  }
  if (slowReader) {
    scratchExtension = await mkdtemp(resolve(tmpdir(), "ale55-chromium-"));
    await cp(extension, scratchExtension, { recursive: true });
    extension = scratchExtension;
    // Exercise the built panel and worker with a controllably delayed reader.
    await writeFile(
      resolve(extension, "content/linkedin-reader.js"),
      `
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message.action !== "getProfile") return;
        const name = document.title;
        const respond = () => sendResponse({ success: true, profile: {
          name, profileMarkdown: name + " builds evaluation tools for applied AI systems.",
        } });
        if (name !== "Alice") { respond(); return; }
        const root = document.documentElement;
        root.dataset.readerPending = "true";
        if (root.dataset.releaseReader) { respond(); return; }
        const observer = new MutationObserver(() => {
          if (!root.dataset.releaseReader) return;
          observer.disconnect();
          respond();
        });
        observer.observe(root, { attributes: true, attributeFilter: ["data-release-reader"] });
        return true;
      });
    `,
    );
  }
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      "--host-resolver-rules=MAP www.aletheia.live 127.0.0.1, MAP aletheia.live 127.0.0.1, MAP www.linkedin.com 127.0.0.1",
    ],
  });
});
test.afterEach(async () => {
  await browser?.close();
  if (scratchExtension) {
    await rm(scratchExtension, { recursive: true, force: true });
    scratchExtension = undefined;
  }
});

async function openPanel(worker: Worker) {
  const page = await browser.newPage();
  await page.goto(
    `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
  );
  await expect(page.locator("#userBadge")).toBeVisible();
  return page;
}

test.describe("Message Focus worker boundary", () => {
  async function openFocusPanel(
    supported: boolean | undefined,
    onFocusedRequest?: (_route: Route) => Promise<void>,
  ) {
    const target = "https://www.linkedin.com/in/message-focus-fixture";
    const requests: Record<string, unknown>[] = [];
    await browser.route(target, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Alex Example | LinkedIn</title><main>Alex Example leads policy evaluation and data platform tooling at Example Labs.</main>",
      }),
    );
    await browser.route(
      "https://www.aletheia.live/api/extension/config",
      (route) =>
        route.fulfill({
          json:
            supported === undefined
              ? {}
              : { capabilities: { messageFocus: supported } },
        }),
    );
    await browser.route(
      "https://www.aletheia.live/api/extension/generate",
      async (route) => {
        if (route.request().method() !== "POST")
          return route.fulfill({ json: {} });
        const payload = route.request().postDataJSON() as Record<
          string,
          unknown
        >;
        requests.push(payload);
        if (payload.messageFocus && onFocusedRequest)
          return onFocusedRequest(route);
        return payload.messageFocus
          ? route.fulfill({
              status: 422,
              json: {
                success: false,
                code: "MESSAGE_FOCUS_NO_MATCH",
                error: "No eligible reviewed experience matches this focus",
                message:
                  "Edit or clear Message focus, or confirm a matching fact.",
              },
            })
          : route.fulfill({
              json: {
                success: true,
                category: "linkedin_connection",
                body: "Hi Alex, I'm interested in your data platform work. Open to connecting? Thanks.",
              },
            });
      },
    );
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    await signIn(worker, "user-a");
    const profile = await browser.newPage();
    await profile.goto(target);
    const panel = await browser.newPage();
    await profile.bringToFront();
    await panel.goto(
      `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
    );
    await expect(panel.locator("#profileName")).toHaveText("Alex Example");
    return { panel, profile, requests, worker };
  }

  test("ALE-79 warnings preserve inputs and invalidate drafts @smoke", async () => {
    const { panel } = await openFocusPanel(true);
    let mode = "success";
    let release: (() => void) | undefined;
    await browser.route(
      "https://www.aletheia.live/api/extension/generate",
      async (route) => {
        if (mode === "late")
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        if (mode === "success" || mode === "late")
          return route.fulfill({
            json: {
              success: true,
              category: "linkedin_connection",
              body: "Previous complete draft.",
            },
          });
        return route.fulfill({
          status: mode === "server" ? 503 : 422,
          json: {
            code:
              mode === "server"
                ? "PROVIDER_UNAVAILABLE"
                : "INSUFFICIENT_GROUNDING",
            error:
              mode === "safety"
                ? "The selected context contains instruction-like or encoded text. Try another profile or remove that text from the job description."
                : "No usable facts.",
            ...(mode === "legacy" || mode === "server" || mode === "safety"
              ? {}
              : {
                  linkedinGuidance: {
                    reason: mode,
                    connectionNoteLimit: 200,
                    excerpt: "PRIVATE_GUIDANCE_CANARY",
                  },
                }),
          },
        });
      },
    );
    await panel.locator("#connectionNoteLimit").selectOption("200");
    await panel.locator("#generateBtn").click();
    await expect(panel.locator("#messageText")).toHaveText(
      "Previous complete draft.",
    );
    await expect(panel.locator("#generateBtn")).toBeEnabled();
    await panel
      .locator("#jdInput")
      .fill(
        "Museum catalogue specialist. Preserve paper manuscripts and organize archival collections.",
      );
    await expect(panel.locator("#output")).toBeHidden();
    for (const [reason, title, guidance] of [
      ["no_matching_evidence", "Matching reviewed evidence needed", "matching"],
      ["note_limit", "Complete fact exceeds note limit", "200-character"],
      ["missing_context", "More context needed", "Job Description"],
      ["legacy", "More context or reviewed evidence needed", "reviewed"],
      [
        "safety",
        "More context or reviewed evidence needed",
        "remove that text",
      ],
    ]) {
      mode = reason!;
      await panel.locator("#generateBtn").click();
      const warning = panel.locator("#errorMessage");
      await expect(warning).toHaveClass(/evidence-warning/);
      await expect(warning).toContainText(title!);
      await expect(warning).toContainText(guidance!);
      await expect(warning).toBeFocused();
      await expect(warning).toHaveAttribute("role", "alert");
      await expect(warning).not.toContainText(
        /HTTP|INSUFFICIENT_GROUNDING|PRIVATE_GUIDANCE_CANARY/,
      );
      await expect(panel.locator("#jdInput")).toHaveValue(/Museum catalogue/);
      await expect(panel.locator("#connectionNoteLimit")).toHaveValue("200");
      await expect(panel.locator("#output")).toBeHidden();
      if (reason === "no_matching_evidence") {
        await expect(warning).toContainText("Interest-only example");
        await panel.keyboard.press("Tab");
        await expect(panel.locator("#errorAction")).toBeFocused();
      }
      await expect(panel.locator("#generateBtn")).toBeEnabled();
    }
    mode = "server";
    await panel.locator("#generateBtn").click();
    await expect(panel.locator("#errorText")).toContainText("No usable facts.");
    await expect(panel.locator("#errorMessage")).not.toHaveClass(
      /evidence-warning/,
    );
    await expect(panel.locator("#generateBtn")).toBeEnabled();
    mode = "late";
    await panel.locator("#generateBtn").click();
    await expect.poll(() => Boolean(release)).toBe(true);
    await panel.locator("#jdInput").evaluate((node) => {
      (node as HTMLTextAreaElement).value = "Changed during generation";
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    release!();
    await expect(panel.locator("#generateBtn")).toBeEnabled();
    await expect(panel.locator("#output")).toBeHidden();
  });

  for (const field of [
    "connectionNoteLimit",
    "intent",
    "category",
    "messageFocus",
    "story",
  ]) {
    test(`ALE-79 clears previous outreach after ${field} changes @smoke`, async () => {
      const { panel } = await openFocusPanel(true);
      await browser.route(
        "https://www.aletheia.live/api/extension/evidence",
        (route) =>
          route.fulfill({ json: { success: true, evidence: [first] } }),
      );
      await panel.locator("#generateBtn").click();
      await expect(panel.locator("#output")).toBeVisible();
      await expect(panel.locator("#generateBtn")).toBeEnabled();
      if (field === "story") {
        await panel.locator("#evidencePicker summary").click();
        await panel.locator("#evidenceChoices input").check();
      } else if (field === "messageFocus") {
        await panel
          .locator("#messageFocus")
          .fill("Focus on reviewed implementation work");
      } else {
        const value =
          field === "connectionNoteLimit"
            ? "200"
            : field === "intent"
              ? "referral"
              : "cold_email";
        await panel.locator(`#${field}`).selectOption(value);
      }
      await expect(panel.locator("#output")).toBeHidden();
      await expect(panel.locator("#messageText")).toBeEmpty();
    });
  }

  for (const supported of [undefined, false]) {
    test(`hides focus and omits it from the request when capability is ${supported}`, async () => {
      const { panel, requests } = await openFocusPanel(supported);
      await expect(
        panel.getByRole("textbox", { name: /message focus/i }),
      ).toBeHidden();
      await panel.locator("#jdInput").fill(jd);
      await panel.locator("#generateBtn").click();
      await expect.poll(() => requests.length).toBe(1);
      expect(requests[0]).toMatchObject({ jd });
      expect(requests[0]).not.toHaveProperty("messageFocus");
    });
  }

  test("sends normalized focus, clears it explicitly after no match, and keeps it out of storage", async () => {
    const { panel, profile, requests, worker } = await openFocusPanel(true);
    const field = panel.getByRole("textbox", { name: /message focus/i });
    const canary = "ＦｏｃｕｓＰｒｉｖａｔｅＣａｎａｒｙ";
    await expect(field).toBeVisible();
    await expect(field).toHaveAttribute("maxlength", "500");
    await expect(field).toHaveJSProperty("spellcheck", false);
    await panel.locator("#jdInput").fill(jd);
    await field.fill(`  ${canary}  `);
    await panel.locator("#generateBtn").click();
    await expect(
      panel.getByText(
        "Edit or clear Message focus, or confirm a matching fact.",
      ),
    ).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      jd,
      messageFocus: "FocusPrivateCanary",
    });
    await panel.getByRole("button", { name: /clear message focus/i }).click();
    await expect(field).toHaveValue("");
    await expect(panel.locator("#jdInput")).toHaveValue(jd);
    expect(requests).toHaveLength(1);
    await panel.locator("#generateBtn").click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]).not.toHaveProperty("messageFocus");

    await field.fill(canary);
    await panel.close();
    await profile.bringToFront();
    const reopened = await openPanel(worker);
    await expect(
      reopened.getByRole("textbox", { name: /message focus/i }),
    ).toHaveValue("");
    const storage = await worker.evaluate(async () =>
      JSON.stringify([
        await chrome.storage.local.get(null),
        await chrome.storage.session.get(null),
        await chrome.storage.sync.get(null),
      ]),
    );
    expect(storage.normalize("NFKC")).not.toContain("FocusPrivateCanary");
  });
  test("dismisses old recovery actions while a new focused draft is pending", async () => {
    let pending: Route | undefined;
    const { panel, requests } = await openFocusPanel(true, async (route) => {
      if (route.request().postDataJSON().messageFocus === "Evaluation") {
        pending = route;
        return;
      }
      await route.fulfill({
        status: 422,
        json: { code: "MESSAGE_FOCUS_NO_MATCH" },
      });
    });
    const field = panel.getByRole("textbox", { name: /message focus/i });
    const clear = panel.getByRole("button", { name: /clear message focus/i });
    const edit = panel.getByRole("button", { name: /edit message focus/i });
    await field.fill("Unmatched topic");
    await panel.locator("#generateBtn").click();
    await expect(clear).toBeVisible();
    await edit.click();
    await field.fill("Evaluation");
    await panel.locator("#generateBtn").click();
    await expect.poll(() => pending !== undefined).toBe(true);
    await expect(panel.locator("#errorMessage")).toBeHidden();
    await expect(clear).toBeHidden();
    await expect(edit).toBeHidden();
    await pending!.fulfill({
      json: {
        success: true,
        category: "linkedin_connection",
        selectionStatus: "matched",
        body: "Hi Alex, I built policy evaluation tools. Open to connecting?",
      },
    });
    await expect(panel.locator("#messageText")).toContainText(
      "policy evaluation",
    );
    await expect(field).toHaveValue("Evaluation");
    expect(requests).toHaveLength(2);
  });

  test("dismisses the focus error when the job description changes", async () => {
    const { panel, requests } = await openFocusPanel(true);
    const field = panel.getByRole("textbox", { name: /message focus/i });
    await field.fill("Unmatched topic");
    await panel.locator("#generateBtn").click();
    await expect(panel.locator("#messageFocusRecovery")).toBeVisible();
    await panel.locator("#jdInput").fill(jd);
    await expect(field).toHaveValue("");
    await expect(panel.locator("#errorMessage")).toBeHidden();
    expect(requests).toHaveLength(1);
  });

  test("keeps focus recovery visible after an earlier Auto-Fill error expires", async () => {
    const { panel, requests } = await openFocusPanel(true);
    const generate = panel.locator("#generateBtn");
    const error = panel.locator("#errorMessage");
    const clear = panel.getByRole("button", { name: /clear message focus/i });

    await generate.click();
    await expect(panel.locator("#fillBtn")).toBeVisible();
    await panel.clock.install();
    await panel.locator("#fillBtn").click();
    await expect(error).toBeVisible();
    await panel
      .getByRole("textbox", { name: /message focus/i })
      .fill("Unmatched topic");
    await generate.click();
    await expect(clear).toBeVisible();
    // The earlier five-second timer must not dismiss this persistent response.
    await panel.clock.fastForward(5_500);
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(error).toBeHidden();
    expect(requests).toHaveLength(2);
  });

  test("rejects normalized overflow and clears on category changes", async () => {
    const { panel, requests } = await openFocusPanel(true);
    const field = panel.getByRole("textbox", { name: /message focus/i });
    await field.fill("ﬃ".repeat(167));
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(panel.locator("#generateBtn")).toBeDisabled();
    await expect(panel.getByText(/within 500 characters/)).toBeVisible();
    await panel.locator("#category").selectOption("yc_application");
    await expect(field).toBeHidden();
    await expect(panel.locator("#messageFocus")).toHaveValue("");
    expect(requests).toHaveLength(0);
  });

  for (const matched of [false, true]) {
    test(`accepts only a focus-confirmed response from the backend (matched=${matched})`, async () => {
      const { panel, requests, worker } = await openFocusPanel(true, (route) =>
        route.fulfill({
          json: {
            success: true,
            category: "linkedin_connection",
            ...(matched ? { selectionStatus: "matched" } : {}),
            body: "Hi Alex, I built policy evaluation tools. Open to connecting? Thanks.",
          },
        }),
      );
      const field = panel.getByRole("textbox", { name: /message focus/i });
      await field.fill("FocusPrivateCanary");
      await panel.locator("#generateBtn").click();
      if (matched) {
        await expect(panel.locator("#messageText")).toContainText(
          "I built policy evaluation tools.",
        );
        expect(
          await worker.evaluate(
            async () =>
              (await chrome.storage.local.get("lastGeneration")).lastGeneration,
          ),
        ).toBeUndefined();
      } else {
        await expect(
          panel.getByText("Clear Message focus to use automatic generation."),
        ).toBeVisible();
        await expect(panel.locator("#output")).toBeHidden();
      }
      expect(requests).toHaveLength(1);
    });
  }

  test("removes a displayed focused draft and its actions after switching recipients", async () => {
    const { panel, profile } = await openFocusPanel(true, (route) =>
      route.fulfill({
        json: {
          success: true,
          category: "linkedin_connection",
          selectionStatus: "matched",
          body: "Hi Alex, I built policy evaluation tools. Open to connecting?",
        },
      }),
    );
    await panel
      .getByRole("textbox", { name: /message focus/i })
      .fill("Evaluation");
    await panel.locator("#generateBtn").click();
    await expect(panel.locator("#output")).toBeVisible();
    await expect(panel.locator("#fillBtn")).toBeVisible();
    const next = "https://www.linkedin.com/in/next-focus-recipient";
    await browser.route(next, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Jamie Example | LinkedIn</title><main>Jamie Example leads policy evaluation and data platform tooling at Example Labs.</main>",
      }),
    );
    await profile.bringToFront();
    await profile.goto(next);
    await expect(panel.locator("#profileBanner")).toBeVisible();
    await expect(panel.locator("#profileName")).toHaveText("Jamie Example");
    await expect(panel.locator("#output")).toBeHidden();
    await expect(panel.locator("#messageText")).toBeEmpty();
    await expect(panel.locator("#fillBtn")).toBeHidden();
  });

  for (const change of ["recipient", "account"] as const) {
    test(`discards a pending focused draft after the ${change} changes`, async () => {
      let pending: Route | undefined;
      const { panel, profile, requests, worker } = await openFocusPanel(
        true,
        async (route) => {
          pending = route;
        },
      );
      const field = panel.getByRole("textbox", { name: /message focus/i });
      await field.fill("FocusPrivateCanary");
      await panel.locator("#generateBtn").click();
      await expect.poll(() => requests.length).toBe(1);
      if (change === "recipient") {
        const next = "https://www.linkedin.com/in/other-focus-fixture";
        await browser.route(next, (route) =>
          route.fulfill({
            contentType: "text/html",
            body: "<title>Jamie Example | LinkedIn</title><main>Jamie Example leads policy evaluation and data platform tooling at Example Labs.</main>",
          }),
        );
        await profile.goto(next);
        await expect(panel.locator("#profileName")).toHaveText("Jamie Example");
      } else {
        await signIn(worker, "user-b");
        await expect(panel.locator("#userBadge")).toContainText(
          "user-b@example.test",
        );
      }
      await pending!.fulfill({
        json: {
          success: true,
          category: "linkedin_connection",
          selectionStatus: "matched",
          body: "Old recipient draft",
        },
      });
      await expect(panel.locator("#generateBtn")).toBeEnabled();
      await expect(field).toHaveValue("");
      await expect(panel.getByText("Old recipient draft")).toBeHidden();
      expect(requests).toHaveLength(1);
    });
  }
});

test("the packaged extension leaves a LinkedIn composer untouched when the draft exceeds its limit", async () => {
  const url = "https://www.linkedin.com/in/composer-fixture";
  await browser.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<textarea hidden name="message" maxlength="300">Unrelated draft</textarea>
      <div role="dialog" aria-label="Add a note">
        <textarea name="message" maxlength="200">Existing text</textarea>
        <div><span aria-live="polite">13/300</span></div>
      </div>
      <div style="opacity: 0">
        <textarea placeholder="Add a note" maxlength="300">Fading draft</textarea>
      </div>
      <textarea placeholder="Add a note for yourself">Personal note</textarea>
      <div role="dialog" aria-label="New message">
        <textarea name="message" maxlength="300">InMail draft</textarea>
      </div>`,
    }),
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  const page = await browser.newPage();
  await page.goto(url);
  const invitation = page.locator('[aria-label="Add a note"]');
  const fading = page.locator('textarea[placeholder="Add a note"]');
  const personal = page.getByPlaceholder("Add a note for yourself", {
    exact: true,
  });
  const textarea = invitation.locator("textarea");
  const inmail = page
    .getByRole("dialog", { name: "New message" })
    .getByRole("textbox");
  const unrelated = page.locator("textarea[hidden]");
  const fill = (length: number) =>
    worker.evaluate(
      async ({ url, length }) => {
        const [tab] = await chrome.tabs.query({ url });
        return chrome.tabs.sendMessage(tab!.id, {
          action: "autoFill",
          data: { category: "linkedin_connection", body: "x".repeat(length) },
        });
      },
      { url, length },
    );

  await expect
    .poll(async () => fill(201))
    .toMatchObject({
      success: false,
      error: expect.stringContaining("200 characters"),
    });
  await expect(textarea).toHaveValue("Existing text");
  await expect(unrelated).toHaveValue("Unrelated draft");
  await expect(page.getByText("Message Filled!")).toHaveCount(0);
  await textarea.evaluate((element) => element.removeAttribute("maxlength"));
  const counter = invitation.locator('[aria-live="polite"]');
  await counter.evaluate((element) =>
    element.setAttribute("style", "visibility: hidden"),
  );
  expect(await fill(201)).toMatchObject({ success: false });
  await expect(textarea).toHaveValue("Existing text");
  await counter.evaluate((element) => element.removeAttribute("style"));
  expect(await fill(301)).toMatchObject({
    success: false,
    error: expect.stringContaining("300 characters"),
  });
  await expect(textarea).toHaveValue("Existing text");
  expect(await fill(300)).toMatchObject({ success: true });
  await expect(textarea).toHaveValue("x".repeat(300));
  await counter.evaluate((element) => {
    element.textContent = "300/500";
  });
  expect(await fill(201)).toMatchObject({ success: false });
  await expect(textarea).toHaveValue("x".repeat(300));
  await textarea.fill("Existing text");
  await counter.evaluate((element) => {
    element.textContent = "13/100";
  });
  expect(await fill(101)).toMatchObject({
    success: false,
    error: expect.stringContaining("100 characters"),
  });
  await counter.evaluate((element) => element.remove());
  expect(await fill(201)).toMatchObject({ success: false });
  await expect(textarea).toHaveValue("Existing text");
  expect(await fill(200)).toMatchObject({ success: true });
  await expect(textarea).toHaveValue("x".repeat(200));
  await textarea.evaluate((element) =>
    element.setAttribute("maxlength", "300"),
  );
  expect(await fill(201)).toMatchObject({ success: true });
  await expect(textarea).toHaveValue("x".repeat(201));
  await expect(unrelated).toHaveValue("Unrelated draft");
  await expect(inmail).toHaveValue("InMail draft");
  await invitation.evaluate((element) => element.setAttribute("hidden", ""));
  expect(await fill(200)).toMatchObject({ success: false });
  await expect(inmail).toHaveValue("InMail draft");
  await expect(fading).toHaveValue("Fading draft");
  await expect(personal).toHaveValue("Personal note");
  await invitation.evaluate((element) => element.removeAttribute("hidden"));
  await textarea.evaluate((element) => element.setAttribute("readonly", ""));
  expect(await fill(200)).toMatchObject({ success: false });
  await expect(textarea).toHaveValue("x".repeat(201));
  await textarea.evaluate((element) => {
    element.removeAttribute("readonly");
    element.setAttribute("disabled", "");
  });
  expect(await fill(200)).toMatchObject({ success: false });
  await expect(textarea).toHaveValue("x".repeat(201));
});

test.describe("Store ZIP", () => {
  test.use({ storeZip: true });

  for (const layout of ["shadow", "standalone"] as const) {
    test(`the Store ZIP honors the counter linked to a ${layout} note`, async () => {
      const url = `https://www.linkedin.com/in/linked-counter-${layout}`;
      const note = `<div><textarea id="note" name="message" placeholder="Add a note" maxlength="300"
        aria-describedby="hint invisible count">Existing note</textarea></div>
        <footer><p id="hint">Please add a short note</p>
        <span id="invisible" hidden aria-live="polite">13/10</span>
        ${
          layout === "shadow"
            ? '<div id="count"><span>Note length</span><span aria-live="polite">13/200</span></div>'
            : '<span id="count">13/200</span>'
        }</footer>`;
      await browser.route(url, (route) =>
        route.fulfill({
          contentType: "text/html",
          body:
            layout === "shadow"
              ? `<div id="interop-outlet"><template shadowrootmode="open">
                <section role="dialog" aria-label="Add a note to your invitation">
                  ${note}<button id="send" type="button" onclick="this.dataset.clicked='true'">Send invitation</button>
                </section>
              </template></div>`
              : note,
        }),
      );
      const worker =
        browser.serviceWorkers()[0] ??
        (await browser.waitForEvent("serviceworker"));
      const page = await browser.newPage();
      await page.goto(url);
      const field = page.locator("#note");
      const fill = (length: number) =>
        worker.evaluate(
          async ({ url, length }) => {
            const [tab] = await chrome.tabs.query({ url });
            return chrome.tabs.sendMessage(tab!.id, {
              action: "autoFill",
              data: {
                category: "linkedin_connection",
                body: "x".repeat(length),
              },
            });
          },
          { url, length },
        );

      let result: unknown;
      await expect
        .poll(async () => {
          try {
            result = await fill(250);
            return true;
          } catch (error) {
            if (
              !(error instanceof Error) ||
              !error.message.includes("Receiving end does not exist")
            )
              throw error;
            return false;
          }
        })
        .toBe(true);
      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining("200 characters"),
      });
      await expect(field).toHaveValue("Existing note");
      expect(await fill(200)).toMatchObject({ success: true });
      await expect(field).toHaveValue("x".repeat(200));

      await field.evaluate((textarea) => {
        const root = textarea.getRootNode() as Document | ShadowRoot;
        const counter = root.getElementById("count")!;
        const count = document.createElement("span");
        count.textContent = "13/200";
        counter.replaceChildren(count);
        counter.setAttribute("style", "display: contents");
      });
      expect(await fill(250)).toMatchObject({
        success: false,
        error: expect.stringContaining("200 characters"),
      });
      await expect(field).toHaveValue("x".repeat(200));

      await field.evaluate((textarea) => {
        textarea.removeAttribute("maxlength");
        const root = textarea.getRootNode() as Document | ShadowRoot;
        const counter = root.getElementById("count")!;
        const hidden = document.createElement("span");
        hidden.setAttribute("aria-live", "polite");
        hidden.hidden = true;
        hidden.textContent = "0/300";
        counter.replaceChildren(hidden);
        counter.setAttribute("style", "display: block; min-height: 20px");
      });
      expect(await fill(250)).toMatchObject({
        success: false,
        error: expect.stringContaining("200 characters"),
      });
      await expect(field).toHaveValue("x".repeat(200));
      await field.evaluate((textarea) => {
        const root = textarea.getRootNode() as Document | ShadowRoot;
        const hidden = root.getElementById("count")!.firstElementChild!;
        hidden.removeAttribute("hidden");
        hidden.setAttribute(
          "style",
          "position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap",
        );
      });
      expect(await fill(250)).toMatchObject({
        success: false,
        error: expect.stringContaining("200 characters"),
      });
      await expect(field).toHaveValue("x".repeat(200));

      await field.evaluate((textarea) => {
        const root = textarea.getRootNode() as Document | ShadowRoot;
        const counter = root.getElementById("count")!;
        const clipped = document.createElement("span");
        clipped.setAttribute(
          "style",
          "position: absolute; width: 0; height: 0; overflow: hidden; white-space: nowrap",
        );
        const count = document.createElement("span");
        count.setAttribute("aria-live", "polite");
        count.textContent = "0/300";
        clipped.append(count);
        counter.replaceChildren(clipped);
      });
      expect(await fill(250)).toMatchObject({
        success: false,
        error: expect.stringContaining("200 characters"),
      });
      await expect(field).toHaveValue("x".repeat(200));

      await field.evaluate((textarea) => {
        textarea.setAttribute("maxlength", "300");
        const root = textarea.getRootNode() as Document | ShadowRoot;
        const counter = root.getElementById("count")!;
        const wrapper = counter.firstElementChild!;
        const count = wrapper.firstElementChild!;
        counter.setAttribute("style", "position: relative; min-height: 20px");
        wrapper.setAttribute(
          "style",
          "display: block; width: 0; height: 0; overflow: hidden",
        );
        count.setAttribute("style", "position: absolute; top: 0; left: 0");
        count.textContent = "13/200";
      });
      expect(await fill(250)).toMatchObject({
        success: false,
        error: expect.stringContaining("200 characters"),
      });
      await expect(field).toHaveValue("x".repeat(200));
      if (layout === "shadow")
        expect(
          await page.locator("#send").getAttribute("data-clicked"),
        ).toBeNull();
    });
  }

  test("the Store ZIP rejects clipped fields and counters unrelated to the composer", async () => {
    const url = "https://www.linkedin.com/in/untrusted-composer-counter";
    await browser.route(url, (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<div id="interop-outlet"><template shadowrootmode="open">' +
          '<section role="dialog" aria-label="Add a note to your invitation">' +
          '<div id="note-wrap" style="height:0;overflow:hidden">' +
          '<textarea id="note" name="message" aria-describedby="counter">Existing note</textarea></div>' +
          '<span id="counter" aria-live="polite">13/300</span>' +
          '<button id="send" onclick="this.dataset.clicked=\'true\'">Send invitation</button>' +
          "</section></template></div>",
      }),
    );
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    const page = await browser.newPage();
    await page.goto(url);
    const fill = (length: number) =>
      worker.evaluate(
        async ({ url, length }) => {
          const [tab] = await chrome.tabs.query({ url });
          return chrome.tabs.sendMessage(tab!.id, {
            action: "autoFill",
            data: { category: "linkedin_connection", body: "x".repeat(length) },
          });
        },
        { url, length },
      );

    const note = page.locator("#note");
    expect.soft(await fill(150)).toMatchObject({ success: false });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });

    await note.evaluate((field) => {
      const root = field.getRootNode() as ShadowRoot;
      root.getElementById("note-wrap")!.removeAttribute("style");
      root.getElementById("counter")!.style.clipPath = "inset(100%)";
      (field as HTMLTextAreaElement).value = "Existing note";
    });
    expect.soft(await fill(250)).toMatchObject({
      success: false,
      error: expect.stringContaining("200 characters"),
    });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    await page.locator("#counter").evaluate((counter) => {
      counter.removeAttribute("style");
      counter.textContent = "12/300";
    });
    expect(await fill(250)).toMatchObject({ success: false });
    await expect(note).toHaveValue("Existing note");
    await page.locator("#counter").evaluate((counter) => {
      counter.textContent = "13/300";
    });
    await page.locator("#counter").evaluate((counter) => {
      counter.setAttribute("aria-label", "Team member count");
    });
    expect.soft(await fill(250)).toMatchObject({ success: false });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    await page.locator("#counter").evaluate((counter) => {
      counter.removeAttribute("aria-label");
      counter.setAttribute(
        "style",
        "display:block;width:3ch;overflow:hidden;white-space:nowrap",
      );
      (counter.getRootNode() as ShadowRoot).querySelector<HTMLTextAreaElement>(
        "#note",
      )!.value = "Existing note";
    });
    expect.soft(await fill(250)).toMatchObject({ success: false });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    await page.locator("#counter").evaluate((counter) => {
      counter.removeAttribute("style");
      const root = counter.getRootNode() as ShadowRoot;
      root.querySelector<HTMLTextAreaElement>("#note")!.value = "Existing note";
      const other = document.createElement("section");
      other.setAttribute("role", "dialog");
      counter.after(other);
      other.append(counter);
    });
    expect.soft(await fill(250)).toMatchObject({ success: false });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    await page.locator("#counter").evaluate((counter) => {
      const root = counter.getRootNode() as ShadowRoot;
      const field = root.querySelector<HTMLTextAreaElement>("#note")!;
      field.value = "Existing note";
      field.style.clipPath = "inset(0)";
      const other = counter.parentElement!;
      other.before(counter);
      other.remove();
    });
    expect(await fill(250)).toMatchObject({ success: true });
    await expect(note).toHaveValue("x".repeat(250));

    await page.locator("#counter").evaluate((counter) => {
      const root = counter.getRootNode() as ShadowRoot;
      root.querySelector<HTMLTextAreaElement>("#note")!.value = "Existing note";
      counter.innerHTML =
        '<span id="counter-host"><span aria-live="polite">13/300</span></span>';
      const nested = counter
        .querySelector("#counter-host")!
        .attachShadow({ mode: "open" });
      nested.innerHTML =
        '<span aria-label="Team member count"><slot></slot></span>';
    });
    expect
      .soft(await fill(250), "slotted unrelated counter")
      .toMatchObject({ success: false });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    await page.locator("#counter").evaluate((counter) => {
      const root = counter.getRootNode() as ShadowRoot;
      root.querySelector<HTMLTextAreaElement>("#note")!.value = "Existing note";
      counter.textContent = "13/300";
    });

    for (const [selector, style, length] of [
      ["#note", "position:fixed;left:-10000px", 150],
      ["#counter", "position:fixed;left:-10000px", 250],
      ["#counter", "display:block;height:0;contain:paint", 250],
      [
        "#counter",
        "display:block;width:3ch;overflow:hidden;white-space:nowrap;font-family:monospace;transform:scale(.4);transform-origin:top left",
        250,
      ],
      ["#counter", "color:transparent", 250],
      ["#counter", "filter:opacity(0)", 250],
      ["#counter", "mask-image:linear-gradient(transparent,transparent)", 250],
    ] as const) {
      await note.evaluate(
        (field, fixture) => {
          (field as HTMLTextAreaElement).value = "Existing note";
          const root = field.getRootNode() as ShadowRoot;
          root
            .querySelector(fixture.selector)!
            .setAttribute("style", fixture.style);
        },
        { selector, style },
      );
      expect.soft(await fill(length)).toMatchObject({ success: false });
      await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
      await page
        .locator(selector)
        .evaluate((element) => element.removeAttribute("style"));
    }
    await page.locator("#counter").evaluate((counter) => {
      counter.setAttribute(
        "style",
        "display:block;width:12ch;overflow:hidden;white-space:nowrap;transform:scale(.4);transform-origin:top left",
      );
    });
    expect(await fill(250)).toMatchObject({ success: true });
    await expect(note).toHaveValue("x".repeat(250));
    await page.locator("#counter").evaluate((counter) => {
      const root = counter.getRootNode() as ShadowRoot;
      root.querySelector<HTMLTextAreaElement>("#note")!.value = "Existing note";
      counter.removeAttribute("style");
      counter.setAttribute("aria-label", "Team member count");
      counter.innerHTML = '<span aria-live="polite">13/300</span>';
    });
    expect.soft(await fill(250)).toMatchObject({ success: false });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    for (const structure of [
      '<span aria-live="polite" aria-label="Team member count">13/300</span>',
      '<span id="counter" aria-live="polite">13/300</span>',
    ]) {
      await page.locator("#counter").evaluate((counter, contents) => {
        const root = counter.getRootNode() as ShadowRoot;
        root.querySelector<HTMLTextAreaElement>("#note")!.value =
          "Existing note";
        counter.removeAttribute("aria-label");
        if (contents.includes('id="counter"')) {
          counter.removeAttribute("id");
          counter.setAttribute("aria-label", "Team member count");
        }
        counter.innerHTML = contents;
      }, structure);
      expect.soft(await fill(250)).toMatchObject({ success: false });
      await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    }
    expect(await page.locator("#send").getAttribute("data-clicked")).toBeNull();

    await page.locator("body").evaluate((body) => {
      body.innerHTML =
        '<textarea id="note" placeholder="Add a note">Existing note</textarea>' +
        '<span aria-live="polite">Saved</span>' +
        '<span aria-live="polite" aria-label="Team member count">13/300</span>';
    });
    expect.soft(await fill(250)).toMatchObject({
      success: false,
      error: expect.stringContaining("200 characters"),
    });
    await expect.soft(note).toHaveValue("Existing note", { timeout: 500 });
    await note.evaluate((field) => {
      (field as HTMLTextAreaElement).value = "Existing note";
      const counter = field.nextElementSibling!;
      counter.textContent = "12/100";
    });
    expect(await fill(150)).toMatchObject({ success: true });
  });

  test("the packaged extension fills only the live-shaped LinkedIn shadow composer", async () => {
    const url = "https://www.linkedin.com/in/shadow-composer-fixture";
    await browser.route(url, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<textarea name="message" id="dm">Unrelated message</textarea>
      <div id="interop-outlet"><template shadowrootmode="open">
        <div role="dialog" aria-labelledby="send-invite-modal">
          <h2 id="send-invite-modal">Add a note to your invitation</h2>
          <textarea name="message" id="custom-message" placeholder="Ex: We know each other from…">Existing note</textarea>
          <div><span aria-live="polite">13/300</span></div>
          <button type="submit">Send invitation</button>
        </div>
      </template></div>`,
      }),
    );
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    const page = await browser.newPage();
    await page.goto(url);
    const host = page.locator("#interop-outlet");
    const note = host.locator("#custom-message");
    const send = host.getByRole("button", { name: "Send invitation" });
    await send.evaluate((button) => {
      button.addEventListener("click", () =>
        button.setAttribute("data-clicked", "true"),
      );
    });
    const fill = (length: number) =>
      worker.evaluate(
        async ({ url, length }) => {
          const [tab] = await chrome.tabs.query({ url });
          return chrome.tabs.sendMessage(tab!.id, {
            action: "autoFill",
            data: { category: "linkedin_connection", body: "x".repeat(length) },
          });
        },
        { url, length },
      );

    expect(await fill(301)).toMatchObject({
      success: false,
      error: expect.stringContaining("300 characters"),
    });
    await expect(note).toHaveValue("Existing note");
    expect(await fill(300)).toMatchObject({ success: true });
    await expect(note).toHaveValue("x".repeat(300));
    await expect(page.locator("#dm")).toHaveValue("Unrelated message");
    expect(await send.getAttribute("data-clicked")).toBeNull();

    await host.evaluate((element) =>
      element.setAttribute("aria-hidden", "true"),
    );
    expect(await fill(200)).toMatchObject({ success: false });
    await expect(note).toHaveValue("x".repeat(300));
    await host.evaluate((element) => element.removeAttribute("aria-hidden"));
    await host.evaluate((element) => {
      const otherNote = document.createElement("textarea");
      otherNote.id = "other-shadow-note";
      otherNote.placeholder = "Add a note";
      otherNote.value = "Unrelated note";
      element.shadowRoot!.append(otherNote);
    });
    expect(await fill(200)).toMatchObject({ success: true });
    await expect(note).toHaveValue("x".repeat(200));
    await expect(host.locator("#other-shadow-note")).toHaveValue(
      "Unrelated note",
    );
    await page.locator("body").evaluate((body) => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-label", "Add a note");
      dialog.innerHTML =
        '<textarea name="message">Another invitation</textarea>';
      body.append(dialog);
    });
    expect(await fill(200)).toMatchObject({ success: false });
    await expect(note).toHaveValue("x".repeat(200));
    await expect(page.getByText("Another invitation")).toHaveCount(1);

    await page
      .getByText("Another invitation")
      .evaluate((field) => field.closest('[role="dialog"]')?.remove());
    await note.evaluate((field) => {
      field.setAttribute("maxlength", "300");
      field.nextElementSibling!.querySelector("span")!.textContent = "200/200";
    });
    expect(await fill(250)).toMatchObject({
      success: false,
      error: expect.stringContaining("200 characters"),
    });
    await expect(note).toHaveValue("x".repeat(200));
    await note.evaluate((field) => {
      const adjacent = field.nextElementSibling!;
      const status = document.createElement("span");
      status.setAttribute("aria-live", "polite");
      status.textContent = "Saved";
      adjacent.append(status);
    });
    expect(await fill(250)).toMatchObject({ success: false });
    await note.evaluate((field) => {
      field.nextElementSibling!.lastElementChild!.textContent = "200/300";
    });
    expect(await fill(250)).toMatchObject({ success: false });
    await expect(note).toHaveValue("x".repeat(200));
    await note.evaluate((field) => {
      const status = document.createElement("span");
      status.setAttribute("aria-live", "polite");
      status.textContent = "Saved";
      field.after(status);
    });
    expect(await fill(250)).toMatchObject({ success: false });
    await expect(note).toHaveValue("x".repeat(200));
    await note.evaluate((field) => {
      field.nextElementSibling!.remove();
      field.removeAttribute("maxlength");
      const wrapper = field.nextElementSibling!;
      const counter = wrapper.querySelector("span")!;
      counter.textContent = "200/300";
      wrapper.replaceWith(counter);
    });
    expect(await fill(250)).toMatchObject({ success: true });
    await expect(note).toHaveValue("x".repeat(250));

    await host.locator("#send-invite-modal").evaluate((heading) => {
      heading.textContent = "Send invitation to Event";
    });
    expect(await fill(100)).toMatchObject({ success: false });
    await expect(note).toHaveValue("x".repeat(250));

    await host.evaluate((element) => {
      const shadow = element.shadowRoot!;
      shadow.replaceChildren();
      const hidden = document.createElement("div");
      hidden.setAttribute("aria-hidden", "true");
      hidden.append(document.createElement("slot"));
      shadow.append(hidden);
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-label", "Add a note to your invitation");
      const slottedNote = document.createElement("textarea");
      slottedNote.id = "slotted-note";
      slottedNote.name = "message";
      slottedNote.value = "Hidden note";
      dialog.append(slottedNote);
      element.append(dialog);
    });
    expect(await fill(100)).toMatchObject({ success: false });
    await expect(host.locator("#slotted-note")).toHaveValue("Hidden note");

    await page.locator("body").evaluate((body) => {
      const event = document.createElement("div");
      event.setAttribute("role", "dialog");
      event.setAttribute("aria-label", "Send invitation to Event");
      const eventNote = document.createElement("textarea");
      eventNote.id = "event-note";
      eventNote.placeholder = "Add a note";
      eventNote.value = "Event draft";
      event.append(eventNote);
      body.append(event);
    });
    expect(await fill(100)).toMatchObject({ success: false });
    await expect(page.locator("#event-note")).toHaveValue("Event draft");

    await page.locator("#event-note").evaluate((field) => {
      field.closest('[role="dialog"]')?.remove();
      field.setAttribute("id", "legacy-note");
      field.setAttribute("maxlength", "300");
      const counter = document.createElement("span");
      counter.setAttribute("aria-live", "polite");
      counter.textContent = "11/200";
      document.body.append(field, counter);
    });
    expect(await fill(250)).toMatchObject({ success: false });
    await expect(page.locator("#legacy-note")).toHaveValue("Event draft");
  });
});

test("remembers the LinkedIn note limit and sends it with and without a job description", async () => {
  const url = "https://www.linkedin.com/in/note-limit-fixture";
  const posts: Record<string, unknown>[] = [];
  await browser.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Alex Example | LinkedIn</title><main>Alex Example leads policy evaluation and data platform tooling at Example Labs.</main>",
    }),
  );
  await browser.route(
    "https://www.aletheia.live/api/extension/generate",
    async (route) => {
      const body = route.request().postDataJSON();
      posts.push(body);
      return route.fulfill({
        json: {
          success: true,
          category: "linkedin_connection",
          body: "x".repeat(body.connectionNoteLimit === 300 ? 280 : 190),
        },
      });
    },
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  await signIn(worker, "user-a");
  const profile = await browser.newPage();
  await profile.goto(url);
  const panel = await browser.newPage();
  await profile.bringToFront();
  await panel.goto(
    `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
  );
  await expect(panel.locator("#profileName")).toHaveText("Alex Example");

  const limit = panel.getByLabel("LinkedIn note limit");
  const generate = panel.locator("#generateBtn");
  const count = panel.locator("#messageCharCount");
  await expect(limit).toHaveValue("200");
  await limit.selectOption("300");
  await generate.click();
  await expect(count).toHaveText("280/300");
  expect(posts[0]).toMatchObject({ connectionNoteLimit: 300, jd: "" });

  await profile.bringToFront();
  await panel.reload();
  await expect(panel.locator("#profileName")).toHaveText("Alex Example");
  await expect(limit).toHaveValue("300");
  await panel.locator("#jdInput").fill(jd);
  await generate.click();
  await expect(generate).toBeEnabled();
  expect(posts[1]).toMatchObject({ connectionNoteLimit: 300, jd });

  await limit.selectOption("200");
  await expect(panel.locator("#output")).toBeHidden();
  await expect(panel.locator("#messageText")).toBeEmpty();
  await generate.click();
  await expect(count).toHaveText("190/200");
  expect(posts[2]).toMatchObject({ connectionNoteLimit: 200, jd });

  await panel.locator("#category").selectOption("linkedin_inmail");
  await expect(limit).toBeHidden();
});

test.describe("Store ZIP grounding status", () => {
  test.use({ storeZip: true });

  test("shows only safe grounding and clears it on older responses and errors @smoke", async () => {
    const target = "https://www.linkedin.com/in/grounding-status-fixture";
    await browser.route(target, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Alex Example | LinkedIn</title><main>Alex Example leads policy evaluation and data platform tooling at Example Labs.</main>",
      }),
    );
    const statusFixture = {
      groundingLevel: "verified_evidence",
      fallbackReason: "none",
      selectedSourceCount: 1,
      selectedEvidenceCount: 1,
      selectedSourceKinds: ["evidence"],
      injectionSafeMode: false,
      provenanceValidated: true,
    };
    const fallback = {
      ...statusFixture,
      groundingLevel: "target_only",
      fallbackReason: "candidate_context_not_used",
      selectedSourceCount: 0,
      selectedEvidenceCount: 0,
      selectedSourceKinds: [],
    };
    const canary = "PRIVATE_GROUNDING_SOURCE_EXCERPT";
    const variants = [
      statusFixture,
      undefined,
      fallback,
      {
        ...statusFixture,
        excerpt: canary,
        applicationProfileUrl: "https://example.test/unsafe",
      },
      fallback,
    ];
    let generated = 0;
    await browser.route(
      "https://www.aletheia.live/api/extension/generate",
      (route) => {
        const index = generated++;
        if (index > variants.length) {
          const { category } = route.request().postDataJSON();
          return route.fulfill({
            json: {
              success: true,
              category,
              body: JSON.stringify({
                subject_line: "Hello",
                body: "Hi Alex, open to connecting?",
              }),
              evalMetadata: { category, grounding: statusFixture },
            },
          });
        }
        if (index >= variants.length)
          return route.fulfill({
            status: 422,
            json: {
              success: false,
              code: "INSUFFICIENT_GROUNDING",
              message: "No usable facts.",
            },
          });
        return route.fulfill({
          json: {
            success: true,
            category: "linkedin_connection",
            body: `Hi Alex, open to connecting? Draft ${index + 1}.`,
            ...(variants[index]
              ? { evalMetadata: { grounding: variants[index] } }
              : {}),
          },
        });
      },
    );
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    await signIn(worker, "grounding-owner");
    const profile = await browser.newPage();
    await profile.goto(target);
    const panel = await browser.newPage();
    await profile.bringToFront();
    await panel.goto(
      `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
    );
    await expect(panel.locator("#profileName")).toHaveText("Alex Example");
    const generate = panel.locator("#generateBtn");
    const status = panel.locator("#groundingStatus");
    const link = panel.locator("#groundingProfileLink");
    const message = panel.locator("#messageText");
    const draft = async (number: number) => {
      await generate.click();
      await expect(message).toContainText(`Draft ${number}.`);
      await expect(generate).toBeEnabled();
    };

    await draft(1);
    await expect(status).toContainText("Based on reviewed evidence");
    await expect(link).toBeHidden();
    await expect(panel.locator("#output")).toHaveAttribute(
      "aria-live",
      "polite",
    );

    await draft(2);
    await expect(status).toBeHidden();

    await draft(3);
    await expect(status).toContainText("No candidate evidence used");
    await expect(link).toHaveAttribute(
      "href",
      "https://www.aletheia.live/profile/application",
    );
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(panel.locator("#output")).toBeFocused();
    await panel.keyboard.press("Tab");
    await expect(link).toBeFocused();

    await draft(4);
    await expect(status).toBeHidden();
    expect(await panel.locator("body").textContent()).not.toContain(canary);
    const storage = await worker.evaluate(async () => ({
      local: await chrome.storage.local.get(null),
      session: await chrome.storage.session.get(null),
    }));
    expect(JSON.stringify(storage)).not.toContain(canary);
    expect(JSON.stringify(storage)).not.toContain(
      "https://example.test/unsafe",
    );

    await draft(5);
    await expect(status).toBeVisible();
    await generate.click();
    await expect(panel.locator("#errorMessage")).toContainText(
      "More context or reviewed evidence needed",
    );
    await expect(status).toBeHidden();
    await expect(panel.locator("#output")).toBeHidden();
    await expect(message).toBeEmpty();

    for (const category of ["cold_email", "linkedin_inmail"]) {
      await panel.locator("#category").selectOption(category);
      await generate.click();
      await expect(message).toHaveText("Hi Alex, open to connecting?");
      await expect(status).toBeHidden();
      await expect(generate).toBeEnabled();
      const { lastGeneration } = await worker.evaluate(() =>
        chrome.storage.local.get("lastGeneration"),
      );
      expect(lastGeneration).toHaveProperty("output.evalMetadata");
      expect(lastGeneration).not.toHaveProperty(
        "output.evalMetadata.grounding",
      );
    }
  });
});

test("uses the selected endpoint, recovers from stale stories and clears before automatic generation", async () => {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  let refusal: 422 | 405 | null = null;
  let listAvailable = false;
  const refreshRequests: string[] = [];
  await browser.route(
    "https://www.aletheia.live/auth/v1/token?*",
    async (route) => {
      refreshRequests.push(route.request().method());
      await route.fulfill({ status: 401 });
    },
  );
  await browser.route(
    "https://www.aletheia.live/api/extension/**",
    async (route) => {
      const req = route.request();
      if (req.method() === "GET")
        return listAvailable
          ? route.fulfill({ json: { evidence: [first, second] } })
          : route.fulfill({ status: 404 });
      posts.push({
        path: new URL(req.url()).pathname,
        body: req.postDataJSON(),
      });
      if (refusal)
        return route.fulfill({
          status: refusal,
          json: {
            success: false,
            code: "EVIDENCE_SELECTION_UNAVAILABLE",
            message: "The story is unavailable.",
          },
        });
      return route.fulfill({
        json: { success: true, category: "yc_application", body: answer },
      });
    },
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  await signIn(worker, "user-a", 120);
  const page = await openPanel(worker);
  await page.locator("#category").selectOption("yc_application");
  await page.locator("#jdInput").fill(jd);
  await page.getByText("Story focus · Automatic", { exact: true }).click();
  await expect(page.locator("#evidenceStatus")).toContainText(
    "unavailable on this server",
  );
  listAvailable = true;
  await page.getByRole("button", { name: "Reload stories" }).click();
  await page.getByRole("checkbox", { name: /Policy prototype/ }).check();
  await page.getByRole("checkbox", { name: /Review guide/ }).check();
  await expect(page.locator("#evidenceSummary")).toHaveText(/2 selected/);
  await page.locator("#generateBtn").click();
  await expect(page.locator("#output")).toBeVisible();
  expect(posts[0]).toMatchObject({
    path: "/api/extension/evidence",
    body: { selectedEvidenceIds: [first.id, second.id] },
  });
  expect(
    await worker.evaluate(() => chrome.storage.local.get("lastGeneration")),
  ).toEqual({});

  refusal = 422;
  await page.locator("#generateBtn").click();
  await expect(page.locator("#evidenceStatus")).toContainText(
    "Change your selection",
  );
  await expect(
    page.getByRole("checkbox", { name: /Policy prototype/ }),
  ).toBeChecked();

  refusal = 405;
  await page.locator("#generateBtn").click();
  await expect(page.locator("#errorText")).toContainText(
    "cannot generate with selected stories",
  );
  expect(posts).toHaveLength(3);
  expect(posts.every(({ path }) => path === "/api/extension/evidence")).toBe(
    true,
  );

  expect(refreshRequests).toEqual([]);
  refusal = null;
  await signIn(worker, "user-a");
  await page
    .locator("#jdInput")
    .fill(jd + " The role also supports customer research.");
  await expect(
    page.getByRole("checkbox", { name: /Policy prototype/ }),
  ).not.toBeChecked();
  await page.locator("#generateBtn").click();
  await expect.poll(() => posts.length).toBe(4);
  expect(posts[3]?.path).toBe("/api/extension/generate");
  expect(posts[3]?.body).not.toHaveProperty("selectedEvidenceIds");
});

test.describe("Store ZIP account switching", () => {
  test.use({ storeZip: true });

  test("settings sign-out stays signed out until a fresh login in its tab @smoke", async () => {
    const base = "https://www.aletheia.live";
    const loginUrl = base + "/auth/login?source=extension";
    const switchUrl = loginUrl + "&switchAccount=1";
    const session = (user: string, sessionId: string) => ({
      access_token: `synthetic.${Buffer.from(
        JSON.stringify({ session_id: sessionId }),
      ).toString("base64url")}.token`,
      refresh_token: "synthetic",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      supabase_url: base,
      supabase_anon_key: "synthetic",
      user: { id: user, email: `${user}@example.test` },
    });
    const oldA = session("user-a", "a0000000-0000-4000-8000-000000000001");
    const oldB = session("user-b", "a0000000-0000-4000-8000-000000000002");
    const newB = session("user-b", "a0000000-0000-4000-8000-000000000003");
    let withholdCookie = false;
    let exchanges = 0;
    let verifiedBearers = 0;
    await browser.route(base + "/api/extension/session", (route) => {
      exchanges++;
      return withholdCookie
        ? route.fulfill({ status: 401, json: { code: "SESSION_UNAVAILABLE" } })
        : route.fulfill({ json: oldB });
    });
    await browser.route(base + "/api/auth/me", (route) => {
      verifiedBearers++;
      expect(route.request().headers().cookie).toBeUndefined();
      return route.request().headers().authorization ===
        `Bearer ${newB.access_token}`
        ? route.fulfill({ json: { authenticated: true, user: newB.user } })
        : route.fulfill({ status: 401, json: { authenticated: false } });
    });
    await browser.route(base + "/api/extension/config", (route) =>
      route.fulfill({
        json: { supabase_url: base, supabase_anon_key: "synthetic" },
      }),
    );
    await browser.route(
      (url) => url.origin === base && url.pathname === "/auth/login",
      (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<title>Synthetic sign-in</title>",
        }),
    );
    await browser.route(base + "/api/extension/generate", (route) =>
      route.fulfill({ json: { success: true } }),
    );
    const worker =
      browser.serviceWorkers()[0] ||
      (await browser.waitForEvent("serviceworker"));
    await worker.evaluate(
      (auth) =>
        chrome.storage.local.set({
          aletheia_auth: auth,
          profileExtractionConsent: true,
          accepted: [{ ownerId: "user-a", body: "Previous account draft" }],
          lastGeneration: { ownerId: "user-a", body: "Previous account draft" },
          serverQuota: { ownerId: "user-a", remaining: 12 },
        }),
      oldA,
    );
    const panel = await openPanel(worker);
    const settings = await browser.newPage();
    await settings.goto(
      `chrome-extension://${new URL(worker.url()).host}/settings/settings.html`,
    );
    await expect(settings.locator("#authStatusText")).toHaveText(
      "user-a@example.test",
    );
    settings.once("dialog", (dialog) => dialog.accept());
    const signOut = settings.getByRole("button", { name: "Sign out" });
    await signOut.focus();
    await settings.keyboard.press("Enter");
    await expect(settings.locator("#authStatusText")).toHaveText("Signed out");
    await expect(signOut).toBeHidden();
    const panelSignIn = panel.getByRole("button", {
      name: "Sign in to Aletheia",
    });
    await expect(panelSignIn).toBeVisible();
    await panel.reload();
    await expect(panelSignIn).toBeVisible();
    expect(exchanges).toBe(0);
    const cache = await worker.evaluate(() => chrome.storage.local.get(null));
    expect(cache.aletheia_auth).toMatchObject({ signInRequired: true });
    expect(cache.aletheia_auth).not.toHaveProperty("access_token");
    for (const key of ["accepted", "lastGeneration", "serverQuota"])
      expect(cache).not.toHaveProperty(key);

    const opening = browser.waitForEvent("page");
    await settings.getByRole("button", { name: "Sign in to Aletheia" }).click();
    const login = await opening;
    await expect
      .poll(() =>
        worker.evaluate(async () => {
          const result = await chrome.storage.local.get("_loginPending");
          const pending = result._loginPending as { tabId: number } | undefined;
          return pending ? (await chrome.tabs.get(pending.tabId)).url : null;
        }),
      )
      .toBe(switchUrl);
    if (login.url().startsWith("chrome-error:")) await login.goto(switchUrl);
    await login.waitForURL(switchUrl);
    expect(exchanges).toBe(0);
    await login.goto(loginUrl);
    await expect(settings.locator("#authStatusText")).toHaveText("Signed out");
    expect(exchanges).toBe(0);
    await login.goto(
      base + (await extensionLoginCompletion(newB.access_token)),
    );
    await expect.poll(() => exchanges).toBeGreaterThan(0);
    await expect(settings.locator("#authStatusText")).toHaveText("Signed out");
    expect(
      await worker.evaluate(() => chrome.storage.local.get("aletheia_auth")),
    ).toMatchObject({ aletheia_auth: { signInRequired: true } });

    withholdCookie = true;
    await browser.addCookies([
      {
        url: base,
        name: "sb-fixture-auth-token",
        value:
          "base64-" +
          Buffer.from(
            JSON.stringify({
              ...newB,
              user: { ...newB.user, user_metadata: { full_name: "Test 🧪" } },
            }),
          ).toString("base64url"),
        httpOnly: true,
      },
    ]);
    await expect(settings.locator("#authStatusText")).toHaveText(
      "user-b@example.test",
      { timeout: 15000 },
    );
    await expect(panel.locator("#userBadge")).toContainText(
      "user-b@example.test",
    );
    expect(verifiedBearers).toBeGreaterThan(0);
    const reopened = await openPanel(worker);
    await expect(reopened.locator("#output")).toBeHidden();
  });

  test("can reconnect an expired account from the panel without losing its draft @smoke", async () => {
    const base = "https://www.aletheia.live";
    await browser.route(base + "/api/extension/session", (route) =>
      route.fulfill({ status: 401, json: { code: "SESSION_UNAVAILABLE" } }),
    );
    await browser.route(base + "/auth/v1/token?*", (route) =>
      route.fulfill({ status: 401, json: {} }),
    );
    const worker =
      browser.serviceWorkers()[0] ||
      (await browser.waitForEvent("serviceworker"));
    await signIn(worker, "user-a", -60);
    const panel = await browser.newPage();
    await panel.goto(
      `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
    );
    await panel.locator("#jdInput").fill(jd);
    await panel
      .locator("#ycQuestionInput")
      .fill("Describe your policy testing work.");
    await panel.getByRole("button", { name: "Connect to Aletheia" }).click();
    await expect
      .poll(async () =>
        Boolean(
          (
            await worker.evaluate(() =>
              chrome.storage.local.get("_loginPending"),
            )
          )._loginPending,
        ),
      )
      .toBe(true);
    expect(
      await worker.evaluate(() =>
        chrome.storage.session.get("applicationAuthDraft"),
      ),
    ).toMatchObject({ applicationAuthDraft: { ownerId: "user-a" } });
  });
});

test.describe("Store ZIP application questions", () => {
  test.use({ storeZip: true });

  test("sends only the supported subset through the real worker after an explicit skip @smoke", async () => {
    const questions = [
      "Describe your policy evaluation experience.",
      "How did you measure the outcome?",
      "What tradeoff did you make?",
      "How did you run payroll for other teams?",
      "What did you learn from the project?",
    ];
    const submitted: string[][] = [];
    await browser.route(
      "https://www.aletheia.live/api/extension/generate",
      async (route) => {
        const payload = route.request().postDataJSON() as {
          questions: string[];
        };
        submitted.push(payload.questions);
        if (submitted.length === 1) {
          return route.fulfill({
            status: 422,
            json: {
              success: false,
              category: "yc_application",
              code: "GROUNDING_PROFILE_INCOMPLETE",
              applicationProfileUrl:
                "https://www.aletheia.live/dashboard#evidence",
              billing: "none",
              evidenceGap: {
                reason: "missing_reviewed_facts",
                questionNumbers: [4],
              },
            },
          });
        }
        return route.fulfill({
          json: {
            success: true,
            category: "yc_application",
            answers: payload.questions.map((question, index) => ({
              questionId: "q" + (index + 1),
              question,
              body: answer,
              word_count: 50,
              character_count: answer.length,
            })),
          },
        });
      },
    );
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    await signIn(worker, "user-a");
    const page = await openPanel(worker);
    await page.locator("#category").selectOption("yc_application");
    await page.locator("#jdInput").fill(jd);
    await page.locator("#ycQuestionInput").fill(questions.join("\n"));
    await page.locator("#generateBtn").click();
    await page.getByRole("button", { name: "Skip Question 4" }).click();
    await page.locator("#generateBtn").click();
    await expect(page.locator(".application-answer h3")).toHaveText(questions);
    await expect(page.locator(".application-answer").nth(3)).toContainText(
      "Unanswered",
    );
    expect(submitted).toEqual([
      questions,
      [questions[0], questions[1], questions[2], questions[4]],
    ]);
    const stored = await worker.evaluate(() =>
      chrome.storage.local.get("lastGeneration"),
    );
    expect(JSON.stringify(stored)).not.toContain(questions[3]);
  });

  test("carries ordered answers and question-specific recovery through the worker @smoke", async () => {
    const submitted: unknown[] = [];
    const unsupported =
      "Which spectrometer resolved molecular absorption lines?";
    const bodies = Array.from({ length: 5 }, (_, index) =>
      answer.replace("word0", `project${index + 1}`),
    );
    await browser.route(
      "https://www.aletheia.live/api/extension/generate",
      async (route) => {
        const payload = route.request().postDataJSON() as {
          questions: string[];
        };
        submitted.push(payload);
        if (payload.questions[3] === unsupported) {
          return route.fulfill({
            status: 422,
            json: {
              success: false,
              code: "GROUNDING_PROFILE_INCOMPLETE",
              missingFields: ["confirmed_evidence"],
              applicationProfileUrl:
                "https://www.aletheia.live/dashboard#evidence",
              evidenceGap: {
                reason: "missing_reviewed_facts",
                questionNumbers: [4],
              },
            },
          });
        }
        return route.fulfill({
          json: {
            success: true,
            category: "yc_application",
            answers: payload.questions
              .map((question, index) => ({
                questionId: `q${index + 1}`,
                question,
                body: bodies[index],
                word_count: 50,
                character_count: bodies[index]!.length,
              }))
              .reverse(),
          },
        });
      },
    );
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    await signIn(worker, "user-a");
    const page = await openPanel(worker);
    await page.locator("#category").selectOption("yc_application");
    await page.locator("#jdInput").fill(jd);
    const questions = [
      "Describe your policy evaluation experience.",
      "How did you measure the outcome?",
      "What tradeoff did you make?",
      "How did you decide when to deploy?",
      "What did you learn from the project?",
    ];
    for (const count of [1, 5]) {
      const batch = questions.slice(0, count);
      await page.locator("#ycQuestionInput").fill(batch.join("\n"));
      await page.locator("#generateBtn").click();
      await expect(page.locator(".application-answer h3")).toHaveText(batch);
      await expect(page.locator(".application-answer p")).toHaveText(
        bodies.slice(0, count),
      );
      await expect(page.locator("#fillBtn")).toBeHidden();
    }
    const batchWithGap = [...questions];
    batchWithGap[3] = unsupported;
    await page.locator("#ycQuestionInput").fill(batchWithGap.join("\n"));
    await page.locator("#generateBtn").click();
    const warning = page.locator("#ycQuestionGroup #errorMessage");
    await expect(
      warning.getByText("More reviewed evidence needed"),
    ).toBeVisible();
    await expect(warning).toContainText(
      "Question 4 needs a matching reviewed fact",
    );
    await expect(warning).not.toContainText("confirmed_evidence");
    await expect(warning.getByRole("link")).toHaveAttribute(
      "href",
      "https://www.aletheia.live/dashboard#evidence",
    );
    await expect(page.locator("#ycQuestionInput")).toHaveValue(
      batchWithGap.join("\n"),
    );
    await expect(page.locator(".application-answer h3")).toHaveText(questions);
    expect(submitted).toEqual(
      [questions.slice(0, 1), questions, batchWithGap].map((batch) => ({
        category: "yc_application",
        jd,
        questions: batch,
      })),
    );
  });

  for (const keepPanelOpen of [false, true]) {
    test(
      "keeps the skipped draft through sign-in (panel stays open: " +
        keepPanelOpen +
        ") @smoke",
      async () => {
        const questions = [
          "Describe the prototype you tested.",
          "How did you run payroll for other teams?",
        ];
        const requests: Record<string, unknown>[] = [];
        let signedIn = false;
        await browser.route("https://www.aletheia.live/auth/login?*", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: "<title>Test sign-in</title>",
          }),
        );
        await browser.route(
          "https://www.aletheia.live/api/extension/session",
          (route) =>
            signedIn
              ? route.fulfill({
                  json: {
                    access_token: "reconnected-user-a",
                    refresh_token: "synthetic",
                    expires_at: Math.floor(Date.now() / 1000) + 3600,
                    supabase_url: "https://www.aletheia.live",
                    supabase_anon_key: "synthetic",
                    user: { id: "user-a", email: "user-a@example.test" },
                  },
                })
              : route.fulfill({
                  status: 401,
                  json: { code: "SESSION_UNAVAILABLE" },
                }),
        );
        await browser.route(
          "https://www.aletheia.live/api/extension/generate",
          (route) => {
            requests.push(route.request().postDataJSON());
            return requests.length === 1
              ? route.fulfill({
                  status: 422,
                  json: {
                    code: "GROUNDING_PROFILE_INCOMPLETE",
                    billing: "none",
                    evidenceGap: {
                      reason: "missing_reviewed_facts",
                      questionNumbers: [2],
                    },
                  },
                })
              : route.fulfill({
                  status: 401,
                  json: { code: "SESSION_UNAVAILABLE" },
                });
          },
        );
        const worker =
          browser.serviceWorkers()[0] ??
          (await browser.waitForEvent("serviceworker"));
        await signIn(worker, "user-a");
        const page = await openPanel(worker);
        await page.locator("#category").selectOption("yc_application");
        await page.locator("#jdInput").fill(jd);
        await page.locator("#ycQuestionInput").fill(questions.join("\n"));
        await page.locator("#generateBtn").click();
        await page.getByRole("button", { name: "Skip Question 2" }).click();
        await page.locator("#generateBtn").click();
        await expect
          .poll(
            () =>
              worker.evaluate(() =>
                chrome.storage.session.get("applicationAuthDraft"),
              ),
            {
              timeout: 12_000,
            },
          )
          .toMatchObject({
            applicationAuthDraft: {
              ownerId: "user-a",
              questions: questions.join("\n"),
              skippedQuestions: [2],
            },
          });
        expect(
          requests.every(
            ({ applicationAuthContext }) => !applicationAuthContext,
          ),
        ).toBe(true);
        expect(
          requests
            .slice(1)
            .every(
              (payload) =>
                JSON.stringify(payload.questions) ===
                JSON.stringify(questions.slice(0, 1)),
            ),
        ).toBe(true);
        if (!keepPanelOpen) await page.close();
        signedIn = true;
        await expect
          .poll(
            () =>
              worker.evaluate(() => chrome.storage.local.get("aletheia_auth")),
            { timeout: 18_000 },
          )
          .toMatchObject({
            aletheia_auth: { access_token: "reconnected-user-a" },
          });
        const reopened = keepPanelOpen ? page : await openPanel(worker);
        await expect(reopened.locator("#ycQuestionInput")).toHaveValue(
          questions.join("\n"),
        );
        await expect(reopened.locator("#jdInput")).toHaveValue(jd);
        await expect(
          reopened.getByRole("button", { name: "Undo skip for Question 2" }),
        ).toBeVisible();
        await expect(reopened.locator("#generateBtn")).toHaveText(
          "Generate 1 supported answer · 4 credits",
        );
        await expect
          .poll(() =>
            worker.evaluate(() =>
              chrome.storage.session.get("applicationAuthDraft"),
            ),
          )
          .toEqual({});
      },
    );
  }
});

test("uses the near-expiry bearer without changing auth and discards a delayed response after an account switch", async () => {
  let delayed: Route | undefined;
  const refreshRequests: string[] = [];
  await browser.route(
    "https://www.aletheia.live/auth/v1/token?*",
    async (route) => {
      refreshRequests.push(route.request().method());
      await route.fulfill({ status: 401 });
    },
  );
  await browser.route(
    "https://www.aletheia.live/api/extension/evidence",
    async (route) => {
      if (route.request().headers().authorization === "Bearer token-user-a") {
        delayed = route;
        return;
      }
      await route.fulfill({ json: { evidence: [second] } });
    },
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  await signIn(worker, "user-a", 120);
  const page = await openPanel(worker);
  await page.getByText("Story focus · Automatic", { exact: true }).click();
  await expect
    .poll(() => (delayed ? "list" : (refreshRequests[0] ?? "waiting")))
    .toBe("list");
  await expect(page.locator("#evidenceStatus")).toContainText(
    "Loading confirmed stories",
  );
  await signIn(worker, "user-b");
  await expect(page.locator("#userBadge")).toContainText("user-b@example.test");
  await delayed?.fulfill({ json: { evidence: [first] } });
  await page.getByText("Story focus · Automatic", { exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: /Review guide/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /Policy prototype/ }),
  ).toHaveCount(0);
  expect(refreshRequests).toEqual([]);
});

test("an expired startup session cannot restore the previous account", async () => {
  let pending: Route | undefined;
  await browser.route(
    "https://www.aletheia.live/api/extension/session",
    (route) => {
      pending = route;
    },
  );
  await browser.route("https://www.aletheia.live/auth/v1/token?*", (route) => {
    pending = route;
  });
  await browser.route(
    "https://www.aletheia.live/api/extension/evidence",
    (route) =>
      route.fulfill({
        json: {
          evidence:
            route.request().headers().authorization === "Bearer token-user-b"
              ? [second]
              : [first],
        },
      }),
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  await signIn(worker, "user-a", -60);
  const page = await browser.newPage();
  await page.goto(
    `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
  );
  await expect.poll(() => pending?.request().method()).toMatch(/^(GET|POST)$/u);
  await signIn(worker, "user-b");
  await pending?.fulfill({
    json: {
      access_token: "token-user-a",
      refresh_token: "unused",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      supabase_url: "https://www.aletheia.live",
      supabase_anon_key: "synthetic-key",
      user: { id: "user-a", email: "user-a@example.test" },
    },
  });
  await expect
    .poll(() =>
      worker.evaluate(async () => {
        const key = "aletheia_diagnostic_events_v1";
        const stored = await chrome.storage.session.get(key);
        const events = stored[key] as Array<{ event: string }> | undefined;
        return events?.some(
          ({ event }) => event === "auth.silent_check.complete",
        );
      }),
    )
    .toBe(true);
  expect(
    await worker.evaluate(() => chrome.storage.local.get("aletheia_auth")),
  ).toMatchObject({ aletheia_auth: { user: { id: "user-b" } } });
  await expect(page.locator("#userBadge")).toContainText("user-b@example.test");
  await page.getByText("Story focus · Automatic", { exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: /Review guide/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /Policy prototype/ }),
  ).toHaveCount(0);
});

test("renews the connected account before checking the web session", async () => {
  let webSessionRequests = 0;
  await browser.route(
    "https://www.aletheia.live/api/extension/session",
    (route) => {
      webSessionRequests++;
      return route.fulfill({ status: 401, json: {} });
    },
  );
  await browser.route("https://www.aletheia.live/auth/v1/token?*", (route) =>
    route.fulfill({
      json: {
        access_token: "renewed-user-a",
        refresh_token: "rotated-user-a",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "user-a", email: "user-a@example.test" },
      },
    }),
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  await signIn(worker, "user-a", -60);
  const page = await openPanel(worker);
  await expect(page.locator("#userBadge")).toContainText("user-a@example.test");
  expect(
    await worker.evaluate(() => chrome.storage.local.get("aletheia_auth")),
  ).toMatchObject({
    aletheia_auth: { user: { id: "user-a" }, access_token: "renewed-user-a" },
  });
  expect(webSessionRequests).toBe(0);
});

test("a delayed automatic generation 401 leaves the newly connected account intact", async () => {
  let pending: Route | undefined;
  let webSessionRequests = 0;
  await browser.route(
    "https://www.aletheia.live/api/extension/generate",
    async (route) => {
      if (route.request().method() === "POST") {
        pending = route;
        return;
      }
      await route.fulfill({ json: {} });
    },
  );
  await browser.route(
    "https://www.aletheia.live/api/extension/session",
    (route) => {
      webSessionRequests++;
      return route.fulfill({ status: 401, json: {} });
    },
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  await signIn(worker, "user-a");
  const page = await openPanel(worker);
  await page.locator("#category").selectOption("yc_application");
  await page.locator("#jdInput").fill(jd);
  await page.locator("#generateBtn").click();
  await expect.poll(() => Boolean(pending)).toBe(true);

  await signIn(worker, "user-b");
  await pending?.fulfill({
    status: 401,
    json: { code: "SESSION_UNAVAILABLE" },
  });
  await expect
    .poll(() =>
      worker.evaluate(async () => {
        const key = "aletheia_diagnostic_events_v1";
        const stored = await chrome.storage.session.get(key);
        const events = stored[key] as
          Array<{ stage?: string; errorCode?: string }> | undefined;
        return events?.some(
          (entry) =>
            entry.stage === "generation.workflow" &&
            entry.errorCode === "AUTH_ACCOUNT_CHANGED",
        );
      }),
    )
    .toBe(true);
  await expect(page.locator("#userBadge")).toContainText("user-b@example.test");
  expect(webSessionRequests).toBe(0);
  expect(
    await worker.evaluate(() => chrome.storage.local.get("aletheia_auth")),
  ).toMatchObject({ aletheia_auth: { user: { id: "user-b" } } });
});

test("adopts a different web account only after the user explicitly connects", async () => {
  await browser.route("https://www.aletheia.live/auth/v1/token?*", (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await browser.route(
    "https://www.aletheia.live/api/extension/session",
    (route) =>
      route.fulfill({
        json: {
          access_token: "token-user-b",
          refresh_token: "new-refresh",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          supabase_url: "https://www.aletheia.live",
          supabase_anon_key: "synthetic-key",
          user: { id: "user-b", email: "user-b@example.test" },
        },
      }),
  );
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker"));
  await signIn(worker, "user-a", -60);
  const page = await browser.newPage();
  await page.goto(
    `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
  );
  const connect = page.getByRole("button", { name: "Connect to Aletheia" });
  await expect(connect).toBeVisible();
  expect(
    await worker.evaluate(() => chrome.storage.local.get("aletheia_auth")),
  ).toMatchObject({ aletheia_auth: { user: { id: "user-a" } } });
  await connect.click();
  await expect(page.locator("#userBadge")).toContainText("user-b@example.test");
});

test.describe("delayed profile read", () => {
  test.use({ slowReader: true });

  test("ignores the previous profile and clears the old account's visible stories during startup", async () => {
    await browser.route("https://www.linkedin.com/in/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<title>${route.request().url().endsWith("alice") ? "Alice" : "Bob"}</title>`,
      }),
    );
    await browser.route(
      "https://www.aletheia.live/api/extension/evidence",
      (route) =>
        route.fulfill({
          json: {
            evidence:
              route.request().headers().authorization === "Bearer token-user-a"
                ? [first]
                : [second],
          },
        }),
    );
    const worker =
      browser.serviceWorkers()[0] ??
      (await browser.waitForEvent("serviceworker"));
    await signIn(worker, "user-a");
    const alice = await browser.newPage();
    await alice.goto("https://www.linkedin.com/in/alice");
    const bob = await browser.newPage();
    await bob.goto("https://www.linkedin.com/in/bob");
    const page = await browser.newPage();
    await alice.bringToFront();
    await page.goto(
      `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
    );
    await expect(alice.locator("html")).toHaveAttribute(
      "data-reader-pending",
      "true",
    );
    await page.getByText("Story focus · Automatic", { exact: true }).click();
    await expect(
      page.getByRole("checkbox", { name: /Policy prototype/ }),
    ).toBeVisible();

    // Both events happen before the old profile read resolves.
    await bob.bringToFront();
    await expect(page.locator("#profileName")).toHaveText("Bob");
    await page.getByRole("checkbox", { name: /Policy prototype/ }).check();
    await signIn(worker, "user-b");
    await expect(page.locator("#userBadge")).toContainText(
      "user-b@example.test",
    );
    await expect(page.locator("#profileName")).toHaveText("Bob");
    await alice
      .locator("html")
      .evaluate((element) =>
        element.setAttribute("data-release-reader", "yes"),
      );
    await page.getByText("Story focus · Automatic", { exact: true }).click();
    await expect(
      page.getByRole("checkbox", { name: /Review guide/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: /Policy prototype/ }),
    ).toHaveCount(0);
    await expect(page.locator("#profileName")).toHaveText("Bob");
  });
});

test.describe("ALE-30 Store ZIP feedback", () => {
  test.use({ storeZip: true });
  for (const status of [200, 400]) {
    test(`submits a keyboard-selected evidence reason and preserves the draft on feedback ${status} @smoke`, async () => {
      const target = "https://www.linkedin.com/in/ale30-synthetic";
      const feedback: Record<string, unknown>[] = [];
      let generations = 0;
      await browser.route("https://**/*", (route) => route.abort());
      await browser.route(target, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<title>Alex Example | LinkedIn</title><main>Alex Example leads policy evaluation and data platform tooling at Example Labs.</main>",
        }),
      );
      await browser.route("https://www.aletheia.live/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/api/extension/feedback") {
          feedback.push(route.request().postDataJSON());
          return route.fulfill({
            status,
            json:
              status === 200 ? { success: true } : { error: "Invalid request" },
          });
        }
        if (path === "/api/extension/generate") {
          generations++;
          return route.fulfill({
            json: {
              success: true,
              category: "cold_email",
              body: "Hi Alex, I built policy evaluation tools. Open to a brief chat?",
              evalMetadata: {
                generationId: "33333333-3333-4333-8333-333333333333",
                promptVersion: "6.0.0",
                model: "claude-sonnet-4-6",
                category: "cold_email",
                emailMode: "follow_up",
                temperature: 0.8,
                intent: "networking",
                generationTimeMs: 10,
                inputTokens: 10,
                outputTokens: 10,
              },
            },
          });
        }
        if (path === "/api/extension/evidence")
          return route.fulfill({ json: { success: true, evidence: [first] } });
        return route.fulfill({ json: {} });
      });
      const worker =
        browser.serviceWorkers()[0] ??
        (await browser.waitForEvent("serviceworker"));
      await signIn(worker, "user-a");
      const profile = await browser.newPage();
      await profile.goto(target);
      const panel = await browser.newPage();
      await profile.bringToFront();
      await panel.goto(
        `chrome-extension://${new URL(worker.url()).host}/popup/popup.html`,
      );
      await expect(panel.locator("#profileName")).toHaveText("Alex Example");
      await panel.locator("#category").selectOption("cold_email");
      await panel.locator("#emailMode").selectOption("follow_up");
      await panel.locator("#generateBtn").click();
      await expect(panel.locator("#messageText")).toContainText(
        "I built policy evaluation tools.",
      );
      await panel.locator("#rejectBtn").click();
      const reason = panel.getByRole("button", {
        name: "Wrong evidence selected",
        exact: true,
      });
      await expect(reason).toBeVisible();
      await reason.focus();
      await reason.press("Enter");
      await expect.poll(() => feedback.length).toBe(1);
      expect(feedback[0]).toMatchObject({
        approved: false,
        category: "cold_email",
        rejectionReason: "weak_evidence",
        evalMetadata: { emailMode: "follow_up" },
      });
      if (status === 400) {
        await expect(panel.locator("#errorMessage")).toContainText(
          "Feedback could not be saved",
        );
        await expect(panel.locator("#messageText")).toContainText(
          "I built policy evaluation tools.",
        );
        await expect(reason).toBeEnabled();
        expect(generations).toBe(1);
      }
    });
  }
});
