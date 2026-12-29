import { PROGRESS_ACCEPT } from "../lib/generation-stream.js";
import { sanitizeOutreachGrounding } from "../lib/outreach-grounding.js";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  filterOwnedAccepted,
  getOwnedUsage,
  isMatchingAccountToken,
  isOwnedRecord,
} from "../lib/account-owned-cache.js";
import {
  buildGenerationRequestData,
  EVIDENCE_ENDPOINT,
  generationEndpoint,
  safeRootCause,
} from "../background/generation-core.js";

const popupSource = readFileSync(
  new URL("../popup/popup.js", import.meta.url),
  "utf8",
);
const workerSource = readFileSync(
  new URL("../background/service-worker.js", import.meta.url),
  "utf8",
);
function section(source: string, start: string, end: string) {
  const startIndex = source.indexOf(start);
  return source.slice(
    startIndex,
    source.indexOf(end, startIndex + start.length),
  );
}

function logoutInSandbox(sandbox: object) {
  const logout = section(
    workerSource,
    "async function handleLogout(",
    "\nfunction queueApplicationDraft(",
  );
  return runInNewContext(
    `(async () => { let accountDataCleanup; ${logout}; return handleLogout("user-a", "op"); })()`,
    sandbox,
  );
}

describe("extension account isolation", () => {
  it("does not restore signed-out usage or overwrite the next account's usage", async () => {
    const usageSource = section(
      workerSource,
      "async function logUsage(category, ownerId",
      "\n// Error handling for unhandled promise rejections",
    );
    let logoutEpoch = 0;
    let usageMutation = Promise.resolve();
    const values: Record<string, unknown> = {
      aletheia_auth: { user: { id: "user-a" } },
    };
    const sandbox = {
      chrome: {
        storage: {
          local: {
            get: async () => ({ ...values }),
            set: async (next: Record<string, unknown>) => {
              Object.assign(values, next);
            },
          },
        },
      },
      getOwnedUsage,
      log: { warn: vi.fn() },
      getSafeErrorCode: () => "USAGE_RECORD_FAILED",
      Date,
      get usageEpoch() {
        return logoutEpoch;
      },
      get usageMutation() {
        return usageMutation;
      },
      set usageMutation(next: Promise<void>) {
        usageMutation = next;
      },
    };
    logoutEpoch++;
    values.aletheia_auth = null;
    await runInNewContext(
      `(${usageSource})("cold_email", "user-a", 0)`,
      sandbox,
    );
    expect(values.dailyUsage).toBeUndefined();

    values.aletheia_auth = { user: { id: "user-b" } };
    await runInNewContext(
      `(${usageSource})("cold_email", "user-b", 1)`,
      sandbox,
    );
    await runInNewContext(
      `(${usageSource})("cold_email", "user-a", 0)`,
      sandbox,
    );
    expect(values.usageOwnerId).toBe("user-b");
    expect(Object.values(values.dailyUsage as Record<string, number>)).toEqual([
      1,
    ]);
  });

  it("waits for a pending usage write before deleting usage on logout", async () => {
    const usageSource = section(
      workerSource,
      "async function logUsage(category, ownerId",
      "\n// Error handling for unhandled promise rejections",
    );
    let releaseWrite: (() => void) | undefined;
    let writeStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      writeStarted = resolve;
    });
    const pendingWrite = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const values: Record<string, unknown> = {
      aletheia_auth: { user: { id: "user-a" } },
    };
    const sandbox = {
      usageEpoch: 0,
      usageMutation: Promise.resolve(),
      personalStorageMutation: Promise.resolve(),
      logoutInProgress: false,
      getOwnedUsage,
      log: { warn: vi.fn() },
      getSafeErrorCode: () => "USAGE_RECORD_FAILED",
      Date,
      startExtensionTimedStage: () => vi.fn(),
      signOutExtension: async () => {
        values.aletheia_auth = null;
      },
      chrome: {
        storage: {
          local: {
            get: async () => ({ ...values }),
            set: async (next: Record<string, unknown>) => {
              writeStarted?.();
              await pendingWrite;
              Object.assign(values, next);
            },
            remove: async (keys: string[]) => {
              for (const key of keys) delete values[key];
            },
          },
          session: { remove: vi.fn() },
        },
        alarms: { clear: vi.fn() },
      },
    };
    const generation = runInNewContext(
      `(${usageSource})("cold_email", "user-a", 0, { remaining: 12 })`,
      sandbox,
    );
    await started;
    const logout = logoutInSandbox(sandbox);
    releaseWrite?.();
    await Promise.all([generation, logout]);
    expect(values.dailyUsage).toBeUndefined();
    expect(values.serverQuota).toBeUndefined();
    expect(values.usageOwnerId).toBeUndefined();
  });

  it("drains an approved draft write before logout and rejects late saves", async () => {
    const save = section(
      workerSource,
      "async function saveAccountRecord(kind, requesterId, record)",
      "\nasync function handleFeedbackRequest(",
    );
    let releaseWrite: (() => void) | undefined;
    let signalWrite: (() => void) | undefined;
    const writeStarted = new Promise<void>((resolve) => {
      signalWrite = resolve;
    });
    const waitForWrite = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const values: Record<string, unknown> = {
      aletheia_auth: { user: { id: "user-a" } },
      accepted: [],
    };
    const record = { ownerId: "user-a", body: "private accepted draft" };
    const sandbox = {
      record,
      usageEpoch: 0,
      usageMutation: Promise.resolve(),
      personalStorageMutation: Promise.resolve(),
      logoutInProgress: false,
      isOwnedRecord,
      startExtensionTimedStage: () => vi.fn(),
      log: {},
      getSafeErrorCode: () => "LOGOUT_FAILED",
      signOutExtension: async () => {
        values.aletheia_auth = null;
      },
      chrome: {
        storage: {
          local: {
            get: async () => ({ ...values }),
            set: async (next: Record<string, unknown>) => {
              signalWrite?.();
              await waitForWrite;
              Object.assign(values, next);
            },
            remove: async (keys: string[]) => {
              for (const key of keys) delete values[key];
            },
          },
          session: { remove: vi.fn() },
        },
        alarms: { clear: vi.fn() },
      },
    };
    const pendingSave = runInNewContext(
      `(${save})("accepted", "user-a", record)`,
      sandbox,
    );
    await writeStarted;
    const pendingLogout = logoutInSandbox(sandbox);
    releaseWrite?.();
    await Promise.all([pendingSave, pendingLogout]);
    expect(values.accepted).toBeUndefined();
    await expect(
      runInNewContext(`(${save})("accepted", "user-a", record)`, {
        ...sandbox,
        record,
        logoutInProgress: true,
      }),
    ).rejects.toThrow(/account changed/);
  });
  it("stores accepted outreach messages only for the signed-in account", async () => {
    const sendBackgroundMessage = vi.fn().mockResolvedValue({ success: true });
    const save = section(
      popupSource,
      "async function saveAcceptedMessage(",
      "\nfunction updateUIForCategory()",
    );
    await runInNewContext(`(${save})({ name: "Contact" }, "networking")`, {
      currentUserId: "user-b",
      currentOutput: { category: "cold_email", body: "account B draft" },
      currentProfile: { name: "Contact" },
      YC_APPLICATION_CATEGORY: "yc_application",
      isOwnedRecord,
      sendBackgroundMessage,
      document: { getElementById: () => ({ value: "networking" }) },
      Date,
      chrome: {
        storage: {
          local: {
            get: async () => ({
              accepted: [
                { category: "cold_email", body: "legacy" },
                {
                  ownerId: "user-a",
                  category: "cold_email",
                  body: "account A draft",
                },
              ],
            }),
          },
        },
      },
    });
    expect(sendBackgroundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "saveAccountRecord",
        kind: "accepted",
        requesterId: "user-b",
        record: expect.objectContaining({
          ownerId: "user-b",
          body: "account B draft",
        }),
      }),
    );
  });

  it("stores outreach drafts with an owner and rejects an old account's last draft", async () => {
    const sendBackgroundMessage = vi.fn().mockResolvedValue({ success: true });
    const remove = vi.fn();
    const store = section(
      popupSource,
      "async function storeGeneration(output)",
      "\nasync function restoreLastGeneration()",
    );
    const restore = section(
      popupSource,
      "async function restoreLastGeneration()",
      "\nfunction ",
    );
    const sandbox = {
      currentUserId: "user-b",
      currentProfile: { name: "private profile" },
      document: {
        getElementById: (id: string) => ({
          value: id === "category" ? "cold_email" : "private context",
        }),
      },
      chrome: {
        storage: {
          local: {
            remove,
            get: vi.fn().mockResolvedValue({
              lastGeneration: {
                ownerId: "user-a",
                timestamp: Date.now(),
                output: { category: "cold_email", body: "private draft" },
                inputs: { category: "cold_email" },
              },
            }),
          },
        },
      },
      YC_APPLICATION_CATEGORY: "yc_application",
      isOwnedRecord,
      sendBackgroundMessage,
      Date,
      console: { error: vi.fn() },
    };
    await runInNewContext(
      `(${store})({ category: "cold_email", body: "new draft" })`,
      sandbox,
    );
    expect(sendBackgroundMessage.mock.calls[0][0].record.ownerId).toBe(
      "user-b",
    );
    await runInNewContext(`(${restore})()`, sandbox);
    expect(remove).toHaveBeenCalledWith("lastGeneration");
  });

  it("sends only the active account's accepted examples from the worker", async () => {
    const makeAPIRequest = vi.fn().mockResolvedValue({ success: true });
    const generate = section(
      workerSource,
      "async function handleGenerateRequest(",
      "\nasync function makeAPIRequest(",
    );
    const sandbox = {
      usageEpoch: 0,
      logoutInProgress: false,
      startExtensionTimedStage: () => vi.fn(),
      log: {},
      getEffectiveApiUrl: async () => "https://example.test",
      chrome: {
        storage: {
          local: {
            get: vi.fn(async () => ({
              aletheia_auth: {
                access_token: "token-b",
                user: { id: "user-b" },
              },
              accepted: [
                { category: "cold_email", body: "legacy" },
                {
                  ownerId: "user-a",
                  category: "cold_email",
                  body: "account A",
                },
                {
                  ownerId: "user-b",
                  category: "cold_email",
                  body: "account B",
                },
              ],
            })),
          },
        },
      },
      generateWithAuthRecovery: async ({
        generate,
      }: {
        generate: (token: string) => Promise<unknown>;
      }) => generate("token-b"),
      getAuthSnapshot: async () => ({ auth: { user: { id: "user-b" } } }),
      authAccountChanged: () => new Error("The connected account changed."),
      getValidAccessToken: async () => "token-b",
      recoverGenerationSession: vi.fn(),
      clearAuth: vi.fn(),
      handleAuthenticate: vi.fn(),
      filterOwnedAccepted,
      isMatchingAccountToken,
      buildGenerationRequestData,
      EVIDENCE_ENDPOINT,
      generationEndpoint,
      PROGRESS_ACCEPT,
      safeRootCause,
      sanitizeOutreachGrounding,
      makeAPIRequest,
      logUsage: vi.fn(),
      getSafeErrorCode: () => "AUTH_ACCOUNT_CHANGED",
    };
    await runInNewContext(
      `(${generate})({ category: "cold_email" }, "op", "user-b")`,
      sandbox,
    );
    expect(
      JSON.parse(makeAPIRequest.mock.calls[0][1].body).acceptedExamples,
    ).toEqual(["account B"]);
    makeAPIRequest.mockClear();
    await expect(
      runInNewContext(
        `(${generate})({ category: "cold_email" }, "op", "user-a")`,
        sandbox,
      ),
    ).rejects.toThrow(/account changed/);
    expect(makeAPIRequest).not.toHaveBeenCalled();
  });

  it.each(["recipient", "account"] as const)(
    "blocks a focused POST when the %s changes during preflight",
    async (change) => {
      const generate = section(
        workerSource,
        "async function handleGenerateRequest(",
        "\nasync function makeAPIRequest(",
      );
      const auth = { access_token: "token-b", user: { id: "user-b" } };
      const target = { id: 1, url: "https://www.linkedin.com/in/original" };
      let tabUrl = target.url;
      let preflight = false;
      let focusAccountRevision = 0;
      const readAccount = async () => {
        if (preflight && change === "recipient")
          tabUrl = "https://www.linkedin.com/in/next";
        return auth;
      };
      const post = vi.fn();
      await expect(
        runInNewContext(
          `(${generate})({ category: "cold_email", messageFocus: "Evaluation" }, "op", "user-b", target)`,
          {
            URL,
            target,
            usageEpoch: 0,
            logoutInProgress: false,
            get focusAccountRevision() {
              return focusAccountRevision;
            },
            authAccountChanged: () =>
              Object.assign(new Error("Account changed"), {
                code: "AUTH_ACCOUNT_CHANGED",
              }),
            startExtensionTimedStage: () => vi.fn(),
            log: {},
            getEffectiveApiUrl: async () => "https://example.test",
            chrome: {
              tabs: {
                get: async () => {
                  if (preflight && change === "account") focusAccountRevision++;
                  return { active: true, url: tabUrl };
                },
              },
              storage: {
                local: {
                  get: async () => ({ aletheia_auth: await readAccount() }),
                },
              },
            },
            readStoryAccessToken: async () => auth.access_token,
            readStoryAccount: readAccount,
            filterOwnedAccepted,
            isMatchingAccountToken,
            buildGenerationRequestData,
            generationEndpoint,
            PROGRESS_ACCEPT,
            safeRootCause,
            EVIDENCE_ENDPOINT,
            makeAPIRequest: async (
              _endpoint: string,
              _options: unknown,
              _url: string,
              _operation: string,
              policy: { assertBeforeAttempt: () => Promise<void> },
            ) => {
              preflight = true;
              await policy.assertBeforeAttempt();
              post();
              return { success: true, selectionStatus: "matched" };
            },
            getSafeErrorCode: () => "MESSAGE_FOCUS_CONTEXT_CHANGED",
          },
        ),
      ).rejects.toMatchObject({
        code:
          change === "recipient"
            ? "MESSAGE_FOCUS_CONTEXT_CHANGED"
            : "AUTH_ACCOUNT_CHANGED",
      });
      expect(post).not.toHaveBeenCalled();
    },
  );

  it("removes personal caches on explicit logout", async () => {
    const remove = vi.fn();
    await logoutInSandbox({
      usageEpoch: 0,
      usageMutation: Promise.resolve(),
      personalStorageMutation: Promise.resolve(),
      logoutInProgress: false,
      startExtensionTimedStage: () => vi.fn(),
      log: {},
      signOutExtension: vi.fn(),
      chrome: {
        storage: {
          local: { remove },
          session: { remove: vi.fn() },
        },
        alarms: { clear: vi.fn() },
      },
    });
    expect(remove).toHaveBeenCalledWith([
      "accepted",
      "lastGeneration",
      "dailyUsage",
      "categoryUsage",
      "usageOwnerId",
      "serverQuota",
    ]);
  });

  it("rejects feedback after account A changes to account B", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const feedback = section(
      workerSource,
      "async function handleFeedbackRequest(payload, requesterId, operationId)",
      "\nfunction isStoryPickerSender(",
    );
    const sandbox = {
      getEffectiveApiUrl: async () => "https://example.test",
      getValidAccessToken: async () => "token-b",
      chrome: {
        storage: {
          local: {
            get: async () => ({
              aletheia_auth: {
                access_token: "token-b",
                user: { id: "user-b" },
              },
            }),
          },
        },
      },
      isMatchingAccountToken,
      fetch,
      getAletheiaRequestHeaders: (headers: unknown) => headers,
      AbortSignal,
      JSON,
    };
    await expect(
      runInNewContext(
        `(${feedback})({ message: "A private draft" }, "user-a", "op")`,
        sandbox,
      ),
    ).rejects.toThrow(/account changed/);
    expect(fetch).not.toHaveBeenCalled();
    await runInNewContext(
      `(${feedback})({ message: "B draft" }, "user-b", "op")`,
      sandbox,
    );
    expect(fetch).toHaveBeenCalledTimes(1);

    fetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ code: "FEEDBACK_ALREADY_RECORDED" }),
    });
    await expect(
      runInNewContext(
        `(${feedback})({ message: "B draft" }, "user-b", "op")`,
        sandbox,
      ),
    ).rejects.toMatchObject({ code: "FEEDBACK_ALREADY_RECORDED" });
  });

  it("keeps an in-flight draft through transient token refresh but reloads on account switch", async () => {
    const start = popupSource.indexOf(
      "async (changes, area) => {",
      popupSource.indexOf("chrome.storage.onChanged.addListener"),
    );
    const end = popupSource.indexOf("\n  });", start);
    const callback = `${popupSource.slice(start, end)}\n}`;
    const reload = vi.fn();
    const hide = vi.fn();
    const show = vi.fn();
    let storedAuth: { user: { id: string } } | null = null;
    const sandbox = {
      PROFILE_EXTRACTION_CONSENT_KEY: "profileExtractionConsent",
      storyPicker: { resetAccount: vi.fn() },
      invalidateProfile: vi.fn(),
      resetMessageFocus: vi.fn(),
      clearGenerationTrace: vi.fn(),
      updateMessageFocus: vi.fn(),
      resetApplicationQuestions: vi.fn(),
      renderApplicationQuestionSelection: vi.fn(),
      updateGenerateAvailability: vi.fn(),
      dismissApplicationEvidenceGuidance: vi.fn(),
      YC_APPLICATION_CATEGORY: "yc_application",
      generationInFlight: true,
      generationRequesterId: "user-a",
      currentUserId: "user-a",
      currentOutput: { body: "private draft" },
      feedbackOutput: null,
      currentProfile: { name: "Person" },
      popupAuthenticated: true,
      document: {
        getElementById: () => ({ classList: { add: hide, remove: show } }),
      },
      window: { location: { reload } },
      chrome: {
        storage: {
          local: { get: async () => ({ aletheia_auth: storedAuth }) },
        },
      },
    };
    await runInNewContext(
      `(${callback})({ aletheia_auth: { oldValue: { user: { id: "user-a" } }, newValue: null } }, "local")`,
      sandbox,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(sandbox.currentOutput).toEqual({ body: "private draft" });
    expect(hide).toHaveBeenCalledWith("hidden");
    storedAuth = { user: { id: "user-a" } };
    await runInNewContext(
      `(${callback})({ aletheia_auth: { oldValue: null, newValue: { user: { id: "user-a" } } } }, "local")`,
      sandbox,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(sandbox.popupAuthenticated).toBe(true);
    expect(show).toHaveBeenCalledWith("hidden");
    sandbox.generationInFlight = false;
    sandbox.currentOutput = { body: "successful paid draft" };
    await runInNewContext(
      `(${callback})({ aletheia_auth: { oldValue: { user: { id: "user-a" } }, newValue: null } }, "local")`,
      sandbox,
    );
    expect(sandbox.currentOutput).toEqual({ body: "successful paid draft" });
    expect(reload).not.toHaveBeenCalled();
    storedAuth = null;
    await runInNewContext(
      `(${callback})({ aletheia_auth: { oldValue: { user: { id: "user-a" } }, newValue: null } }, "local")`,
      sandbox,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(sandbox.currentProfile).toEqual({ name: "Person" });
    storedAuth = { user: { id: "user-a" } };
    await runInNewContext(
      `(${callback})({ aletheia_auth: { oldValue: null, newValue: { user: { id: "user-a" } } } }, "local")`,
      sandbox,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(sandbox.currentProfile).toEqual({ name: "Person" });
    expect(sandbox.currentOutput).toEqual({ body: "successful paid draft" });
    storedAuth = { user: { id: "user-b" } };
    await runInNewContext(
      `(${callback})({ aletheia_auth: { oldValue: { user: { id: "user-a" } }, newValue: { user: { id: "user-b" } } } }, "local")`,
      sandbox,
    );
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sandbox.currentUserId).toBeNull();
    expect(sandbox.storyPicker.resetAccount).toHaveBeenCalled();
  });

  it("does not export another account's accepted drafts or usage", async () => {
    const exportSource = section(
      readFileSync(new URL("../settings/settings.js", import.meta.url), "utf8"),
      "async function exportUsageData()",
      "\nasync function saveAllSettings()",
    );
    let exportedBlob: Blob | undefined;
    const sandbox = {
      showLoadingOverlay: vi.fn(),
      hideLoadingOverlay: vi.fn(),
      showStatusMessage: vi.fn(),
      chrome: {
        storage: {
          local: {
            get: async () => ({
              aletheia_auth: { user: { id: "user-b" } },
              usageOwnerId: "user-a",
              dailyUsage: { "2026-09-26": 50 },
              categoryUsage: { "2026-09-26": { cold_email: 50 } },
              accepted: [
                { body: "legacy" },
                { ownerId: "user-a", body: "A private draft" },
                { ownerId: "user-b", body: "B draft" },
              ],
            }),
          },
        },
        runtime: { getManifest: () => ({ version: "1.0.19" }) },
      },
      currentSettings: { maxDailyUsage: 50 },
      profileExtractionConsent: true,
      Blob,
      URL: {
        createObjectURL: (blob: Blob) => {
          exportedBlob = blob;
          return "blob:test";
        },
        revokeObjectURL: vi.fn(),
      },
      document: {
        createElement: () => ({ click: vi.fn() }),
        body: { appendChild: vi.fn(), removeChild: vi.fn() },
      },
      Date,
      JSON,
    };
    await runInNewContext(`(${exportSource})()`, sandbox);
    expect(exportedBlob).toBeDefined();
    const exported = JSON.parse(await exportedBlob!.text());
    expect(exported.acceptedMessages).toEqual([
      { ownerId: "user-b", body: "B draft" },
    ]);
    expect(exported.dailyUsage).toEqual({});
  });

  it("keeps personal reminder counts scoped to the active account", async () => {
    const today = new Date().toISOString().split("T")[0];
    expect(getOwnedUsage({ [today]: 50 }, "user-a", "user-b")).toEqual({});
    expect(getOwnedUsage({ [today]: 50 }, "user-a", "user-a")).toEqual({
      [today]: 50,
    });
    expect(workerSource).not.toContain("checkUsageLimit(requesterId)");
  });
});
