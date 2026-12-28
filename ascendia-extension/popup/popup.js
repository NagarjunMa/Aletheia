import { ALLOWED_API_HOSTS, DEFAULT_API_URL } from "../lib/api-origin.js";
import {
  MESSAGE_FOCUS_MAX_LENGTH,
  normalizeMessageFocus,
} from "../lib/message-focus.js";
import { createEvidencePicker } from "./evidence-picker.js";
import { isValidOperationId } from "../lib/logger-core.js";
import { normalizeConnectionNoteLimit } from "../lib/linkedin-connection-limit.js";
// Aletheia Extension Popup JavaScript
// Main UI logic and user interaction handlers

import {
  YC_APPLICATION_CATEGORY,
  projectStoredApplication,
  buildApplicationFeedback,
  parseApplicationQuestions,
  selectApplicationQuestions,
  skippableApplicationQuestions,
  statedGapNotice,
  answerChecks,
  YC_APPLICATION_MAX_WORDS,
  projectApplicationSlots,
  buildApplicationAuthDraft,
  readApplicationAuthDraft,
  APPLICATION_AUTH_DRAFT_KEY,
  buildGeneratePayload,
  calculateCharCount,
  applicationCreditsLabel,
  getCategoryUiState,
  getGenerationErrorPresentation,
  getGroundingStatusPresentation,
  isAuthError,
  isPersonalUsageReminderReached,
  parseGenerationResponse,
  validateGenerationInput,
} from "./popup-core.js";
import { createExtensionLogger, createOperationId } from "../lib/logger.js";
import {
  createProgressTrace,
  getGenerationProgress,
  isProgressMessage,
  linkedHost,
} from "./generation-progress.js";
import { startGenerationOrb } from "./generation-orb.js";
import {
  filterOwnedAccepted,
  getOwnedUsage,
  isOwnedRecord,
} from "../lib/account-owned-cache.js";

let currentProfile = null;
let currentOutput = null;
let currentUserId = null;
let popupAuthenticated = false;
let feedbackOutput = null;
let feedbackInFlight = false;
const BACKGROUND_UNAVAILABLE_CODE = "BACKGROUND_UNAVAILABLE";
const PROFILE_EXTRACTION_CONSENT_KEY = "profileExtractionConsent";
let profileMonitoringStarted = false;
const log = createExtensionLogger("popup");
let generationProgressTimer = null;
/** The real steps the server reports for the request in flight. */
let generationTrace = null;
let generationTraceOperationId = null;
let generationSucceeded = false;
let generationProgressStartedAt = 0;
let generationProgressPhase = "preparing";
let generationOrb = null;
let generationOrbRun = 0;
let generationInFlight = false;
let generationRequesterId = null;
let storyPicker;
let profileRead = 0;
let profileWindowId;
let profileTab = null;
let messageFocusSupported = false;
let focusContextRevision = 0;
let focusedDraftTarget = null;
let errorDismissalTimer;
const skippedApplicationQuestions = new Set();
let applicationSkipCandidates = [];
let applicationDraftRevision = 0;
let outreachDraftRevision = 0;

function invalidateOutreachDraft() {
  outreachDraftRevision++;
  if (currentOutput?.category === YC_APPLICATION_CATEGORY) return;
  currentOutput = null;
  feedbackOutput = null;
  focusedDraftTarget = null;
  clearGenerationTrace();
  renderGroundingStatus();
  document.getElementById("output")?.classList.add("hidden");
  document.getElementById("reject-reason")?.classList.add("hidden");
  document.getElementById("messageText")?.replaceChildren();
  document.getElementById("subjectText")?.replaceChildren();
}

function resetMessageFocus() {
  focusContextRevision++;
  invalidateOutreachDraft();
  const field = document.getElementById("messageFocus");
  if (field) field.value = "";
  dismissMessageFocusRecovery();
  updateMessageFocus();
}

function updateMessageFocus() {
  const field = document.getElementById("messageFocus");
  if (!field) return;
  const visible =
    popupAuthenticated &&
    messageFocusSupported &&
    document.getElementById("category")?.value !== YC_APPLICATION_CATEGORY;
  document
    .getElementById("messageFocusGroup")
    .classList.toggle("hidden", !visible);
  field.disabled = generationInFlight;
  const invalid = visible && normalizeMessageFocus(field.value) === null;
  field.setAttribute("aria-invalid", String(invalid));
  document.getElementById("messageFocusCount").textContent =
    `${field.value.length}/${MESSAGE_FOCUS_MAX_LENGTH}`;
  document.getElementById("messageFocusStatus").textContent = invalid
    ? "Keep Message focus within 500 characters after normalization."
    : "";
}

function normalizeApiUrl(apiUrl) {
  let value = String(apiUrl || "").trim();
  while (value.endsWith("/") && !value.endsWith("://")) {
    value = value.slice(0, -1);
  }
  return value;
}

async function getConfiguredApiUrl() {
  const [{ apiBaseUrl }, { apiUrl }] = await Promise.all([
    chrome.storage.sync.get("apiBaseUrl"),
    chrome.storage.local.get("apiUrl"),
  ]);

  return normalizeApiUrl(apiBaseUrl || apiUrl || DEFAULT_API_URL);
}

function sendBackgroundMessage(message) {
  const operationId = createOperationId(message.operationId);
  const correlatedMessage = { ...message, operationId };
  log.info("runtime.message.start", { operationId, action: message.action });
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(correlatedMessage, (response) => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError || response === undefined) {
          const detail =
            runtimeError?.message ||
            "The background worker returned no response.";
          log.error("runtime.message.failure", {
            operationId,
            action: message.action,
            errorCode: BACKGROUND_UNAVAILABLE_CODE,
          });
          resolve({
            success: false,
            authenticated: false,
            code: BACKGROUND_UNAVAILABLE_CODE,
            error:
              "The extension background service is unavailable. Reload the extension and try again.",
          });
          return;
        }
        log.info("runtime.message.complete", {
          operationId,
          action: message.action,
          outcome: response?.success === false ? "failure" : "success",
          errorCode: response?.code,
        });
        resolve({ ...response, operationId });
      });
    } catch (error) {
      log.error("runtime.message.failure", {
        operationId,
        action: message.action,
        errorCode: BACKGROUND_UNAVAILABLE_CODE,
      });
      resolve({
        success: false,
        authenticated: false,
        code: BACKGROUND_UNAVAILABLE_CODE,
        error:
          "The extension background service is unavailable. Reload the extension and try again.",
      });
    }
  });
}

// Initialize popup when DOM is loaded
document.addEventListener("DOMContentLoaded", async () => {
  const { connectionNoteLimit } = await chrome.storage.local
    .get("connectionNoteLimit")
    .catch(() => ({}));
  document.getElementById("connectionNoteLimit").value = String(
    normalizeConnectionNoteLimit(connectionNoteLimit),
  );
  setupEventListeners();
  // React to auth state changes (e.g., auth-bridge stores session while popup is open).
  // Full reload is the safest path: showAuthRequired() may have wiped #mainContent
  // contents, so a fresh DOM is needed to restore #jdInput, #category, etc.
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === "local" && changes[PROFILE_EXTRACTION_CONSENT_KEY]) {
      if (changes[PROFILE_EXTRACTION_CONSENT_KEY].newValue !== true) {
        invalidateProfile();
        storyPicker.resetAccount();
        showProfileConsent(
          "Profile reading is off. You can re-enable it from here at any time.",
        );
      }
    }

    if (area === "local" && changes.aletheia_auth) {
      const before = changes.aletheia_auth.oldValue;
      const after = changes.aletheia_auth.newValue;
      if (after?.signInRequired && !before?.signInRequired) {
        window.location.reload();
        return;
      }
      // A visible draft belongs to the authenticated account that created it.
      if (before?.user?.id !== after?.user?.id) {
        // Storage events can arrive after a refresh has already restored the
        // same account, so decide using the latest stored auth state.
        const { aletheia_auth: latestAuth } =
          await chrome.storage.local.get("aletheia_auth");
        const latestId = latestAuth?.user?.id ?? null;
        if (latestId === currentUserId && popupAuthenticated) return;
        if (
          latestId === currentUserId ||
          (generationInFlight && latestId === generationRequesterId)
        ) {
          currentUserId = latestId;
          popupAuthenticated = true;
          renderApplicationQuestionSelection();
          updateGenerateAvailability();
          document.getElementById("evidencePicker")?.classList.remove("hidden");
          if (currentOutput) {
            document.getElementById("output")?.classList.remove("hidden");
          }
          return;
        }
        if (!latestId) {
          popupAuthenticated = false;
          const recoveringApplication =
            generationInFlight &&
            document.getElementById("category")?.value ===
              YC_APPLICATION_CATEGORY;
          if (recoveringApplication) dismissApplicationEvidenceGuidance();
          else {
            resetApplicationQuestions();
            storyPicker.resetAccount();
          }
          renderApplicationQuestionSelection();
          resetMessageFocus();
          updateMessageFocus();
          document.getElementById("evidencePicker")?.classList.add("hidden");
          document.getElementById("output")?.classList.add("hidden");
          document.getElementById("applicationFeedbackDialog")?.close?.();
          return;
        }
        resetApplicationQuestions();
        storyPicker.resetAccount();
        resetMessageFocus();
        currentOutput = null;
        feedbackOutput = null;
        clearGenerationTrace();
        popupAuthenticated = false;
        document.getElementById("output")?.classList.add("hidden");
        invalidateProfile();
        currentUserId = null;
        window.location.reload();
      }
    }
  });

  if (await hasProfileExtractionConsent()) {
    await startProfileWorkflow();
  } else {
    showProfileConsent();
  }
});

async function hasProfileExtractionConsent() {
  const stored = await chrome.storage.local.get(PROFILE_EXTRACTION_CONSENT_KEY);
  return stored[PROFILE_EXTRACTION_CONSENT_KEY] === true;
}

function showProfileConsent(statusMessage = "") {
  document.getElementById("profileConsent")?.classList.remove("hidden");
  document.getElementById("readingProfile").style.display = "none";
  document.getElementById("profileBanner")?.classList.add("hidden");
  document.getElementById("noProfile")?.classList.add("hidden");
  document.getElementById("mainContent")?.classList.add("hidden");
  document.getElementById("consentStatus").textContent = statusMessage;
}

async function startProfileWorkflow() {
  document.getElementById("profileConsent")?.classList.add("hidden");
  await initializePopup();
  startProfileMonitoring();
  await checkLinkedInProfile();
}

function startProfileMonitoring() {
  if (profileMonitoringStarted) return;
  profileMonitoringStarted = true;

  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (
      !tab.active ||
      (profileWindowId !== undefined && tab.windowId !== profileWindowId) ||
      document.getElementById("category")?.value === YC_APPLICATION_CATEGORY
    )
      return;
    if (changeInfo.url) invalidateProfile();
    if (changeInfo.url || changeInfo.status === "complete")
      void checkLinkedInProfile();
  });
  chrome.tabs.onActivated.addListener(({ windowId }) => {
    if (
      (profileWindowId !== undefined && windowId !== profileWindowId) ||
      document.getElementById("category")?.value === YC_APPLICATION_CATEGORY
    )
      return;
    invalidateProfile();
    void checkLinkedInProfile();
  });
}

async function initializePopup() {
  console.log("[POPUP] initializePopup: checking auth status...");
  // Check auth status from storage first
  let authStatus = await sendBackgroundMessage({ action: "getAuthStatus" });
  log.info("auth.status", {
    authenticated: Boolean(authStatus?.authenticated),
  });

  // If not authenticated in storage, silently try to detect an existing web app session
  // (handles: logged in via web app, logged in from another window, etc.)
  if (
    !authStatus?.authenticated &&
    !authStatus?.signInRequired &&
    authStatus?.code !== BACKGROUND_UNAVAILABLE_CODE
  ) {
    console.log(
      "[POPUP] No stored auth, silently checking for existing web session...",
    );
    const silentResult = await sendBackgroundMessage({
      action: "silentAuthCheck",
    });
    log.info("auth.silent_check", {
      authenticated: Boolean(silentResult?.authenticated),
    });

    if (silentResult && silentResult.authenticated) {
      authStatus = silentResult;
    }
  }

  if (!authStatus || !authStatus.authenticated) {
    console.log("[POPUP] Not authenticated, showing auth required UI");
    showAuthRequired(authStatus);
    return;
  }

  const { aletheia_auth: activeAuth } =
    await chrome.storage.local.get("aletheia_auth");
  if (!authStatus.user?.id || authStatus.user.id !== activeAuth?.user?.id) {
    showAuthRequired();
    return;
  }
  popupAuthenticated = true;
  currentUserId = authStatus.user.id;
  document.getElementById("evidencePicker")?.classList.remove("hidden");
  // Show connected user badge
  showUserBadge(authStatus.user);
  const configOwner = currentUserId;
  void sendBackgroundMessage({ action: "getMessageFocusCapability" }).then(
    (config) => {
      if (currentUserId !== configOwner || !popupAuthenticated) return;
      messageFocusSupported = config?.messageFocus === true;
      updateMessageFocus();
    },
  );

  // Load usage stats
  await updateUsageStats();

  // Set up character counter for JD input
  setupCharacterCounter();

  document.getElementById("mainContent")?.classList.remove("hidden");

  // Restore last generation if available
  await restoreLastGeneration();
  await restoreAuthenticationDraft();
}

function setupEventListeners() {
  storyPicker = createEvidencePicker({
    getOwner: () => (popupAuthenticated ? currentUserId : null),
    async readOwner() {
      const { aletheia_auth: auth } =
        await chrome.storage.local.get("aletheia_auth");
      return auth?.user?.id;
    },
    getCategory: () => document.getElementById("category")?.value,
    onContextChange: () => {
      applicationDraftRevision++;
      invalidateOutreachDraft();
      dismissApplicationEvidenceGuidance();
    },
    send: sendBackgroundMessage,
  });
  // Settings button
  document
    .getElementById("settingsBtn")
    .addEventListener("click", openSettings);
  document
    .getElementById("dashboardBtn")
    ?.addEventListener("click", openDashboard);

  // Refresh button
  document.getElementById("refreshBtn").addEventListener("click", () => {
    checkLinkedInProfile(true);
  });

  document
    .getElementById("consentContinue")
    ?.addEventListener("click", async () => {
      await chrome.storage.local.set({
        [PROFILE_EXTRACTION_CONSENT_KEY]: true,
      });
      await startProfileWorkflow();
    });
  document.getElementById("consentNotNow")?.addEventListener("click", () => {
    showProfileConsent(
      "Profile reading is off. Select Continue when you are ready.",
    );
  });

  // Generate button
  document
    .getElementById("generateBtn")
    ?.addEventListener("click", generateMessage);

  document
    .getElementById("regenerateApplicationBtn")
    ?.addEventListener("click", generateMessage);

  // Copy buttons
  document.addEventListener("click", handleCopyClick);

  // Auto-fill button
  document
    .getElementById("fillBtn")
    ?.addEventListener("click", autoFillMessage);

  // Feedback buttons
  document
    .getElementById("acceptBtn")
    ?.addEventListener("click", () =>
      handleFeedback("accept").catch((error) => showError(error.message)),
    );
  document
    .getElementById("rejectBtn")
    ?.addEventListener("click", showRejectReasonPicker);

  // Rejection reason buttons (delegated)
  document.getElementById("reject-reason")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".reason-btn");
    if (!btn) return;
    const reason = btn.getAttribute("data-reason");
    handleFeedback("reject", reason === "skip" ? undefined : reason).catch(
      (error) => showError(error.message),
    );
  });

  document
    .getElementById("feedbackCancel")
    ?.addEventListener("click", () =>
      document.getElementById("applicationFeedbackDialog").close(),
    );
  document
    .getElementById("applicationFeedbackDialog")
    ?.addEventListener("close", () => {
      feedbackOutput = null;
      document.getElementById("feedbackSummary").value = "";
      document.getElementById("rejectBtn")?.focus();
    });
  document
    .getElementById("applicationFeedbackForm")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = document.getElementById("feedbackSubmit");
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        if (!feedbackOutput || currentOutput !== feedbackOutput)
          throw new Error(
            "The answer changed. Reopen feedback for the current result.",
          );
        await handleFeedback(
          "reject",
          document.getElementById("feedbackCategory").value,
          document.getElementById("feedbackSummary").value,
        );
        document.getElementById("applicationFeedbackDialog").close();
      } catch (error) {
        document.getElementById("feedbackError").textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });

  document
    .getElementById("connectionNoteLimit")
    .addEventListener("change", async () => {
      invalidateOutreachDraft();
      hideError();
      try {
        await chrome.storage.local.set({
          connectionNoteLimit: getConnectionNoteLimit(),
        });
      } catch {
        showError("Could not save the LinkedIn note limit for next time.");
      }
    });

  document.getElementById("messageFocus")?.addEventListener("input", () => {
    invalidateOutreachDraft();
    dismissApplicationEvidenceGuidance();
    updateMessageFocus();
    updateGenerateAvailability();
  });
  document.getElementById("editMessageFocus")?.addEventListener("click", () => {
    document.getElementById("messageFocus")?.focus();
  });
  document
    .getElementById("clearMessageFocus")
    ?.addEventListener("click", () => {
      resetMessageFocus();
      updateGenerateAvailability();
      document.getElementById("generateBtn")?.focus();
    });

  // Category change handler
  document.getElementById("category")?.addEventListener("change", async () => {
    renderGroundingStatus();
    resetApplicationQuestions();
    storyPicker.resetContext();
    resetMessageFocus();
    updateUIForCategory();
    await checkLinkedInProfile();
  });
  document.getElementById("emailMode")?.addEventListener("change", () => {
    storyPicker.resetContext();
    resetMessageFocus();
    updateUIForCategory();
  });
  document.getElementById("intent")?.addEventListener("change", () => {
    storyPicker.resetContext();
    resetMessageFocus();
  });

  // JD input change handler
  document.getElementById("jdInput")?.addEventListener("input", () => {
    resetApplicationQuestions();
    storyPicker.resetContext();
    resetMessageFocus();
    updateCharacterCount();
    updateGenerateAvailability();
  });
  document.getElementById("ycQuestionInput")?.addEventListener("input", () => {
    resetApplicationQuestions();
    storyPicker.resetContext();
    updateQuestionCharacterCount();
    updateGenerateAvailability();
  });
}

function showUserBadge(user) {
  const footer = document.querySelector(".footer");
  if (!footer) return;

  // Add user badge before usage stats
  const existingBadge = document.getElementById("userBadge");
  if (existingBadge) existingBadge.remove();

  const badge = document.createElement("div");
  badge.id = "userBadge";
  badge.className = "user-badge";

  const email = document.createElement("span");
  email.className = "user-email";
  email.textContent = user?.email || user?.full_name || "Connected";

  const disconnect = document.createElement("button");
  disconnect.id = "disconnectBtn";
  disconnect.className = "disconnect-btn";
  disconnect.title = "Sign out";

  const svgNs = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(svgNs, "svg");
  icon.setAttribute("class", "icon");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", "2");
  icon.setAttribute("width", "14");
  icon.setAttribute("height", "14");

  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4");
  const polyline = document.createElementNS(svgNs, "polyline");
  polyline.setAttribute("points", "16,17 21,12 16,7");
  const line = document.createElementNS(svgNs, "line");
  line.setAttribute("x1", "21");
  line.setAttribute("y1", "12");
  line.setAttribute("x2", "9");
  line.setAttribute("y2", "12");

  icon.append(path, polyline, line);
  disconnect.appendChild(icon);
  badge.append(email, disconnect);

  footer.insertBefore(badge, footer.firstChild);

  document
    .getElementById("disconnectBtn")
    .addEventListener("click", async () => {
      const result = await sendBackgroundMessage({
        action: "logout",
        requesterId: user?.id,
      });
      if (result?.success) {
        window.location.reload();
      } else {
        showError(result?.error || "Could not sign out. Please retry.");
      }
    });
}

function showAuthRequired(authStatus) {
  storyPicker?.resetAccount();
  messageFocusSupported = false;
  resetMessageFocus();
  document.getElementById("evidencePicker")?.classList.add("hidden");
  // Show auth prompt instead of main content
  const mainContent = document.getElementById("mainContent");
  const setup = document.createElement("div");
  setup.className = "setup-required";

  const heading = document.createElement("h3");
  heading.textContent = "Connect to Aletheia";

  const description = document.createElement("p");
  description.textContent = authStatus?.signInRequired
    ? "Select Sign in to choose an Aletheia account in the browser."
    : "Log in to the Aletheia web app, then click the button below to connect this extension to your account.";

  const connect = document.createElement("button");
  connect.id = "connectBtn";
  connect.className = "action-btn primary";
  const connectLabel = authStatus?.signInRequired
    ? "Sign in to Aletheia"
    : "Connect to Aletheia";
  connect.textContent = connectLabel;

  const settings = document.createElement("button");
  settings.id = "openSettingsBtn";
  settings.className = "action-btn secondary";
  settings.style.marginTop = "8px";
  settings.textContent = "Open Settings";

  const authError = document.createElement("div");
  authError.id = "authError";
  authError.className = "error-message hidden";
  authError.style.marginTop = "8px";

  const authErrorText = document.createElement("span");
  authErrorText.id = "authErrorText";
  authError.appendChild(authErrorText);

  if (authStatus?.code === BACKGROUND_UNAVAILABLE_CODE) {
    authErrorText.textContent = authStatus.error;
    authError.classList.remove("hidden");
  }

  setup.append(heading, description, connect, settings, authError);
  document.getElementById("authenticationSetup")?.remove();
  setup.id = "authenticationSetup";
  mainContent.prepend(setup);
  popupAuthenticated = false;
  document.getElementById("category").value = YC_APPLICATION_CATEGORY;
  document.getElementById("category").disabled = true;
  updateUIForCategory();
  mainContent.classList.remove("hidden");

  document.getElementById("connectBtn").addEventListener("click", async () => {
    const btn = document.getElementById("connectBtn");
    try {
      if (!authStatus?.signInRequired)
        await persistAuthenticationDraft(authStatus?.user?.id ?? currentUserId);
    } catch {
      showError(
        "Could not preserve your draft. Keep this window open and try connecting again.",
      );
      return;
    }
    btn.textContent = "Connecting...";
    btn.disabled = true;
    console.log(
      "[POPUP] Connect button clicked, sending authenticate message...",
    );

    // Poll auth status as fallback (in case sendResponse is lost due to SW restart)
    let authResolved = false;
    const authPollInterval = setInterval(async () => {
      try {
        const status = await sendBackgroundMessage({ action: "getAuthStatus" });
        if (status?.authenticated) {
          clearInterval(authPollInterval);
          if (!authResolved) {
            authResolved = true;
            console.log("[POPUP] Auth detected via polling");
            btn.textContent = "Connected!";
            setTimeout(() => window.location.reload(), 500);
          }
        }
      } catch (e) {
        // Service worker may be restarting, ignore
      }
    }, 2000);

    try {
      // The authenticate action may wait for the user to log in on the web app.
      // Show a "Waiting for login..." state after a brief delay.
      const waitingTimeout = setTimeout(() => {
        btn.textContent = "Waiting for login...";
      }, 2000);

      const result = await sendBackgroundMessage({ action: "authenticate" });
      log.info("auth.interactive_result", {
        outcome: result?.success ? "success" : "failure",
      });

      clearTimeout(waitingTimeout);

      if (authResolved) return; // Already handled by polling

      // SW was terminated while waiting (result is undefined/null).
      // Don't show error — let authPollInterval detect auth after SW recovery.
      if (!result) {
        chrome.storage.local.get("_loginPending", ({ _loginPending }) => {
          if (_loginPending && Date.now() < _loginPending.timeoutAt) {
            btn.textContent = "Waiting for login...";
            // authPollInterval is still running; it will detect auth and reload
            return;
          }
          // No pending login or it has timed out
          clearInterval(authPollInterval);
          btn.textContent = connectLabel;
          btn.disabled = false;
          showError("Connection failed. Please try again.");
        });
        return;
      }

      authResolved = true;
      clearInterval(authPollInterval);

      if (result.success) {
        log.info("auth.connected", { outcome: "success" });
        btn.textContent = "Connected!";
        // Brief delay so user sees success before reload
        setTimeout(() => window.location.reload(), 500);
      } else {
        log.warn("auth.connect_failed", { errorCode: "AUTH_FAILED" });
        btn.textContent = connectLabel;
        btn.disabled = false;
        const errorMsg = result.error?.includes("timed out")
          ? result.error
          : result.error || "Connection failed. Please try again.";
        showError(errorMsg);
      }
    } catch (error) {
      clearInterval(authPollInterval);
      if (authResolved) return;
      log.warn("auth.connect_failed", { errorCode: "AUTH_FAILED" });
      btn.textContent = connectLabel;
      btn.disabled = false;
      showError("Connection failed. Please try again.");
    }
  });

  document
    .getElementById("openSettingsBtn")
    .addEventListener("click", openSettings);
}

function setCurrentProfile(profile, tab = null) {
  if (
    profile?.profileMarkdown !== currentProfile?.profileMarkdown ||
    tab?.id !== profileTab?.id ||
    tab?.url !== profileTab?.url
  ) {
    storyPicker?.resetContext();
    resetMessageFocus();
  }
  currentProfile = profile;
  profileTab = profile && tab ? { id: tab.id, url: tab.url } : null;
}

function invalidateProfile() {
  profileRead++;
  setCurrentProfile(null);
  updateGenerateAvailability();
}

async function checkLinkedInProfile(forceRefresh = false) {
  const read = ++profileRead;
  const readingBanner = document.getElementById("readingProfile");
  const refreshIcon = document.querySelector("#refreshBtn .refresh-icon");
  const category = document.getElementById("category")?.value;

  const consent = await hasProfileExtractionConsent();
  if (read !== profileRead) return;
  if (!consent) {
    invalidateProfile();
    showProfileConsent();
    return;
  }

  if (category === YC_APPLICATION_CATEGORY) {
    readingBanner.style.display = "none";
    refreshIcon?.classList.remove("spinning");
    document.getElementById("profileBanner")?.classList.add("hidden");
    document.getElementById("noProfile")?.classList.add("hidden");
    document.getElementById("mainContent")?.classList.remove("hidden");
    updateGenerateAvailability();
    return;
  }

  // Reset banner state
  document.getElementById("profileBanner").classList.add("hidden");
  document.getElementById("noProfile").classList.add("hidden");
  readingBanner.style.display = "flex";
  refreshIcon?.classList.add("spinning");

  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    if (read !== profileRead) return;
    profileWindowId = tab?.windowId;
    if (!tab?.url?.includes("linkedin.com/in/")) {
      readingBanner.style.display = "none";
      refreshIcon?.classList.remove("spinning");
      showNoProfile();
      return;
    }

    // Fix 6B: Content script retry — try sending, inject if not ready
    let response;
    const messageAction = forceRefresh ? "reextractProfile" : "getProfile";
    try {
      response = await chrome.tabs.sendMessage(tab.id, {
        action: messageAction,
      });
    } catch (err) {
      // Content script not injected — try injecting it, then retry once
      console.log("[POPUP] Content script not ready, injecting...");
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["content/linkedin-reader.js"],
        });
        await new Promise((r) => setTimeout(r, 1500));
        response = await chrome.tabs.sendMessage(tab.id, {
          action: "getProfile",
        });
      } catch (injectErr) {
        console.warn(
          "[POPUP] Content script injection failed:",
          injectErr.message,
        );
      }
    }

    const [activeTab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (read !== profileRead) return;
    if (activeTab?.id !== tab.id || activeTab?.url !== tab.url) {
      await checkLinkedInProfile();
      return;
    }
    readingBanner.style.display = "none";
    refreshIcon?.classList.remove("spinning");

    if (response?.success && response.profile?.name) {
      setCurrentProfile(response.profile, tab);
      showProfileDetected(response.profile);
      enableMainContent();
    } else {
      showNoProfile();
    }
  } catch (error) {
    if (read !== profileRead) return;
    console.error("Error checking LinkedIn profile:", error);
    readingBanner.style.display = "none";
    refreshIcon?.classList.remove("spinning");
    showNoProfile();
  }
}

function showProfileDetected(profile) {
  const banner = document.getElementById("profileBanner");
  const nameEl = document.getElementById("profileName");
  const roleEl = document.getElementById("profileRole");

  nameEl.textContent = profile.name;
  roleEl.textContent = profile.headline || "LinkedIn Member";

  banner.classList.remove("hidden");
  document.getElementById("noProfile").classList.add("hidden");
}

function showNoProfile() {
  setCurrentProfile(null);
  document.getElementById("noProfile").classList.remove("hidden");
  document.getElementById("profileBanner").classList.add("hidden");
  document.getElementById("mainContent")?.classList.remove("hidden");
  updateGenerateAvailability();
}

function enableMainContent() {
  document.getElementById("mainContent")?.classList.remove("hidden");
  updateGenerateAvailability();
}

function getConnectionNoteLimit() {
  return Number(document.getElementById("connectionNoteLimit").value);
}

async function generateMessage() {
  if (generationInFlight || feedbackInFlight) return;
  renderGroundingStatus();
  const generationStartedAt = Date.now();
  const profile = currentProfile;
  const category = document.getElementById("category").value;
  const contextValue = document.getElementById("jdInput").value.trim();
  const messageFocus =
    messageFocusSupported && category !== YC_APPLICATION_CATEGORY
      ? normalizeMessageFocus(document.getElementById("messageFocus")?.value)
      : "";
  if (messageFocus === null) return;
  const focusRevision = focusContextRevision;
  const focusTarget = messageFocus ? profileTab : undefined;
  const focusIsCurrent = () =>
    (!messageFocus || focusRevision === focusContextRevision) &&
    (category === YC_APPLICATION_CATEGORY ||
      outreachRevision === outreachDraftRevision);
  const questionValue = document
    .getElementById("ycQuestionInput")
    ?.value.trim();
  const application = category === YC_APPLICATION_CATEGORY;
  const applicationSelection = application
    ? selectApplicationQuestions(questionValue, skippedApplicationQuestions)
    : null;
  if (
    applicationSelection?.questions.length === 0 &&
    skippedApplicationQuestions.size
  )
    return;
  const validation = validateGenerationInput({
    category,
    hasProfile: Boolean(profile),
    contextValue,
    questionValue,
  });

  if (!validation.valid) {
    showError(validation.message);
    return;
  }

  if (!popupAuthenticated) {
    document.getElementById("connectBtn")?.click();
    return;
  }
  if (!application) invalidateOutreachDraft();
  const outreachRevision = outreachDraftRevision;
  const operationId = createOperationId();
  const requesterId = currentUserId;
  const applicationRevision = applicationDraftRevision;
  const applicationIsCurrent = () =>
    !application ||
    (requesterId === currentUserId &&
      applicationRevision === applicationDraftRevision &&
      document.getElementById("category")?.value === category &&
      document.getElementById("jdInput")?.value.trim() === contextValue &&
      document.getElementById("ycQuestionInput")?.value.trim() ===
        questionValue);
  const storySelection = storyPicker.snapshot();
  const selected = storySelection.ids.length > 0;
  generationInFlight = true;
  generationRequesterId = requesterId;
  let generationCompleted = false;
  let generationOutcome = "failure";
  let generationRequestId;
  let clientVersion;
  try {
    clientVersion = chrome.runtime?.getManifest?.().version;
  } catch {
    /* Optional diagnostic metadata. */
  }
  try {
    log.info("generation.start", { operationId, category, clientVersion });
    dismissMessageFocusRecovery();
    dismissApplicationEvidenceGuidance();
    setGeneratingState(true);

    const intent = document.getElementById("intent").value;
    const emailMode =
      document.getElementById("emailMode")?.value || "initial_outreach";

    const { accepted = [], [PROFILE_EXTRACTION_CONSENT_KEY]: profileConsent } =
      await chrome.storage.local.get([
        "accepted",
        PROFILE_EXTRACTION_CONSENT_KEY,
      ]);
    if (
      category !== YC_APPLICATION_CATEGORY &&
      (profileConsent !== true || !currentProfile)
    ) {
      return;
    }

    if ((selected || messageFocus) && category !== YC_APPLICATION_CATEGORY) {
      const [activeTab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (
        !profileTab ||
        activeTab?.id !== profileTab.id ||
        activeTab?.url !== profileTab.url
      ) {
        invalidateProfile();
        void checkLinkedInProfile();
        showError(
          "The active profile changed. Review the context and generate again.",
        );
        return;
      }
    }
    if (
      !focusIsCurrent() ||
      !applicationIsCurrent() ||
      (selected && !storyPicker.isCurrent(storySelection))
    )
      return;

    const relevantExamples = filterOwnedAccepted(
      accepted,
      category,
      currentUserId,
    );

    const payload = buildGeneratePayload(
      profile,
      null,
      contextValue,
      category,
      intent,
      relevantExamples,
      emailMode,
      applicationSelection?.questions.join("\n") ?? questionValue,
      storySelection.ids,
      category === "linkedin_connection" ? getConnectionNoteLimit() : undefined,
    );

    setGenerationPhase("generating");
    generationTraceOperationId = operationId;
    const response = await sendBackgroundMessage({
      action: "generate",
      payload: messageFocus ? { ...payload, messageFocus } : payload,
      ...(applicationSelection &&
        skippedApplicationQuestions.size && {
          applicationAuthContext: {
            questions: questionValue,
            skippedQuestions: [...skippedApplicationQuestions],
          },
        }),
      ...(focusTarget ? { focusTarget } : {}),
      requesterId,
      operationId,
    });

    if (!focusIsCurrent() || !applicationIsCurrent()) return;
    if (selected && !storyPicker.isCurrent(storySelection)) {
      showError(
        "Draft context changed. Generate again for the current context.",
      );
      return;
    }

    if (response.success) {
      const { aletheia_auth: activeAuth } =
        await chrome.storage.local.get("aletheia_auth");
      if (
        !requesterId ||
        currentUserId !== requesterId ||
        activeAuth?.user?.id !== requesterId
      ) {
        throw new Error("The connected account changed during generation.");
      }
      if (
        !focusIsCurrent() ||
        !applicationIsCurrent() ||
        (selected && !storyPicker.isCurrent(storySelection))
      )
        return;
      const validatedResponse = parseGenerationResponse(
        response,
        payload.questions,
      );
      const slots =
        applicationSelection &&
        applicationSelection.ordinals.length !==
          applicationSelection.original.length
          ? projectApplicationSlots(
              applicationSelection,
              validatedResponse.answers,
            )
          : null;
      generationSucceeded = true;
      displayOutput(validatedResponse, focusTarget, slots);
      generationCompleted = true;
      generationRequestId = isValidOperationId(response.requestId)
        ? response.requestId.toLowerCase()
        : undefined;
      log.info("generation.complete", {
        operationId,
        category,
        outcome: "success",
        durationMs: Math.max(0, Date.now() - generationStartedAt),
        requestId: response.requestId,
        clientVersion,
      });
      if (!selected && !messageFocus) await storeGeneration(validatedResponse);
      await updateUsageStats();
      generationOutcome = "success";
    } else {
      generationCompleted = true;
      log.warn("generation.complete", {
        operationId,
        category,
        outcome: "failure",
        durationMs: Math.max(0, Date.now() - generationStartedAt),
        errorCode: response.code,
        status: response.status,
        requestId: response.requestId,
        // The server's own name for what stopped the request.
        rootCause: response.rootCause,
      });
      if (
        selected &&
        [
          "EVIDENCE_SELECTION_UNAVAILABLE",
          "EVIDENCE_SELECTION_UNSUPPORTED",
        ].includes(response.code)
      ) {
        storyPicker.rejectSelection();
      }
      const currentQuestions =
        category === YC_APPLICATION_CATEGORY &&
        popupAuthenticated &&
        requesterId === currentUserId &&
        storyPicker.isCurrent(storySelection)
          ? payload.questions
          : undefined;
      if (currentQuestions && response.status === 422) {
        const { aletheia_auth: activeAuth } =
          await chrome.storage.local.get("aletheia_auth");
        if (!applicationIsCurrent() || activeAuth?.user?.id !== requesterId)
          return;
      }
      if (
        application &&
        popupAuthenticated &&
        response.code === "AUTH_RECONNECTED"
      ) {
        const { [APPLICATION_AUTH_DRAFT_KEY]: pending } =
          await chrome.storage.session.get(APPLICATION_AUTH_DRAFT_KEY);
        if (!applicationIsCurrent() || !popupAuthenticated) return;
        if (
          pending?.ownerId === requesterId &&
          pending.operationId === operationId
        ) {
          await chrome.storage.session.remove(APPLICATION_AUTH_DRAFT_KEY);
          await chrome.alarms.clear("application-auth-draft-expiry");
        }
      }
      const presentation = getGenerationErrorPresentation(
        response,
        currentQuestions,
        applicationSelection?.ordinals,
        category,
      );
      const errMsg = presentation.message;
      if (
        ["MESSAGE_FOCUS_NO_MATCH", "MESSAGE_FOCUS_UNAVAILABLE"].includes(
          response.code,
        )
      ) {
        const unavailable = response.code === "MESSAGE_FOCUS_UNAVAILABLE";
        showGenerationError({
          ...presentation,
          message: unavailable
            ? "Clear Message focus to use automatic generation."
            : "Edit or clear Message focus, or confirm a matching fact.",
          ...(unavailable
            ? {}
            : {
                actionLabel: "Review confirmed experience",
                actionUrl: `${DEFAULT_API_URL}/profile/application`,
              }),
        });
        document
          .getElementById("messageFocusRecovery")
          ?.classList.remove("hidden");
        document
          .getElementById("editMessageFocus")
          ?.classList.toggle("hidden", unavailable);
      } else if (isAuthError(response.code) || isAuthError(errMsg)) {
        if (application) {
          const { aletheia_auth: activeAuth } =
            await chrome.storage.local.get("aletheia_auth");
          if (
            !applicationIsCurrent() ||
            (activeAuth?.user?.id && activeAuth.user.id !== requesterId)
          )
            return;
        }
        if (application)
          await persistAuthenticationDraft(requesterId).catch(() => {});
        showAuthRequired({ user: { id: requesterId } });
        showAuthError(errMsg);
      } else {
        showGenerationError(presentation);
        showErrorReference(response);
        if (currentQuestions && presentation.evidenceGuidance) {
          applicationSkipCandidates = skippableApplicationQuestions(
            response,
            applicationSelection.ordinals,
          );
          renderApplicationQuestionSelection();
        }
      }
    }
  } catch (error) {
    if (!generationCompleted) {
      log.warn("generation.complete", {
        operationId,
        category,
        outcome: "failure",
        durationMs: Math.max(0, Date.now() - generationStartedAt),
        errorCode: "GENERATION_CLIENT_FAILED",
      });
    }
    const errMsg =
      error.message ||
      "Network error. Please check your connection and try again.";
    if (isAuthError(errMsg)) {
      showAuthError(errMsg);
    } else {
      showError("Network error. Please check your connection and try again.");
    }
  } finally {
    generationInFlight = false;
    generationRequesterId = null;
    if (!popupAuthenticated) window.location.reload();
    setGeneratingState(false);
    try {
      log.info("generation.finished", {
        operationId,
        requestId: generationRequestId,
        category,
        clientVersion,
        outcome: generationOutcome,
        durationMs: Math.max(0, Date.now() - generationStartedAt),
      });
    } catch {
      /* Local diagnostics cannot prevent spinner recovery. */
    }
  }
}

function displayOutput(output, target = null, applicationSlots = null) {
  const outputSection = document.getElementById("output");
  const messageText = document.getElementById("messageText");
  const subjectLine = document.getElementById("subjectLine");
  const subjectText = document.getElementById("subjectText");

  const processedOutput = parseGenerationResponse(output);
  const application = processedOutput.category === YC_APPLICATION_CATEGORY;
  document.getElementById("rejectLabel").textContent =
    application || target ? "Report issue" : "Regenerate";
  document
    .getElementById("regenerateApplicationBtn")
    .classList.toggle("hidden", !application);
  currentOutput = processedOutput;
  focusedDraftTarget = target;

  const messageBody = processedOutput.body || processedOutput.message || "";
  messageText.replaceChildren();
  if (
    processedOutput.category === YC_APPLICATION_CATEGORY &&
    processedOutput.answers
  ) {
    const slots =
      applicationSlots ??
      processedOutput.answers.map((answer, index) => ({
        answer,
        question: answer.question,
        ordinal: index + 1,
      }));
    for (const { question, ordinal, answer } of slots) {
      const section = document.createElement("section");
      section.className = "application-answer";
      const heading = document.createElement("h3");
      heading.id = "answer-heading-" + ordinal;
      heading.textContent = question || "Answer " + ordinal;
      section.setAttribute("aria-labelledby", heading.id);
      const body = document.createElement("p");
      body.textContent = answer?.body ?? "Unanswered";
      if (!answer) body.className = "application-unanswered";
      section.append(heading, body);
      if (!answer) {
        messageText.append(section);
        continue;
      }
      const gapNotice = statedGapNotice(answer);
      if (gapNotice) {
        const notice = document.createElement("p");
        notice.className = "application-unanswered";
        notice.textContent = gapNotice;
        section.append(notice);
      }
      const checks = answerChecks(answer);
      if (checks.length) {
        const title = document.createElement("p");
        title.className = "application-unanswered";
        title.textContent = "Check before you submit:";
        const list = document.createElement("ul");
        list.className = "application-checks";
        for (const check of checks) {
          const item = document.createElement("li");
          // Server text is shown as text, never as markup.
          item.textContent = check;
          list.append(item);
        }
        section.append(title, list);
      }
      const copy = document.createElement("button");
      copy.className = "copy-btn";
      copy.type = "button";
      copy.dataset.copy = "answer";
      copy.dataset.answerId = answer.questionId;
      copy.setAttribute("aria-label", "Copy answer " + ordinal);
      copy.textContent = "Copy answer";
      section.append(copy);
      messageText.append(section);
    }
  } else messageText.textContent = messageBody;

  updateCharacterCountDisplay(messageBody, processedOutput.category);
  if (processedOutput.answers) {
    const count = document.getElementById("messageCharCount");
    count.textContent = `${processedOutput.answers.length} answers · up to ${YC_APPLICATION_MAX_WORDS} words each`;
    count.className = "char-count-display";
    count.style.color = "";
    count.style.borderColor = "";
  }

  if (processedOutput.subject_line) {
    subjectText.textContent = processedOutput.subject_line;
    subjectLine.classList.remove("hidden");
  } else {
    subjectLine.classList.add("hidden");
  }

  displayValidationFeedback(processedOutput);
  renderGroundingStatus(processedOutput);

  outputSection.classList.remove("hidden");
  hideError();
  outputSection.focus({ preventScroll: true });
}

function renderGroundingStatus(output) {
  const presentation = getGroundingStatusPresentation(output);
  document.getElementById("groundingStatusText").textContent =
    presentation?.label ?? "";
  document
    .getElementById("groundingStatus")
    .classList.toggle("hidden", !presentation);
  document
    .getElementById("groundingProfileLink")
    .classList.toggle("hidden", !presentation?.showProfileLink);
}

function updateCharacterCountDisplay(text, category) {
  const messageCharCount = document.getElementById("messageCharCount");

  if (!messageCharCount) return;

  const { displayText, isOverLimit, isNearLimit } = calculateCharCount(
    text,
    category,
    category === "linkedin_connection" ? getConnectionNoteLimit() : undefined,
  );

  messageCharCount.textContent = displayText;

  messageCharCount.className = "char-count-display";
  if (isOverLimit) {
    messageCharCount.classList.add("over-limit");
    messageCharCount.style.color = "var(--warning-400)";
    messageCharCount.style.borderColor = "var(--warning-400)";
  } else if (isNearLimit) {
    messageCharCount.classList.add("near-limit");
    messageCharCount.style.color = "var(--warning-500)";
    messageCharCount.style.borderColor = "var(--warning-500)";
  } else {
    messageCharCount.style.color = "var(--success-400)";
    messageCharCount.style.borderColor = "var(--success-400)";
  }
}

function setGeneratingState(isGenerating) {
  storyPicker.setBusy(isGenerating);
  updateMessageFocus();
  renderApplicationQuestionSelection();
  const generateBtn = document.getElementById("generateBtn");
  const generateText = document.getElementById("generateText");
  const progress = document.getElementById("generationProgress");

  generateBtn.disabled = isGenerating;
  generateBtn.setAttribute("aria-busy", String(isGenerating));
  for (const id of [
    "regenerateApplicationBtn",
    "acceptBtn",
    "rejectBtn",
    "jdInput",
    "ycQuestionInput",
    "emailMode",
    "intent",
    "connectionNoteLimit",
  ]) {
    const control = document.getElementById(id);
    if (control) control.disabled = isGenerating;
  }
  document.getElementById("category").disabled =
    isGenerating || !popupAuthenticated;

  if (isGenerating) {
    generateText.textContent = "Generating...";
    generationProgressStartedAt = performance.now();
    generationProgressPhase = "preparing";
    generationTrace = createProgressTrace({
      host: linkedHost(document.getElementById("jdInput")?.value),
      application:
        document.getElementById("category")?.value === YC_APPLICATION_CATEGORY,
    });
    generationTraceOperationId = null;
    generationSucceeded = false;
    progress?.classList.remove("hidden", "settled");
    const details = document.getElementById("generationTrace");
    if (details) details.open = true;
    renderGenerationTrace();
    updateGenerationProgress();
    clearInterval(generationProgressTimer);
    generationProgressTimer = setInterval(updateGenerationProgress, 1000);
    const run = ++generationOrbRun;
    startGenerationOrb(document.getElementById("generationOrb"), "weaving")
      .then((orb) => {
        if (run !== generationOrbRun) {
          orb.stop();
          return;
        }
        generationOrb = orb;
        orb.setState(
          getGenerationProgress(generationProgressPhase, 0).orbState,
        );
      })
      .catch(() => {
        // Text progress remains usable if canvas rendering is unavailable.
      });
  } else {
    ++generationOrbRun;
    clearInterval(generationProgressTimer);
    generationProgressTimer = null;
    generationOrb?.stop();
    generationOrb = null;
    generationTraceOperationId = null;
    settleGenerationTrace(progress);
    updateGenerateAvailability();
  }
}

function setGenerationPhase(phase) {
  generationProgressPhase = phase;
  updateGenerationProgress();
  generationOrb?.setState(
    getGenerationProgress(
      phase,
      performance.now() - generationProgressStartedAt,
    ).orbState,
  );
}

function updateGenerationProgress() {
  const elapsedMs = Math.max(
    0,
    performance.now() - generationProgressStartedAt,
  );
  const presentation = getGenerationProgress(
    generationProgressPhase,
    elapsedMs,
  );
  document.getElementById("generationProgressLabel").textContent =
    presentation.label;
  const hint = document.getElementById("generationProgressHint");
  hint.textContent = presentation.hint;
  hint.classList.toggle("hidden", !presentation.hint);
}

/** The steps belong to the draft they produced: when that draft is cleared, so are they. */
function clearGenerationTrace() {
  // A request in flight keeps its panel.
  if (generationProgressTimer !== null) return;
  generationTrace = null;
  document.getElementById("generationProgress")?.classList.add("hidden");
}

/** One line per real server step; the newest is the one in progress. */
function renderGenerationTrace() {
  const list = document.getElementById("generationTraceSteps");
  const details = document.getElementById("generationTrace");
  if (!list || !details) return;
  const steps = generationTrace?.steps() ?? [];
  details.classList.toggle("empty", !steps.length);
  // Existing lines are updated in place so only a new step animates in.
  steps.forEach(({ label, status }, index) => {
    const item =
      list.children[index] ?? list.appendChild(document.createElement("li"));
    if (item.textContent !== label) item.textContent = label;
    item.dataset.status = status;
  });
  while (list.children.length > steps.length) list.lastElementChild.remove();
}

/**
 * After the request ends the steps stay, collapsed, so the user can see what was done. With
 * no reported step (an older server, or a request that ended early) the panel is hidden.
 */
function settleGenerationTrace(progress) {
  const steps = generationTrace?.steps() ?? [];
  if (!steps.length) {
    progress?.classList.add("hidden");
    return;
  }
  generationTrace.settle(generationSucceeded);
  renderGenerationTrace();
  progress?.classList.add("settled");
  document.getElementById("generationProgressLabel").textContent =
    generationTrace.summary();
  document.getElementById("generationProgressHint")?.classList.add("hidden");
  const details = document.getElementById("generationTrace");
  if (details) details.open = false;
}

function handleCopyClick(event) {
  const copyBtn = event.target.closest(".copy-btn");
  if (!copyBtn || !currentOutput) return;

  const copyType = copyBtn.getAttribute("data-copy");
  let textToCopy = "";

  if (copyType === "subject") {
    textToCopy = document.getElementById("subjectText").textContent;
  } else if (copyType === "body") {
    textToCopy = currentOutput?.body || "";
  } else if (copyType === "answer") {
    textToCopy =
      currentOutput?.answers?.find(
        (answer) => answer.questionId === copyBtn.dataset.answerId,
      )?.body || "";
  }

  if (textToCopy) {
    copyToClipboardWithFeedback(textToCopy, copyBtn, "Copied!");
  }
}

document.getElementById("copyAllBtn")?.addEventListener("click", () => {
  if (!currentOutput) return;

  let textToCopy = "";

  if (currentOutput.subject_line) {
    textToCopy = `Subject: ${currentOutput.subject_line}\n\n${currentOutput.body}`;
  } else {
    textToCopy = currentOutput.body;
  }

  copyToClipboardWithFeedback(
    textToCopy,
    document.getElementById("copyAllBtn"),
    "All Copied!",
  );
});

async function copyToClipboardWithFeedback(
  text,
  buttonElement,
  successMessage,
) {
  if (!text) return;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showCopySuccess(buttonElement, successMessage);
      return;
    }

    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.cssText = `
      position: fixed;
      top: -1000px;
      left: -1000px;
      width: 1px;
      height: 1px;
      padding: 0;
      border: none;
      outline: none;
      box-shadow: none;
      background: transparent;
    `;

    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();

    const successful = document.execCommand("copy");
    document.body.removeChild(textArea);

    if (successful) {
      showCopySuccess(buttonElement, successMessage);
    } else {
      throw new Error("Copy command failed");
    }
  } catch (error) {
    console.error("Copy failed:", error);
    showCopyError(buttonElement, "Copy failed");
  }
}

function showCopySuccess(buttonElement, message) {
  const originalNodes = Array.from(buttonElement.childNodes).map((node) =>
    node.cloneNode(true),
  );
  const originalIcon = buttonElement.querySelector(".copy-icon");

  buttonElement.classList.add("copy-success");
  if (originalIcon) {
    originalIcon.style.display = "none";
  }

  const successIcon = document.createElement("span");
  successIcon.textContent = "✓";
  successIcon.style.color = "var(--success-400)";
  buttonElement.appendChild(successIcon);

  const textElement =
    buttonElement.querySelector(".btn-icon") || buttonElement.firstChild;
  if (textElement && textElement.nodeType === 3) {
    textElement.textContent = message;
  } else {
    buttonElement.setAttribute("title", message);
  }

  setTimeout(() => {
    buttonElement.classList.remove("copy-success");
    if (originalIcon) {
      originalIcon.style.display = "";
    }
    if (successIcon.parentNode) {
      successIcon.remove();
    }

    if (textElement && textElement.nodeType === 3) {
      buttonElement.replaceChildren(
        ...originalNodes.map((node) => node.cloneNode(true)),
      );
    } else {
      buttonElement.replaceChildren(
        ...originalNodes.map((node) => node.cloneNode(true)),
      );
    }
  }, 1500);
}

function showCopyError(buttonElement, message) {
  const originalText = buttonElement.textContent;

  buttonElement.style.color = "var(--error-400)";
  buttonElement.textContent = message;

  setTimeout(() => {
    buttonElement.style.color = "";
    buttonElement.textContent = originalText;
  }, 2000);
}

async function autoFillMessage() {
  const output = currentOutput;
  const target = focusedDraftTarget;
  if (!output) return;

  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    if (
      target &&
      (currentOutput !== output ||
        tab?.id !== target.id ||
        tab.url !== target.url)
    ) {
      return;
    }
    const response = await chrome.tabs.sendMessage(tab.id, {
      action: "autoFill",
      data: target ? output : currentOutput,
      ...(target ? { expectedUrl: target.url } : {}),
    });

    if (!response?.success) {
      showError(
        response?.error ||
          "Could not auto-fill. Make sure you're on the right page.",
      );
      return;
    }
    showTemporaryFeedback(document.getElementById("fillBtn"), "Filled!");
  } catch (error) {
    console.error("Auto-fill error:", error);
    showError("Could not auto-fill. Make sure you're on the right page.");
  }
}

function showRejectReasonPicker() {
  if (currentOutput?.category === YC_APPLICATION_CATEGORY) {
    feedbackOutput = currentOutput;
    document.getElementById("feedbackSummary").value = "";
    document.getElementById("feedbackError").textContent = "";
    document.getElementById("applicationFeedbackDialog").showModal();
    return;
  }
  const rejectReason = document.getElementById("reject-reason");
  if (rejectReason) rejectReason.classList.remove("hidden");
}

async function handleFeedback(type, rejectionReason, summary) {
  if (
    !currentOutput ||
    !currentUserId ||
    feedbackInFlight ||
    generationInFlight
  )
    return;

  const output = currentOutput;
  const requesterId = currentUserId;
  const profile = currentProfile;
  const inputIds = ["category", "jdInput", "intent", "emailMode"];
  const inputs = Object.fromEntries(
    inputIds.map((id) => [id, document.getElementById(id)?.value]),
  );
  const isCurrentDraft = () =>
    popupAuthenticated &&
    currentUserId === requesterId &&
    currentOutput === output &&
    !generationInFlight;
  const controls = document.querySelectorAll(
    "#acceptBtn, #rejectBtn, #reject-reason .reason-btn",
  );

  feedbackInFlight = true;
  let regenerate = false;
  try {
    for (const control of controls) control.disabled = true;
    updateGenerateAvailability();
    const { aletheia_auth: activeAuth } =
      await chrome.storage.local.get("aletheia_auth");
    if (activeAuth?.user?.id !== requesterId) {
      throw new Error("The connected account changed. Reopen the extension.");
    }
    if (!isCurrentDraft()) return;

    const category = output.category || inputs.category;
    const application = category === YC_APPLICATION_CATEGORY;
    const approved = type === "accept";
    const payload = application
      ? buildApplicationFeedback(output, approved, rejectionReason, summary)
      : {
          message: output.body || output.message || "",
          category,
          approved,
          ...(approved && output.subject_line
            ? { subjectLine: output.subject_line }
            : {}),
          ...(!approved && rejectionReason ? { rejectionReason } : {}),
          ...(output.evalMetadata ? { evalMetadata: output.evalMetadata } : {}),
        };

    const response = await sendBackgroundMessage({
      action: "sendFeedback",
      payload,
      requesterId,
    });
    if (!isCurrentDraft()) return;
    if (response?.code === "FEEDBACK_ALREADY_RECORDED") {
      throw new Error(
        "Feedback was already recorded for this draft. Use Generate for a new draft.",
      );
    }
    if (response?.success !== true) {
      throw new Error("Feedback could not be saved. Please retry.");
    }

    if (approved) await saveAcceptedMessage(profile, inputs.intent);
    if (!isCurrentDraft()) return;
    hideError();
    document.getElementById("reject-reason")?.classList.add("hidden");
    regenerate =
      !application &&
      !approved &&
      !focusedDraftTarget &&
      !document.getElementById("messageFocus")?.value?.trim() &&
      inputs.category === category &&
      currentProfile === profile &&
      inputIds.every((id) => document.getElementById(id)?.value === inputs[id]);
    if (!regenerate) {
      showTemporaryFeedback(
        document.getElementById(approved ? "acceptBtn" : "rejectBtn"),
        "Saved!",
      );
    }
  } finally {
    feedbackInFlight = false;
    for (const control of controls) control.disabled = generationInFlight;
    updateGenerateAvailability();
  }
  if (regenerate) await generateMessage();
}

async function saveAcceptedMessage(profile, intent) {
  if (!currentUserId) return;
  const requesterId = currentUserId;
  const feedbackData = {
    ...(currentOutput.category === YC_APPLICATION_CATEGORY
      ? projectStoredApplication(currentOutput)
      : currentOutput),
    ownerId: requesterId,
    category:
      currentOutput.category || document.getElementById("category").value,
    ...(currentOutput.category !== YC_APPLICATION_CATEGORY
      ? {
          intent,
          profileName: profile?.name || "Unknown",
        }
      : {}),
    timestamp: Date.now(),
  };

  const result = await sendBackgroundMessage({
    action: "saveAccountRecord",
    kind: "accepted",
    requesterId,
    record: feedbackData,
  });
  if (!result?.success) {
    throw new Error("The connected account changed. Reopen the extension.");
  }
}

function updateUIForCategory() {
  const category = document.getElementById("category").value;
  const emailMode =
    document.getElementById("emailMode")?.value || "initial_outreach";
  const uiState = getCategoryUiState(category, emailMode);
  updateMessageFocus();
  const intentGroup = document.getElementById("intentGroup");
  const emailModeGroup = document.getElementById("emailModeGroup");
  const ycQuestionGroup = document.getElementById("ycQuestionGroup");
  const contextInputLabel = document.getElementById("contextInputLabel");
  const contextInput = document.getElementById("jdInput");
  const contextMaxCount = document.getElementById("contextMaxCount");
  const outputLabel = document.getElementById("messageOutputLabel");
  const fillButton = document.getElementById("fillBtn");

  document.getElementById("generateText").textContent = uiState.generateLabel;
  intentGroup?.classList.toggle("hidden", !uiState.showIntent);
  document
    .getElementById("connectionNoteLimitGroup")
    .classList.toggle("hidden", category !== "linkedin_connection");
  emailModeGroup?.classList.toggle("hidden", !uiState.showEmailMode);
  ycQuestionGroup?.classList.toggle("hidden", !uiState.showQuestion);
  fillButton?.classList.toggle("hidden", !uiState.showAutoFill);
  if (outputLabel) outputLabel.textContent = uiState.outputLabel;

  if (contextInputLabel && contextInput && contextMaxCount) {
    contextInputLabel.textContent = uiState.contextLabel;
    contextInput.placeholder = uiState.contextPlaceholder;
    contextInput.rows = category === YC_APPLICATION_CATEGORY ? 7 : 3;
    contextInput.maxLength = uiState.contextMaxLength;
    contextInput.required = uiState.contextRequired;
    contextInput.setAttribute(
      "aria-required",
      uiState.contextRequired ? "true" : "false",
    );
    contextMaxCount.textContent = String(uiState.contextMaxLength);
    updateCharacterCount();
  }

  updateQuestionCharacterCount();
  updateGenerateAvailability();
}

function setupCharacterCounter() {
  const jdInput = document.getElementById("jdInput");
  const charCount = document.getElementById("jdCharCount");

  // After showAuthRequired() replaces #mainContent children, the original
  // #jdInput is gone. If initializePopup() re-runs on a storage event
  // before the user reloads, these elements are null. Bail safely.
  if (!jdInput || !charCount) return;

  jdInput.addEventListener("input", () => {
    charCount.textContent = jdInput.value.length;
  });
}

function updateCharacterCount() {
  const jdInput = document.getElementById("jdInput");
  const charCount = document.getElementById("jdCharCount");
  if (!jdInput || !charCount) return;
  charCount.textContent = jdInput.value.length;
}

function updateQuestionCharacterCount() {
  const input = document.getElementById("ycQuestionInput");
  const count = document.getElementById("ycQuestionCharCount");
  if (!input || !count) return;
  count.textContent = `${parseApplicationQuestions(input.value).length}/5 questions · 500 characters each`;
}

function resetApplicationQuestions() {
  applicationDraftRevision++;
  skippedApplicationQuestions.clear();
  dismissApplicationEvidenceGuidance();
  renderApplicationQuestionSelection();
  updateGenerateAvailability();
}

function renderApplicationQuestionSelection() {
  const skip = document.getElementById("applicationSkipActions");
  const undo = document.getElementById("applicationUndoActions");
  const status = document.getElementById("applicationSkipStatus");
  if (!skip || !undo || !status) return;
  if (!popupAuthenticated) {
    status.textContent = "";
    for (const controls of [skip, undo]) {
      controls.replaceChildren();
      controls.hidden = true;
    }
    return;
  }
  const selected = selectApplicationQuestions(
    document.getElementById("ycQuestionInput")?.value,
    skippedApplicationQuestions,
  );
  const skipped = [...skippedApplicationQuestions].sort((a, b) => a - b);
  const label = skipped.map((number) => "Question " + number).join(", ");
  status.textContent = skipped.length
    ? selected.questions.length +
      " of " +
      selected.original.length +
      " questions included. Unanswered: " +
      label +
      "."
    : "";

  const button = (number, undoSkip) => {
    const action = document.createElement("button");
    action.type = "button";
    action.id = (undoSkip ? "undo-question-" : "skip-question-") + number;
    action.textContent =
      (undoSkip ? "Undo skip for Question " : "Skip Question ") + number;
    action.disabled = generationInFlight;
    action.addEventListener("click", () => {
      if (generationInFlight || !popupAuthenticated) return;
      applicationDraftRevision++;
      if (undoSkip) skippedApplicationQuestions.delete(number);
      else skippedApplicationQuestions.add(number);
      renderApplicationQuestionSelection();
      updateGenerateAvailability();
      const nextControl = document.getElementById(
        (undoSkip ? "skip-question-" : "undo-question-") + number,
      );
      (nextControl ?? document.getElementById("ycQuestionInput"))?.focus();
    });
    return action;
  };
  const available = applicationSkipCandidates.filter(
    (number) => !skippedApplicationQuestions.has(number),
  );
  skip.replaceChildren(...available.map((number) => button(number, false)));
  undo.replaceChildren(...skipped.map((number) => button(number, true)));
  skip.hidden = available.length === 0;
  undo.hidden = skipped.length === 0;
}

function updateGenerateAvailability() {
  const button = document.getElementById("generateBtn");
  const category = document.getElementById("category")?.value;
  const generateText = document.getElementById("generateText");
  if (!button || !category) return;

  const emailMode =
    document.getElementById("emailMode")?.value || "initial_outreach";
  const uiState = getCategoryUiState(category, emailMode);
  const validation = validateGenerationInput({
    category,
    hasProfile: Boolean(currentProfile),
    contextValue: document.getElementById("jdInput")?.value || "",
    questionValue: document.getElementById("ycQuestionInput")?.value || "",
  });

  const focusField = document.getElementById("messageFocus");
  const invalidFocus =
    messageFocusSupported &&
    category !== YC_APPLICATION_CATEGORY &&
    normalizeMessageFocus(focusField?.value) === null;
  const applicationMode = category === YC_APPLICATION_CATEGORY;
  const hasSkipped = applicationMode && skippedApplicationQuestions.size > 0;
  const included = hasSkipped
    ? selectApplicationQuestions(
        document.getElementById("ycQuestionInput")?.value,
        skippedApplicationQuestions,
      ).questions.length
    : null;
  button.disabled =
    generationInFlight ||
    feedbackInFlight ||
    !validation.valid ||
    invalidFocus ||
    included === 0;
  const inputStatus = document.getElementById("applicationInputStatus");
  if (inputStatus)
    inputStatus.textContent =
      applicationMode && !validation.valid ? validation.message : "";
  document
    .getElementById("ycQuestionInput")
    ?.setAttribute(
      "aria-invalid",
      String(
        applicationMode && Boolean(validation.code?.startsWith("YC_QUESTION")),
      ),
    );
  document
    .getElementById("jdInput")
    ?.setAttribute(
      "aria-invalid",
      String(
        applicationMode &&
          Boolean(validation.code?.startsWith("YC_JOB_DESCRIPTION")),
      ),
    );
  const regenerate = document.getElementById("regenerateApplicationBtn");
  // The price follows the number of questions that will be sent.
  const price = applicationCreditsLabel(
    included ??
      parseApplicationQuestions(
        document.getElementById("ycQuestionInput")?.value,
      ).length,
  );
  const subsetLabel =
    included === null
      ? ""
      : included === 0
        ? "No questions included"
        : "Generate " +
          included +
          " supported " +
          (included === 1 ? "answer" : "answers") +
          " · " +
          price;
  if (regenerate) {
    regenerate.disabled = button.disabled;
    regenerate.textContent = subsetLabel || "Generate again · " + price;
  }
  if (generateText)
    generateText.textContent =
      subsetLabel ||
      (applicationMode ? "Generate Answers · " + price : uiState.generateLabel);
}

async function updateUsageStats() {
  const {
    dailyUsage,
    usageOwnerId,
    serverQuota,
    settings = {},
  } = await chrome.storage.local.get([
    "dailyUsage",
    "usageOwnerId",
    "serverQuota",
    "settings",
  ]);
  const today = new Date().toISOString().split("T")[0];
  const todayCount =
    getOwnedUsage(dailyUsage, usageOwnerId, currentUserId)[today] || 0;

  document.getElementById("usageCount").textContent = todayCount;
  const personalReminder = document.getElementById("personalUsageReminder");
  if (personalReminder) {
    personalReminder.hidden = !isPersonalUsageReminderReached(
      getOwnedUsage(dailyUsage, usageOwnerId, currentUserId),
      settings,
    );
  }
  const quotaLabel = document.getElementById("serverQuotaText");
  if (quotaLabel) {
    quotaLabel.textContent =
      serverQuota?.ownerId === currentUserId &&
      Number.isInteger(serverQuota.remaining) &&
      serverQuota.observedAt > Date.now() - 5 * 60_000 &&
      serverQuota.resetTime > Date.now()
        ? `server: ${serverQuota.remaining} remaining (last seen)`
        : "server limit: 30 requests/24h";
  }
}

function openSettings() {
  chrome.runtime.openOptionsPage();
}

async function openDashboard() {
  const apiUrl = await getConfiguredApiUrl();
  await chrome.tabs.create({ url: `${apiUrl}/dashboard` });
}

function showError(message) {
  hideError();
  const errorEl = document.getElementById("errorMessage");
  const errorText = document.getElementById("errorText");

  if (!errorEl || !errorText) {
    // Elements don't exist (e.g. auth screen is showing) — try inline auth error
    const authErrorEl = document.getElementById("authError");
    const authErrorText = document.getElementById("authErrorText");
    if (authErrorEl && authErrorText) {
      authErrorText.textContent = message;
      authErrorEl.classList.remove("hidden");
      errorDismissalTimer = setTimeout(hideError, 5000);
    } else {
      console.warn("showError: error elements not in DOM:", message);
    }
    return;
  }

  errorText.textContent = message;
  document.getElementById("errorDetails")?.classList.add("hidden");
  document.getElementById("errorAction")?.classList.add("hidden");
  errorEl.classList.remove("hidden");

  errorDismissalTimer = setTimeout(hideError, 5000);
}

function showGenerationError(presentation) {
  hideError();
  const errorEl = document.getElementById("errorMessage");
  const errorText = document.getElementById("errorText");
  const details = document.getElementById("errorDetails");
  const action = document.getElementById("errorAction");
  if (!errorEl || !errorText || !details || !action) {
    showError(presentation.message);
    return;
  }

  const title = document.getElementById("evidenceWarningTitle");
  if (title)
    title.textContent =
      presentation.warningTitle || "More reviewed evidence needed";
  const guidance = document.getElementById("applicationEvidenceGuidance");
  if (
    guidance &&
    (presentation.evidenceGuidance || presentation.warningTitle)
  ) {
    guidance.textContent =
      presentation.evidenceGuidance || presentation.message;
    guidance.hidden = false;
    errorText.hidden = true;
    errorEl.classList.add("evidence-warning");
    if (presentation.evidenceGuidance)
      document.getElementById("ycQuestionGroup")?.append(errorEl);
  } else {
    errorText.textContent = presentation.message;
  }
  details.replaceChildren();
  const fields = [
    ...presentation.missingFields,
    ...presentation.recommendedFields,
  ];
  for (const field of fields.slice(0, 6)) {
    const item = document.createElement("li");
    item.textContent = field;
    details.appendChild(item);
  }
  details.classList.toggle("hidden", fields.length === 0);

  action.classList.add("hidden");
  if (
    presentation.actionLabel &&
    isTrustedAletheiaUrl(presentation.actionUrl)
  ) {
    action.textContent = presentation.actionLabel;
    action.href = presentation.actionUrl;
    action.classList.remove("hidden");
  }

  errorEl.classList.remove("hidden");
  errorEl.focus?.();
}

function isTrustedAletheiaUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      [
        ...ALLOWED_API_HOSTS,
        "chrome.google.com",
        "chromewebstore.google.com",
      ].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

function dismissMessageFocusRecovery() {
  const recovery = document.getElementById("messageFocusRecovery");
  if (recovery && !recovery.classList.contains("hidden")) hideError();
}

function dismissApplicationEvidenceGuidance() {
  const guidance = document.getElementById("applicationEvidenceGuidance");
  if (guidance && !guidance.hidden) hideError();
}

/**
 * Under a failed generation: the server's fixed code for what stopped it and the request's
 * reference, so a report names the exact cause instead of describing a symptom.
 */
function showErrorReference(response) {
  const reference = document.getElementById("errorReference");
  if (!reference) return;
  const parts = [
    response?.rootCause,
    typeof response?.requestId === "string"
      ? `request ${response.requestId.slice(0, 8)}`
      : "",
  ].filter(Boolean);
  reference.textContent = parts.length ? `Reference: ${parts.join(" · ")}` : "";
  reference.hidden = !parts.length;
}

function hideError() {
  clearTimeout(errorDismissalTimer);
  const reference = document.getElementById("errorReference");
  if (reference) reference.hidden = true;
  const error = document.getElementById("errorMessage");
  applicationSkipCandidates = [];
  const skip = document.getElementById("applicationSkipActions");
  if (skip) {
    skip.hidden = true;
    skip.replaceChildren();
  }
  error?.classList.add("hidden");
  error?.classList.remove("evidence-warning");
  const guidance = document.getElementById("applicationEvidenceGuidance");
  if (guidance && !guidance.hidden) {
    guidance.hidden = true;
    guidance.textContent = "";
    document.getElementById("errorText").hidden = false;
    if (error) document.getElementById("mainContent")?.append(error);
  }
  document.getElementById("messageFocusRecovery")?.classList.add("hidden");
  document.getElementById("errorDetails")?.classList.add("hidden");
  document.getElementById("errorAction")?.classList.add("hidden");
  document.getElementById("authError")?.classList.add("hidden");
}

function showAuthError(message) {
  hideError();
  const errorEl =
    document.getElementById("errorMessage") ||
    document.getElementById("authError");
  const errorText =
    document.getElementById("errorText") ||
    document.getElementById("authErrorText");

  if (!errorEl || !errorText) {
    console.warn("showAuthError: error elements not in DOM:", message);
    return;
  }

  // Stable worker codes are useful to clients, but not useful UI copy.
  const displayMsg = message.replace(
    /^AUTH_(?:FAILED|REQUIRED|TIMEOUT):\s*/,
    "",
  );

  errorText.replaceChildren(document.createTextNode(displayMsg + " "));

  const reauthBtn = document.createElement("button");
  reauthBtn.className = "reauth-btn";
  reauthBtn.textContent = "Re-authenticate";
  reauthBtn.addEventListener("click", async () => {
    reauthBtn.textContent = "Connecting...";
    reauthBtn.disabled = true;
    try {
      const result = await sendBackgroundMessage({
        action: "authenticate",
        recoverAccountId: currentUserId,
      });
      if (result?.success) {
        hideError();
        window.location.reload();
      } else {
        reauthBtn.textContent = "Re-authenticate";
        reauthBtn.disabled = false;
        showAuthError(
          result?.error || "Re-authentication failed. Please try again.",
        );
      }
    } catch (err) {
      reauthBtn.textContent = "Re-authenticate";
      reauthBtn.disabled = false;
      showAuthError("Re-authentication failed. Please try again.");
    }
  });

  errorText.appendChild(reauthBtn);
  errorEl.classList.remove("hidden");
  // Don't auto-hide auth errors — user needs to take action
}

function showTemporaryFeedback(element, text) {
  if (!element) return;
  const target = element.querySelector("#rejectLabel") || element;
  const originalText = target.textContent;
  target.textContent = text;

  setTimeout(() => {
    target.textContent = originalText;
  }, 2000);
}

function displayValidationFeedback(output) {
  const existingFeedback = document.querySelector(".validation-feedback");
  if (existingFeedback) existingFeedback.remove();

  const feedbackContainer = document.createElement("div");
  feedbackContainer.className = "validation-feedback";

  const validation = output.validation || {};
  const category = output.category;
  const feedbackItems = [];

  if (category === "linkedin_connection") {
    const { displayText, isOverLimit } = calculateCharCount(
      output.body,
      category,
      getConnectionNoteLimit(),
    );

    feedbackItems.push({
      icon: isOverLimit ? "⚠️" : "✅",
      text: `${displayText} characters`,
      status: isOverLimit ? "warning" : "success",
      details: isOverLimit
        ? "Exceeds the selected LinkedIn note limit"
        : "Within the selected LinkedIn note limit",
    });

    if (validation.truncated) {
      feedbackItems.push({
        icon: "✂️",
        text: "Message was truncated",
        status: "warning",
        details: `Original length: ${validation.original_length} characters`,
      });
    }
  }

  if (category === "cold_email" || category === "linkedin_inmail") {
    const wordCount = output.word_count || 0;
    const mode =
      output.evalMetadata?.emailMode ||
      document.getElementById("emailMode")?.value ||
      "initial_outreach";
    const limits = {
      initial_outreach: { min: 120, max: 185 },
      founder_ceo_outreach: { min: 105, max: 155 },
      follow_up: { min: 30, max: 90 },
      clarification: { min: 40, max: 90 },
      role_fit_summary: { min: 40, max: 110 },
      referral_request: { min: 70, max: 130 },
    };
    const selectedLimit = limits[mode] || limits.initial_outreach;
    const maxWords =
      category === "linkedin_inmail"
        ? Math.min(selectedLimit.max, 120)
        : selectedLimit.max;
    const minWords =
      category === "linkedin_inmail"
        ? Math.min(selectedLimit.min, 80)
        : selectedLimit.min;
    const isWithinRange = wordCount >= minWords && wordCount <= maxWords;

    feedbackItems.push({
      icon: isWithinRange ? "✅" : wordCount > maxWords ? "⚠️" : "ℹ️",
      text: `${wordCount}/${maxWords} words`,
      status: isWithinRange
        ? "success"
        : wordCount > maxWords
          ? "warning"
          : "info",
      details: `Recommended: ${minWords}-${maxWords} words`,
    });

    if (validation.fallback_parsing) {
      feedbackItems.push({
        icon: "⚠️",
        text: "Format validation skipped",
        status: "warning",
        details: "Response format could not be validated",
      });
    }
  }

  if (category === YC_APPLICATION_CATEGORY) {
    const counts = output.answers?.map((answer) => answer.word_count) ?? [
      output.word_count ||
        calculateCharCount(output.body || "", category).count,
    ];
    const isWithinRange = counts.every(
      (count) => count >= 1 && count <= YC_APPLICATION_MAX_WORDS,
    );
    feedbackItems.push({
      icon: isWithinRange ? "✅" : "⚠️",
      text: output.answers
        ? `${counts.length} answers within their word limits`
        : `${counts[0]} words`,
      status: isWithinRange ? "success" : "warning",
      details: `Up to ${YC_APPLICATION_MAX_WORDS} words per answer`,
    });
  }

  if (validation.sanitization_applied) {
    feedbackItems.push({
      icon: "🛡️",
      text: "AI-language removed",
      status: "info",
      details: "Corporate clichés and AI-sounding phrases were filtered out",
    });
  }

  if (validation.character_limit_passed || validation.word_limit_passed) {
    feedbackItems.push({
      icon: "🎯",
      text: "Platform optimized",
      status: "success",
      details: "Message follows platform best practices",
    });
  }

  if (feedbackItems.length > 0) {
    const header = document.createElement("div");
    header.className = "validation-header";

    const title = document.createElement("span");
    title.className = "validation-title";
    title.textContent = "📊 Message Analysis";
    header.appendChild(title);

    const toggleBtn = document.createElement("button");
    toggleBtn.className = "validation-toggle";
    toggleBtn.textContent = "Details";
    toggleBtn.onclick = toggleValidationDetails;
    header.appendChild(toggleBtn);

    const itemsContainer = document.createElement("div");
    itemsContainer.className = "validation-items";

    for (const item of feedbackItems) {
      const itemEl = document.createElement("div");
      itemEl.className = `validation-item ${item.status}`;

      const iconEl = document.createElement("span");
      iconEl.className = "validation-icon";
      iconEl.textContent = item.icon;
      itemEl.appendChild(iconEl);

      const textEl = document.createElement("span");
      textEl.className = "validation-text";
      textEl.textContent = item.text;
      itemEl.appendChild(textEl);

      const detailsEl = document.createElement("span");
      detailsEl.className = "validation-details hidden";
      detailsEl.textContent = item.details;
      itemEl.appendChild(detailsEl);

      itemsContainer.appendChild(itemEl);
    }

    feedbackContainer.appendChild(header);
    feedbackContainer.appendChild(itemsContainer);

    const messageBody = document.getElementById("messageBody");
    messageBody.insertAdjacentElement("afterend", feedbackContainer);
  }
}

function toggleValidationDetails() {
  const details = document.querySelectorAll(".validation-details");
  const toggleBtn = document.querySelector(".validation-toggle");

  const isHidden = details[0]?.classList.contains("hidden");

  details.forEach((detail) => {
    if (isHidden) {
      detail.classList.remove("hidden");
    } else {
      detail.classList.add("hidden");
    }
  });

  toggleBtn.textContent = isHidden ? "Hide" : "Details";
}

async function storeGeneration(output) {
  try {
    if (!currentUserId) return;
    const category = document.getElementById("category").value;
    const isYcApplication = category === YC_APPLICATION_CATEGORY;
    const generationData = {
      output: isYcApplication ? projectStoredApplication(output) : output,
      ownerId: currentUserId,
      timestamp: Date.now(),
      profile: isYcApplication ? null : currentProfile,
      inputs: isYcApplication
        ? { category }
        : {
            contextValue: document.getElementById("jdInput").value.trim(),
            category,
            intent: document.getElementById("intent").value,
            emailMode:
              document.getElementById("emailMode")?.value || "initial_outreach",
          },
    };

    const result = await sendBackgroundMessage({
      action: "saveAccountRecord",
      kind: "lastGeneration",
      requesterId: currentUserId,
      record: generationData,
    });
    if (!result?.success) {
      throw new Error("The connected account changed. Reopen the extension.");
    }
  } catch (error) {
    console.error("Error storing generation:", error);
  }
}

async function restoreLastGeneration() {
  try {
    const { lastGeneration } = await chrome.storage.local.get("lastGeneration");

    if (!lastGeneration) return;
    if (!isOwnedRecord(lastGeneration, currentUserId)) {
      await chrome.storage.local.remove("lastGeneration");
      return;
    }

    const fourHoursAgo = Date.now() - 4 * 60 * 60 * 1000;
    if (lastGeneration.timestamp < fourHoursAgo) {
      await chrome.storage.local.remove("lastGeneration");
      return;
    }

    if (lastGeneration.inputs) {
      document.getElementById("category").value =
        lastGeneration.inputs.category || "linkedin_connection";
      document.getElementById("intent").value =
        lastGeneration.inputs.intent || "networking";
      const emailMode = document.getElementById("emailMode");
      if (emailMode) {
        emailMode.value = lastGeneration.inputs.emailMode || "initial_outreach";
      }
      const restoredContext =
        lastGeneration.inputs.category === YC_APPLICATION_CATEGORY
          ? ""
          : (lastGeneration.inputs.contextValue ??
            (lastGeneration.inputs.emailMode === "follow_up"
              ? lastGeneration.inputs.conversationContext
              : lastGeneration.inputs.jd) ??
            "");
      document.getElementById("jdInput").value = restoredContext;

      updateCharacterCount();
      updateUIForCategory();
    }

    if (lastGeneration.output) {
      currentOutput = lastGeneration.output;
      displayOutput(
        lastGeneration.output.category === YC_APPLICATION_CATEGORY
          ? projectStoredApplication(lastGeneration.output)
          : lastGeneration.output,
      );
      if (lastGeneration.output.category === YC_APPLICATION_CATEGORY) {
        document.getElementById("ycQuestionInput").value = "";
        updateGenerateAvailability();
      }
    }

    showTemporaryMessage(
      lastGeneration.output?.category === YC_APPLICATION_CATEGORY
        ? "Answers restored. Re-enter questions and job description to generate again."
        : "Previous session restored",
      "info",
    );
  } catch (error) {
    console.error("Error restoring generation:", error);
  }
}

function showTemporaryMessage(message, type = "info") {
  const messageEl = document.createElement("div");
  messageEl.className = `temp-message ${type}`;
  messageEl.textContent = message;
  messageEl.style.cssText = `
    position: fixed;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--glass-bg);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    color: white;
    padding: 8px 16px;
    border-radius: 6px;
    border: 1px solid var(--accent-500);
    font-size: 12px;
    z-index: 1000;
    animation: slideInOut 3s ease-in-out forwards;
  `;

  document.body.appendChild(messageEl);

  setTimeout(() => {
    messageEl.remove();
  }, 3000);
}

async function handleProfileUpdated(profile, sender) {
  const read = profileRead;
  if (!(await hasProfileExtractionConsent())) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (
    read !== profileRead ||
    !tab ||
    sender.tab?.id !== tab.id ||
    sender.url !== tab.url ||
    document.getElementById("category")?.value === YC_APPLICATION_CATEGORY
  )
    return;

  setCurrentProfile(profile, tab);
  if (profile) {
    showProfileDetected(profile);
    enableMainContent();
  } else {
    showNoProfile();
  }
}

// Handle messages from content scripts.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.action === "profileUpdated") {
    void handleProfileUpdated(message.profile, sender);
  }
  // Progress comes only from this extension's own background worker, for the request in flight.
  if (
    generationTrace &&
    isProgressMessage(message, sender, {
      runtimeId: chrome.runtime.id,
      operationId: generationTraceOperationId,
    }) &&
    generationTrace.add(message.event ?? {})
  )
    renderGenerationTrace();
});

async function persistAuthenticationDraft(ownerId) {
  const questions = document.getElementById("ycQuestionInput");
  const draft = buildApplicationAuthDraft({
    category: document.getElementById("category")?.value,
    jd: document.getElementById("jdInput")?.value,
    questions: questions?.value,
    ownerId,
    skippedQuestions: [...skippedApplicationQuestions],
  });
  if (
    !ownerId &&
    !draft?.jd.trim() &&
    questions?.value.trim() === questions?.defaultValue.trim()
  ) {
    const { [APPLICATION_AUTH_DRAFT_KEY]: pending } =
      await chrome.storage.session.get(APPLICATION_AUTH_DRAFT_KEY);
    if (pending?.ownerId && readApplicationAuthDraft(pending, pending.ownerId))
      return;
  }
  if (!draft) return;
  const result = await sendBackgroundMessage({
    action: "saveApplicationAuthDraft",
    draft,
  });
  if (!result?.success)
    throw new Error("Could not preserve the application draft.");
}

async function restoreAuthenticationDraft() {
  const stored = await chrome.storage.session.get(APPLICATION_AUTH_DRAFT_KEY);
  const draft = readApplicationAuthDraft(
    stored[APPLICATION_AUTH_DRAFT_KEY],
    currentUserId,
  );
  await chrome.storage.session.remove(APPLICATION_AUTH_DRAFT_KEY);
  await chrome.alarms.clear("application-auth-draft-expiry");
  if (!draft) return;
  document.getElementById("category").value = draft.category;
  document.getElementById("jdInput").value = draft.jd;
  document.getElementById("ycQuestionInput").value = draft.questions;
  skippedApplicationQuestions.clear();
  for (const number of draft.skippedQuestions ?? [])
    skippedApplicationQuestions.add(number);
  renderApplicationQuestionSelection();
  updateUIForCategory();
  updateCharacterCount();
  updateQuestionCharacterCount();
  document.getElementById("ycQuestionInput").focus();
  showTemporaryMessage(
    "Your application draft was restored after sign-in.",
    "info",
  );
}
