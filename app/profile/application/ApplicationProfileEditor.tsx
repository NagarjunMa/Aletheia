"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import DeleteConfirmation from "@/components/ui/DeleteConfirmation";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Plus,
  Save,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  EVIDENCE_LIST_LIMITS,
  EXCLUDED_CLAIMS_LIMITS,
  getApplicationProfileReadiness,
  MAX_EVIDENCE_TITLE,
  MAX_EVIDENCE_URL,
  PROFILE_TEXT_LIMITS,
  TARGET_COMPANY_STAGES,
  type CandidateEvidenceInput,
  type CandidateProfileInput,
} from "@/lib/candidate-profile/schema";
import type { CandidateEvidenceRecord } from "@/lib/candidate-profile/service";
import {
  MAX_FACT_EXCERPT,
  evidenceReviewSource,
  readFactReview,
} from "@/lib/candidate-profile/fact-review";
import FactReview from "./FactReview";
import ClaimsExplainer from "./ClaimsExplainer";
import { FieldCounter, FieldHelp, helpIds } from "./FieldHelp";
import {
  FIELD_GUIDANCE,
  type FieldGuide,
} from "@/lib/onboarding/field-guidance";
import ResumeFactReview from "./ResumeFactReview";
import ClaimsPrompt, { AutoClaimsPrompt } from "./ClaimsPrompt";
import { generateClaims } from "./claim-actions";
import { buildUnderstanding } from "./understanding-actions";
import {
  understandingProgress,
  type UnderstandingRow,
  type UnderstandingSource,
} from "@/lib/candidate-profile/understanding-status";
import {
  claimsPill,
  shouldGenerateClaimsAfterSave,
  type ClaimsPill,
  type ClaimsRunStatus,
} from "@/lib/candidate-profile/claims-prompt";
import {
  useNotificationAction,
  useNotificationHold,
  useNotify,
} from "@/components/notifications/NotificationProvider";
import {
  claimsFailureReason,
  claimsRunMilestones,
  type ClaimsRunResult,
} from "@/lib/onboarding/milestones";
import type { ResumeAvailability } from "@/lib/candidate-profile/resume-availability";
import { evidenceEditorInput } from "@/lib/candidate-profile/evidence-editor-input";
import {
  deleteCandidateEvidence,
  saveCandidateEvidence,
  saveCandidateProfileCategory,
} from "./actions";
import {
  AI_EVIDENCE_GUIDANCE,
  EVIDENCE_KIND_OPTIONS,
  PROFILE_CATEGORY_OPTIONS,
  formatListInput,
  parseListInput,
  type ProfileCategoryOption,
} from "./form-helpers";

const claimsEnabled =
  process.env.NEXT_PUBLIC_CLAIM_INGESTION_ENABLED === "true";

type Props = {
  initialProfile: CandidateProfileInput;
  initialEvidence: CandidateEvidenceRecord[];
  hasPrimaryResume: boolean;
  uploadedPrimaryResumeId?: string;
  resumeAvailability?: ResumeAvailability;
  /** Server flag AUTO_CLAIMS_ENABLED; off keeps the manual claims flow. */
  autoClaimsEnabled?: boolean;
  /**
   * Server flag CAREER_UNDERSTANDING_ENABLED: the user's sources and which of
   * them are stored and ready. Absent keeps the banner as it was.
   */
  understanding?: {
    sources: UnderstandingSource[];
    rows: Record<string, UnderstandingRow>;
  };
};

type Notice = { type: "success" | "error"; message: string } | null;
type ProfileNotice = {
  categoryId: ProfileCategoryOption["id"];
  type: "success" | "error";
  message: string;
} | null;

const EMPTY_EVIDENCE: CandidateEvidenceInput = {
  kind: "achievement",
  title: "",
  context: "",
  actions: "",
  outcome: "",
  metrics: [],
  skills: [],
  links: [],
  confirmed: false,
  sortOrder: 0,
};

const STAGE_LABELS: Record<(typeof TARGET_COMPANY_STAGES)[number], string> = {
  pre_seed: "Pre-seed",
  seed: "Seed",
  series_a_b: "Series A-B",
  growth: "Growth",
  any: "Any stage",
};

const inputClass =
  "mt-2 w-full rounded-lg border border-accent/20 bg-background/55 px-3.5 py-3 text-sm text-foreground outline-hidden transition-[border-color,box-shadow,background-color] placeholder:text-muted-foreground/60 focus:border-accent/55 focus:ring-2 focus:ring-accent/15";

export default function ApplicationProfileEditor({
  initialProfile,
  initialEvidence,
  hasPrimaryResume,
  uploadedPrimaryResumeId,
  resumeAvailability,
  autoClaimsEnabled = false,
  understanding,
}: Props) {
  const router = useRouter();
  const autoClaims = claimsEnabled && autoClaimsEnabled;
  const notify = useNotify();
  const [profile, setProfile] = useState(initialProfile);
  const [savedProfile, setSavedProfile] = useState(initialProfile);
  const [evidence, setEvidence] = useState(initialEvidence);
  const [lastServerEvidence, setLastServerEvidence] = useState(initialEvidence);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [claimsIntentId, setClaimsIntentId] = useState<string | null>(null);
  // Refresh delivers authoritative revisions, including trigger-invalidated reviews.
  // Keep unsaved profile/editor state while replacing only saved evidence.
  if (lastServerEvidence !== initialEvidence) {
    setLastServerEvidence(initialEvidence);
    setEvidence(initialEvidence);
    if (reviewId && !initialEvidence.some(({ id }) => id === reviewId))
      setReviewId(null);
  }
  const [editor, setEditor] = useState<CandidateEvidenceInput | null>(null);
  const [profileNotice, setProfileNotice] = useState<ProfileNotice>(null);
  const [evidenceNotice, setEvidenceNotice] = useState<Notice>(null);
  const [profilePending, startProfileTransition] = useTransition();
  const [savingEvidence, startEvidenceTransition] = useTransition();
  const [deletingEvidence, setDeletingEvidence] = useState(false);
  const evidencePending = savingEvidence || deletingEvidence;
  const evidenceHeading = useRef<HTMLHeadingElement>(null);
  const evidenceSection = useRef<HTMLDetailsElement>(null);
  const [claimRuns, setClaimRuns] = useState<Record<string, ClaimsRunStatus>>(
    {},
  );
  const [bulkClaimRun, setBulkClaimRun] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [claimsMessage, setClaimsMessage] = useState<string>();
  /** Results of this page session, laid over what the server last reported. */
  const [understandingRows, setUnderstandingRows] = useState<
    Record<string, UnderstandingRow>
  >({});
  const [understandingRun, setUnderstandingRun] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [understandingMessage, setUnderstandingMessage] = useState<string>();
  const claimQueue = useRef<Promise<unknown>>(Promise.resolve());
  /** The newest claims run per project; an older one reports nothing. */
  const currentRuns = useRef(new Map<string, symbol>());
  const formOpen = Boolean(editor || reviewId);
  const profileDirty = useMemo(
    () => JSON.stringify(profile) !== JSON.stringify(savedProfile),
    [profile, savedProfile],
  );
  useNotificationHold(formOpen || profileDirty);

  /**
   * Every claim run on this page goes through one queue, so two runs for the
   * same source never overlap from this browser.
   */
  function enqueueClaimTask<T>(task: () => Promise<T>): Promise<T> {
    const result = claimQueue.current.then(task);
    claimQueue.current = result.catch(() => undefined);
    return result;
  }

  /**
   * Runs one project at a time; never blocks a save or opens a review.
   * `announced` means a notification already says the claims are starting.
   */
  function createClaims(
    records: CandidateEvidenceRecord[],
    { bulk = false, announced = false } = {},
  ) {
    const [first] = records;
    if (!autoClaims || !first) return;
    // One project gets its own result, with its name and claims.
    const summary = bulk && records.length > 1;
    if (!summary && !announced)
      notify({
        kind: "claims_started",
        evidenceId: first.id,
        title: first.title,
      });
    setClaimsMessage(undefined);
    const run = Symbol();
    const working: Record<string, ClaimsRunStatus> = {};
    for (const record of records) {
      currentRuns.current.set(record.id, run);
      working[record.id] = {
        state: "working",
        source: evidenceReviewSource(record),
      };
    }
    setClaimRuns((current) => ({ ...current, ...working }));
    if (bulk) setBulkClaimRun({ done: 0, total: records.length });
    void enqueueClaimTask(async () => {
      let stopped: string | undefined;
      const results: ClaimsRunResult[] = [];
      for (const [index, record] of records.entries()) {
        const { id, title } = record;
        const isCurrent = () => currentRuns.current.get(id) === run;
        // A replaced run is not started, so it costs nothing.
        if (isCurrent()) {
          let status: ClaimsRunStatus = { state: "failed" };
          let outcome: ClaimsRunResult | undefined;
          let code = stopped;
          let error: string | undefined;
          if (!stopped) {
            try {
              const result = await generateClaims({
                sourceKind: "evidence",
                sourceId: id,
              });
              if (result.ok) {
                status = {
                  state: "done",
                  approved: result.approved,
                  pending: result.pending,
                  replaced: result.replaced,
                  // Remembered so unchanged text is not generated again.
                  source: evidenceReviewSource(record),
                };
                outcome = { ...result, evidenceId: id, title };
              } else {
                code = result.code;
                error = result.error;
                // Later projects would fail the same way.
                if (
                  result.code === "CLAIMS_DAILY_LIMIT" ||
                  result.code === "CLAIMS_DISABLED" ||
                  result.code === "AUTH_REQUIRED"
                )
                  stopped = result.code;
              }
            } catch {
              error = "Could not create claims. Try again later.";
            }
          }
          // Replaced while it ran: its claims are for text that has changed.
          if (isCurrent()) {
            if (error) setClaimsMessage(error);
            results.push(
              outcome ?? {
                ok: false,
                evidenceId: id,
                title,
                reason: claimsFailureReason(code),
              },
            );
            setClaimRuns((current) => ({ ...current, [id]: status }));
            // The read depends on the text, not on how the claims run ended.
            if (!stopped) runUnderstanding([`evidence:${id}`]);
          }
        }
        if (bulk) setBulkClaimRun({ done: index + 1, total: records.length });
      }
      if (bulk) setBulkClaimRun(null);
      claimsRunMilestones(
        // A project can also change later in a bulk run.
        results.filter(
          ({ evidenceId }) => currentRuns.current.get(evidenceId) === run,
        ),
        summary,
      ).forEach(notify);
    });
  }

  /**
   * Reads sources one at a time on the claims queue, so a claims run and a
   * read never overlap. `userStarted` runs show progress and report a result;
   * automatic ones after a save stay quiet.
   */
  function runUnderstanding(keys: string[], { userStarted = false } = {}) {
    if (!understanding || !keys.length) return;
    if (userStarted) {
      setUnderstandingMessage(undefined);
      setUnderstandingRun({ done: 0, total: keys.length });
    }
    void enqueueClaimTask(async () => {
      let stopped: string | undefined;
      let failed = 0;
      for (const [index, key] of keys.entries()) {
        const [sourceKind, sourceId] = key.split(":");
        let row: UnderstandingRow | undefined;
        if (stopped) failed += 1;
        else {
          try {
            const result = await buildUnderstanding({ sourceKind, sourceId });
            if (result.ok)
              row = { status: "ready", sourceHash: result.sourceHash };
            else {
              failed += 1;
              if (userStarted) setUnderstandingMessage(result.error);
              // Later sources would fail the same way.
              if (
                result.code === "UNDERSTANDING_DAILY_LIMIT" ||
                result.code === "UNDERSTANDING_DISABLED" ||
                result.code === "AUTH_REQUIRED"
              )
                stopped = result.code;
              else {
                // Shown as failed only for the text the server last reported.
                const hash = understanding.sources.find(
                  (source) => source.key === key,
                )?.hash;
                if (hash) row = { status: "failed", sourceHash: hash };
              }
            }
          } catch {
            failed += 1;
            if (userStarted)
              setUnderstandingMessage(
                "Could not read your information. Try again later.",
              );
          }
        }
        if (row) {
          const stored = row;
          setUnderstandingRows((current) => ({ ...current, [key]: stored }));
        }
        if (userStarted)
          setUnderstandingRun({ done: index + 1, total: keys.length });
      }
      if (!userStarted) return;
      setUnderstandingRun(null);
      notify(
        failed
          ? {
              kind: "understanding_failed",
              failed,
              limitReached: stopped === "UNDERSTANDING_DAILY_LIMIT",
            }
          : { kind: "understanding_ready", sources: keys.length },
      );
    });
  }

  const understandingState = understanding && {
    progress: understandingProgress(understanding.sources, {
      ...understanding.rows,
      ...understandingRows,
    }),
    run: understandingRun,
    ...(understandingMessage && { message: understandingMessage }),
    onUpdate: (keys: string[]) => runUnderstanding(keys, { userStarted: true }),
  };

  /** Drops a project's run when it is deleted or is a draft again. */
  function cancelClaims(id: string) {
    currentRuns.current.delete(id);
    setClaimRuns(({ [id]: _cancelled, ...others }) => others);
  }

  /** The evidence library is collapsed by default. */
  function showProjects(id?: string) {
    if (!evidenceSection.current) return;
    evidenceSection.current.open = true;
    const target = id && document.getElementById(`project-${id}`);
    (target || evidenceSection.current).scrollIntoView?.({ block: "start" });
  }

  function openReview(id: string, claims: boolean) {
    setEvidenceNotice(null);
    setClaimsIntentId(claims ? id : null);
    setReviewId(id);
    showProjects(id);
  }

  useNotificationAction((target) => {
    if (target === "projects") return showProjects();
    if (target === "understanding")
      return understandingState?.onUpdate(
        understandingState.progress.pending.map(({ key }) => key),
      );
    const [command, id] = target.split(":");
    const item = evidence.find((entry) => entry.id === id);
    if (!item) return;
    if (command === "retry") return createClaims([item]);
    if (command !== "claims" && command !== "facts") return;
    if (command === "facts" && reviewId === item.id)
      return document
        .getElementById(`project-${item.id}`)
        ?.scrollIntoView({ block: "start" });
    if (formOpen || evidencePending) {
      // Opening another form here would discard what the user is editing.
      showProjects();
      setEvidenceNotice({
        type: "error",
        message: `Save or close the open form first. Then open “${item.title}” below.`,
      });
      return;
    }
    openReview(item.id, command === "claims");
  });

  useEffect(() => {
    if (window.location.hash === "#evidence" && evidenceSection.current)
      evidenceSection.current.open = true;
  }, []);

  const readiness = useMemo(
    () =>
      getApplicationProfileReadiness({
        profile,
        evidence: evidence.filter(
          (item) => readFactReview(item, item.factReview).length > 0,
        ),
        hasPrimaryResume,
      }),
    [evidence, hasPrimaryResume, profile],
  );

  const updateProfile = <Key extends keyof CandidateProfileInput>(
    key: Key,
    value: CandidateProfileInput[Key],
  ) => setProfile((current) => ({ ...current, [key]: value }));

  const submitProfile =
    (category: ProfileCategoryOption) => (event: React.FormEvent) => {
      event.preventDefault();
      setProfileNotice(null);
      startProfileTransition(async () => {
        const result = await saveCandidateProfileCategory(category.id, profile);
        if (result.ok) {
          // Other sections may still hold unsaved edits.
          setSavedProfile((current) => ({
            ...current,
            ...Object.fromEntries(
              category.fields.map((key) => [key, profile[key]]),
            ),
          }));
          notify({ kind: "profile_saved", section: category.label });
        } else
          setProfileNotice({
            categoryId: category.id,
            type: "error",
            message: result.error,
          });
      });
    };

  const submitEvidence = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editor || evidencePending) return;
    setEvidenceNotice(null);
    startEvidenceTransition(async () => {
      try {
        const result = await saveCandidateEvidence(editor);
        if (!result.ok) {
          setEvidenceNotice({ type: "error", message: result.error });
          return;
        }

        const saved = result.evidence;
        const previous = evidence.find(({ id }) => id === saved.id);
        const claimsStarting =
          autoClaims &&
          shouldGenerateClaimsAfterSave(previous, saved, claimRuns[saved.id]);
        const newlyConfirmed = saved.confirmed && !previous?.confirmed;
        const project = { evidenceId: saved.id, title: saved.title };
        notify(
          newlyConfirmed
            ? { kind: "project_confirmed", ...project, claimsStarting }
            : {
                kind: "project_saved",
                ...project,
                confirmed: saved.confirmed,
              },
        );
        if (claimsStarting)
          createClaims([saved], { announced: newlyConfirmed });
        else if (!saved.confirmed) cancelClaims(saved.id);
        setEvidence((items) =>
          items.some(({ id }) => id === saved.id)
            ? items.map((item) => (item.id === saved.id ? saved : item))
            : [...items, saved],
        );
        setEditor(null);
        if (!readFactReview(saved, saved.factReview).length) {
          setClaimsIntentId(null);
          setReviewId(saved.id);
        }
      } catch {
        setEvidenceNotice({
          type: "error",
          message: "Could not save this project. Try again.",
        });
      }
    });
  };

  function editEvidence(item: CandidateEvidenceRecord) {
    const input = evidenceEditorInput(item);
    setReviewId(null);
    setEvidenceNotice(null);
    setEditor(input);
  }

  function closeReview(id: string) {
    document.getElementById(`review-project-${id}`)?.focus();
    setReviewId(null);
  }

  const removeEvidence = async (item: CandidateEvidenceRecord) => {
    if (evidencePending || editor || reviewId) return;
    evidenceHeading.current?.focus();
    setDeletingEvidence(true);
    setEvidenceNotice(null);
    try {
      const result = await deleteCandidateEvidence(item.id);
      if (!result.ok) {
        setEvidenceNotice({ type: "error", message: result.error });
        return;
      }
      cancelClaims(item.id);
      setEvidence((items) => items.filter((entry) => entry.id !== item.id));
      notify({
        kind: "project_deleted",
        evidenceId: item.id,
        title: item.title,
      });
      router.refresh();
    } catch {
      setEvidenceNotice({
        type: "error",
        message: "Could not delete this evidence story. Try again.",
      });
    } finally {
      setDeletingEvidence(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="space-y-6">
        {autoClaims && (
          <AutoClaimsPrompt
            evidence={evidence}
            runs={claimRuns}
            disabled={evidencePending}
            run={bulkClaimRun}
            {...(claimsMessage && { message: claimsMessage })}
            {...(understandingState && { understanding: understandingState })}
            onCreateAll={(ids) =>
              createClaims(
                evidence.filter(({ id }) => ids.includes(id)),
                { bulk: true },
              )
            }
          />
        )}
        {autoClaims && <ClaimsExplainer auto />}
        <div className="space-y-3">
          <ProfileSection
            category={PROFILE_CATEGORY_OPTIONS[0]}
            title="What are you responsible for now?"
            description="This anchors answers in your actual level, scope, and day-to-day ownership."
            defaultOpen
            pending={profilePending}
            notice={
              profileNotice?.categoryId === "current_work"
                ? profileNotice
                : null
            }
            onSubmit={submitProfile(PROFILE_CATEGORY_OPTIONS[0])}
          >
            <TextField
              id="current-role"
              label="Current role"
              value={profile.currentRole}
              maxLength={PROFILE_TEXT_LIMITS.currentRole}
              guide={FIELD_GUIDANCE.currentRole}
              placeholder="Platform Engineer"
              onChange={(value) => updateProfile("currentRole", value)}
            />
            <TextAreaField
              id="current-responsibilities"
              label="Current responsibilities"
              value={profile.currentResponsibilities}
              maxLength={PROFILE_TEXT_LIMITS.currentResponsibilities}
              guide={FIELD_GUIDANCE.currentResponsibilities}
              rows={5}
              placeholder="Describe what you own, who you work with, and the systems or outcomes you are accountable for."
              onChange={(value) =>
                updateProfile("currentResponsibilities", value)
              }
            />
          </ProfileSection>

          <ProfileSection
            category={PROFILE_CATEGORY_OPTIONS[1]}
            title="Where do you want to go next?"
            description="Targeting data helps the generator emphasize relevant evidence without inventing fit."
            pending={profilePending}
            notice={
              profileNotice?.categoryId === "direction" ? profileNotice : null
            }
            onSubmit={submitProfile(PROFILE_CATEGORY_OPTIONS[1])}
          >
            <div className="grid gap-5 md:grid-cols-2">
              <ListField
                id="target-roles"
                label="Target roles"
                hint="One per line or comma-separated"
                value={profile.targetRoles}
                maxItems={10}
                placeholder={"Founding Engineer\nPlatform Engineer"}
                onChange={(value) => updateProfile("targetRoles", value)}
              />
              <ListField
                id="target-industries"
                label="Target industries"
                hint="Up to 10"
                value={profile.targetIndustries}
                maxItems={10}
                placeholder={"Developer tools\nAI infrastructure"}
                onChange={(value) => updateProfile("targetIndustries", value)}
              />
            </div>
            <fieldset>
              <legend className="text-sm font-semibold text-white">
                Target company stages
              </legend>
              <div className="mt-3 flex flex-wrap gap-2">
                {TARGET_COMPANY_STAGES.map((stage) => {
                  const checked = profile.targetCompanyStages.includes(stage);
                  return (
                    <label
                      key={stage}
                      className={`cursor-pointer rounded-full border px-3.5 py-2 text-sm transition ${
                        checked
                          ? "border-accent/40 bg-accent/18 text-white"
                          : "border-accent/13 bg-background/38 text-muted-foreground hover:border-accent/26"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        onChange={() =>
                          updateProfile(
                            "targetCompanyStages",
                            checked
                              ? profile.targetCompanyStages.filter(
                                  (value) => value !== stage,
                                )
                              : [...profile.targetCompanyStages, stage],
                          )
                        }
                      />
                      {STAGE_LABELS[stage]}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <TextAreaField
              id="startup-motivation"
              label="Why startups and early-stage companies?"
              value={profile.startupMotivation}
              maxLength={PROFILE_TEXT_LIMITS.startupMotivation}
              guide={FIELD_GUIDANCE.startupMotivation}
              rows={4}
              placeholder="Explain what genuinely attracts you to the pace, ownership, customer proximity, or stage."
              onChange={(value) => updateProfile("startupMotivation", value)}
            />
            <TextAreaField
              id="career-goals"
              label="Career goals"
              value={profile.careerGoals}
              maxLength={PROFILE_TEXT_LIMITS.careerGoals}
              rows={4}
              placeholder="What do you want to learn, own, or become known for?"
              onChange={(value) => updateProfile("careerGoals", value)}
            />
          </ProfileSection>

          <ProfileSection
            category={PROFILE_CATEGORY_OPTIONS[2]}
            title="Where can a reviewer verify your work?"
            description="Leave any field blank if it does not apply. Only links you enter can be used."
            pending={profilePending}
            notice={
              profileNotice?.categoryId === "proof_links" ? profileNotice : null
            }
            onSubmit={submitProfile(PROFILE_CATEGORY_OPTIONS[2])}
          >
            <div className="grid gap-5 md:grid-cols-3">
              <TextField
                id="github-url"
                type="url"
                label="GitHub"
                value={profile.githubUrl}
                maxLength={MAX_EVIDENCE_URL}
                placeholder="https://github.com/..."
                onChange={(value) => updateProfile("githubUrl", value)}
              />
              <TextField
                id="linkedin-url"
                type="url"
                label="LinkedIn"
                value={profile.linkedinUrl}
                maxLength={MAX_EVIDENCE_URL}
                placeholder="https://linkedin.com/in/..."
                onChange={(value) => updateProfile("linkedinUrl", value)}
              />
              <TextField
                id="portfolio-url"
                type="url"
                label="Portfolio"
                value={profile.portfolioUrl}
                maxLength={MAX_EVIDENCE_URL}
                placeholder="https://..."
                onChange={(value) => updateProfile("portfolioUrl", value)}
              />
            </div>
          </ProfileSection>

          <ProfileSection
            category={PROFILE_CATEGORY_OPTIONS[3]}
            title="Practical application details"
            description="These fields prevent generic or incorrect answers to common application questions."
            pending={profilePending}
            notice={
              profileNotice?.categoryId === "logistics" ? profileNotice : null
            }
            onSubmit={submitProfile(PROFILE_CATEGORY_OPTIONS[3])}
          >
            <div className="grid gap-5 md:grid-cols-2">
              <TextField
                id="location"
                label="Location"
                value={profile.location}
                maxLength={160}
                placeholder="New York, NY"
                onChange={(value) => updateProfile("location", value)}
              />
              <div>
                <label
                  htmlFor="relocation-preference"
                  className="text-sm font-semibold text-white"
                >
                  Open to relocation?
                </label>
                <select
                  id="relocation-preference"
                  value={profile.relocationPreference}
                  onChange={(event) =>
                    updateProfile(
                      "relocationPreference",
                      event.target
                        .value as CandidateProfileInput["relocationPreference"],
                    )
                  }
                  className={inputClass}
                >
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                  <option value="open">Open / depends on the role</option>
                </select>
              </div>
              <TextAreaField
                id="work-authorization"
                label="Work authorization"
                value={profile.workAuthorization}
                maxLength={500}
                rows={3}
                placeholder="State only what is accurate for your target locations."
                onChange={(value) => updateProfile("workAuthorization", value)}
              />
              <TextAreaField
                id="availability"
                label="Availability"
                value={profile.availability}
                maxLength={500}
                rows={3}
                placeholder="For example: available after four weeks' notice."
                onChange={(value) => updateProfile("availability", value)}
              />
            </div>
          </ProfileSection>

          <ProfileSection
            category={PROFILE_CATEGORY_OPTIONS[4]}
            title="What should never be claimed?"
            description="Add topics, credentials, metrics, or responsibilities the generator must not imply."
            pending={profilePending}
            notice={
              profileNotice?.categoryId === "boundaries" ? profileNotice : null
            }
            onSubmit={submitProfile(PROFILE_CATEGORY_OPTIONS[4])}
          >
            <ListField
              id="excluded-claims"
              label="Excluded claims or topics"
              hint="One per line; up to 20"
              guide={FIELD_GUIDANCE.excludedClaims}
              value={profile.excludedClaims}
              maxItems={EXCLUDED_CLAIMS_LIMITS.items}
              placeholder={"People management\nFundraising experience"}
              onChange={(value) => updateProfile("excludedClaims", value)}
            />
          </ProfileSection>
        </div>

        {claimsEnabled && !autoClaims && (
          <ClaimsPrompt
            evidence={evidence}
            disabled={formOpen || evidencePending}
            onCreate={(id) => openReview(id, true)}
          />
        )}

        {claimsEnabled && !autoClaims && <ClaimsExplainer auto={false} />}

        <details
          id="evidence"
          ref={evidenceSection}
          data-dashboard-surface="panel"
          className="group scroll-mt-6 rounded-xl border border-border/70 bg-card/75 shadow-[0_18px_55px_rgba(2,4,3,0.16)] backdrop-blur-xl transition-colors open:border-primary/25 open:bg-card"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-5 marker:content-none sm:px-6 [&::-webkit-details-marker]:hidden">
            <span>
              <span className="block text-base font-semibold text-foreground">
                Evidence library
              </span>
              <span className="mt-1 block text-sm leading-6 text-muted-foreground">
                Projects, achievements, leadership, AI usage, and production
                stories that support your claims.
              </span>
            </span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-background/35 text-muted-foreground transition group-open:rotate-180 group-open:border-accent/30 group-open:text-accent">
              <ChevronDown className="h-4 w-4" aria-hidden={true} />
            </span>
          </summary>

          <div className="border-t border-border/65 px-5 py-6 sm:px-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2
                  ref={evidenceHeading}
                  tabIndex={-1}
                  className="text-2xl font-semibold text-foreground"
                >
                  Build claims from proof, not keywords
                </h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                  Capture the challenge, your actions, and the outcome. Confirm
                  a story only when every claim is accurate and defensible.
                </p>
              </div>
              <button
                type="button"
                data-tour="projects"
                disabled={formOpen || evidencePending || evidence.length >= 25}
                onClick={() =>
                  setEditor({ ...EMPTY_EVIDENCE, sortOrder: evidence.length })
                }
                className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-primary/25 bg-primary/10 px-4 py-2.5 text-sm font-semibold text-foreground transition hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Plus className="h-4 w-4" aria-hidden={true} />
                Add evidence
              </button>
            </div>

            <div className="mt-5">
              <NoticeMessage notice={evidenceNotice} />
            </div>

            {uploadedPrimaryResumeId && (
              <ResumeFactReview
                key={uploadedPrimaryResumeId}
                resumeId={uploadedPrimaryResumeId}
                {...(resumeAvailability && {
                  availability: resumeAvailability,
                })}
                autoClaims={autoClaims}
                enqueueClaimTask={(task) =>
                  // The only task this review queues is a résumé claims run.
                  enqueueClaimTask(task).finally(() =>
                    runUnderstanding([`resume:${uploadedPrimaryResumeId}`]),
                  )
                }
              />
            )}

            {editor && (
              <EvidenceEditor
                key={editor.id ?? "new"}
                value={editor}
                pending={evidencePending}
                onChange={setEditor}
                onCancel={() => setEditor(null)}
                onSubmit={submitEvidence}
              />
            )}

            <div className="mt-6 grid gap-3">
              {evidence.length === 0 ? (
                <div className="rounded-lg border border-dashed border-accent/22 bg-background/32 p-6">
                  <p className="font-semibold text-white">No evidence yet.</p>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Start with a measurable achievement or your most difficult
                    technical project. Review specific actions and outcomes to
                    make them available for application answers.
                  </p>
                </div>
              ) : (
                evidence.map((item) => {
                  const option = EVIDENCE_KIND_OPTIONS.find(
                    (entry) => entry.value === item.kind,
                  );
                  return (
                    <article
                      key={item.id}
                      id={`project-${item.id}`}
                      data-dashboard-surface="inset"
                      className="rounded-lg border border-accent/13 bg-background/42 p-4"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <button
                          type="button"
                          disabled={evidencePending || formOpen}
                          onClick={() => editEvidence(item)}
                          className="min-w-0 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs uppercase tracking-[0.14em] text-accent">
                              {option?.label ?? item.kind}
                            </span>
                            <EvidenceStatus
                              count={
                                readFactReview(item, item.factReview).length
                              }
                            />
                          </div>
                          <h3 className="mt-2 text-base font-semibold text-white">
                            {item.title}
                          </h3>
                          <p className="mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground">
                            {item.outcome || item.actions}
                          </p>
                        </button>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={evidencePending || formOpen}
                            onClick={() => editEvidence(item)}
                            className="rounded-lg border border-accent/14 px-3 py-2 text-xs font-semibold text-white hover:bg-accent/10"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            id={`review-project-${item.id}`}
                            aria-expanded={reviewId === item.id}
                            disabled={
                              evidencePending ||
                              Boolean(editor) ||
                              Boolean(reviewId && reviewId !== item.id)
                            }
                            onClick={() => {
                              setEvidenceNotice(null);
                              setClaimsIntentId(null);
                              setReviewId(item.id);
                            }}
                            className="rounded-lg border border-accent/25 px-3 py-2 text-xs font-semibold text-accent disabled:opacity-50"
                          >
                            Review facts
                          </button>
                          <DeleteConfirmation
                            kind="evidence"
                            name={item.title}
                            disabled={evidencePending || formOpen}
                            onConfirm={() => removeEvidence(item)}
                          />
                        </div>
                      </div>
                      {claimsEnabled && (
                        <ClaimsPillRow
                          pill={claimsPill(item, claimRuns[item.id])}
                          title={item.title}
                          disabled={formOpen || evidencePending}
                          onView={() => openReview(item.id, true)}
                          onCreate={() =>
                            autoClaims
                              ? createClaims([item])
                              : openReview(item.id, true)
                          }
                        />
                      )}
                      {reviewId === item.id ? (
                        <FactReview
                          key={`${item.id}:${item.updatedAt}`}
                          evidence={item}
                          initialClaimsOpen={claimsIntentId === item.id}
                          autoClaims={autoClaims}
                          enqueueClaimTask={enqueueClaimTask}
                          onClose={() => closeReview(item.id)}
                          onEdit={() => editEvidence(item)}
                          onReload={() => router.refresh()}
                          onSaved={(saved) => {
                            // The review just confirmed this project.
                            if (!item.confirmed && saved.confirmed) {
                              notify({
                                kind: "project_confirmed",
                                evidenceId: saved.id,
                                title: saved.title,
                                claimsStarting: autoClaims,
                              });
                              createClaims([saved], { announced: true });
                            }
                            setEvidence((current) =>
                              current.map((entry) =>
                                entry.id === saved.id ? saved : entry,
                              ),
                            );
                            const count = readFactReview(
                              saved,
                              saved.factReview,
                            ).length;
                            closeReview(saved.id);
                            setEvidenceNotice({
                              type: "success",
                              message: count
                                ? `${count} ${count === 1 ? "fact" : "facts"} confirmed and available for matching.`
                                : "Reviewed facts withdrawn.",
                            });
                          }}
                        />
                      ) : null}
                    </article>
                  );
                })
              )}
            </div>
          </div>
        </details>
      </div>

      <aside className="lg:sticky lg:top-6 lg:h-fit">
        <div
          data-dashboard-surface="panel"
          className="rounded-xl border border-accent/18 bg-background/58 p-5 shadow-[0_24px_70px_rgba(2,4,3,0.3)] backdrop-blur-2xl"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.18em] text-accent">
                Application readiness
              </p>
              <p className="mt-2 text-4xl font-bold text-white">
                {readiness.completionPercent}%
              </p>
            </div>
            {readiness.ready ? (
              <CheckCircle2
                className="h-6 w-6 text-accent"
                aria-label="Ready"
              />
            ) : (
              <CircleAlert
                className="h-6 w-6 text-amber-200"
                aria-label="Not ready"
              />
            )}
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/8">
            <div
              className="h-full rounded-full bg-accent/78 transition-[width]"
              style={{ width: `${readiness.completionPercent}%` }}
            />
          </div>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            {readiness.ready
              ? "Your profile meets the minimum evidence threshold for grounded application answers."
              : "Complete the essentials before generating application answers."}
          </p>

          {readiness.missingRequired.length > 0 && (
            <ReadinessList
              title="Required"
              items={readiness.missingRequired}
              tone="required"
            />
          )}
          {readiness.recommendedNext.length > 0 && (
            <ReadinessList
              title="Strengthen next"
              items={readiness.recommendedNext}
              tone="recommended"
            />
          )}

          <div className="mt-5 rounded-lg border border-accent/12 bg-accent/7 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-accent" />
              Grounding contract
            </div>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Aletheia may select and rephrase confirmed facts. It must not
              create metrics, employers, projects, or experience you did not
              provide.
            </p>
          </div>

          <a
            href="#evidence"
            className="mt-4 flex items-center justify-between text-sm font-semibold text-accent hover:text-white"
          >
            Review evidence
            <ChevronRight className="h-4 w-4" aria-hidden={true} />
          </a>
        </div>
      </aside>
    </div>
  );
}

function ProfileSection({
  category,
  title,
  description,
  defaultOpen = false,
  pending,
  notice,
  onSubmit,
  children,
}: {
  category: ProfileCategoryOption;
  title: string;
  description: string;
  defaultOpen?: boolean;
  pending: boolean;
  notice: Notice;
  onSubmit: (_event: React.FormEvent) => void;
  children: React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <details
      id={`candidate-${category.id}`}
      open={isOpen}
      onToggle={(event) => setIsOpen(event.currentTarget.open)}
      data-dashboard-surface="panel"
      className="group scroll-mt-6 rounded-xl border border-border/70 bg-card/75 shadow-[0_18px_55px_rgba(2,4,3,0.16)] backdrop-blur-xl transition-colors open:border-primary/25 open:bg-card"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-5 marker:content-none sm:px-6 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block text-base font-semibold text-foreground">
            {category.label}
          </span>
          <span className="mt-1 block text-sm leading-6 text-muted-foreground">
            {category.description}
          </span>
        </span>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-background/35 text-muted-foreground transition group-open:rotate-180 group-open:border-accent/30 group-open:text-accent">
          <ChevronDown className="h-4 w-4" aria-hidden={true} />
        </span>
      </summary>

      <form
        onSubmit={onSubmit}
        className="border-t border-border/65 px-5 py-6 sm:px-6"
      >
        <h3 className="text-xl font-semibold text-foreground">{title}</h3>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          {description}
        </p>
        <div className="mt-6 space-y-5">{children}</div>
        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border/60 pt-5">
          <button
            type="submit"
            disabled={pending}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55"
          >
            <Save className="h-4 w-4" aria-hidden={true} />
            {pending ? "Saving…" : category.saveLabel}
          </button>
          <NoticeMessage notice={notice} />
        </div>
      </form>
    </details>
  );
}

function TextField({
  id,
  label,
  value,
  placeholder,
  maxLength,
  type = "text",
  guide,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  maxLength: number;
  type?: "text" | "url";
  guide?: FieldGuide;
  onChange: (_value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-white">
        {label}
      </label>
      {guide && <FieldHelp id={id} guide={guide} />}
      <input
        id={id}
        type={type}
        aria-describedby={
          guide ? `${helpIds(id).help} ${helpIds(id).counter}` : undefined
        }
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className={inputClass}
      />
      {guide && <FieldCounter id={id} value={value} limit={guide.limit} />}
    </div>
  );
}

function TextAreaField({
  id,
  label,
  value,
  placeholder,
  hint,
  maxLength,
  rows,
  guide,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder: string | undefined;
  hint?: string | undefined;
  maxLength: number;
  rows: number;
  guide?: FieldGuide;
  onChange: (_value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-white">
        {label}
      </label>
      {guide && <FieldHelp id={id} guide={guide} />}
      <textarea
        id={id}
        value={value}
        maxLength={maxLength}
        rows={rows}
        placeholder={placeholder}
        aria-describedby={[
          guide && helpIds(id).help,
          hint && `${id}-hint`,
          helpIds(id).counter,
        ]
          .filter(Boolean)
          .join(" ")}
        onChange={(event) => onChange(event.target.value)}
        className={`${inputClass} resize-y leading-6`}
      />
      <FieldCounter id={id} value={value} limit={{ max: maxLength }} />
      {hint && (
        <p
          id={`${id}-hint`}
          className="mt-1 text-xs leading-5 text-muted-foreground"
        >
          {hint}
        </p>
      )}
    </div>
  );
}

function ListField({
  id,
  label,
  hint,
  value,
  maxItems,
  placeholder,
  guide,
  onChange,
}: {
  id: string;
  label: string;
  guide?: FieldGuide;
  hint: string;
  value: string[];
  maxItems: number;
  placeholder: string;
  onChange: (_value: string[]) => void;
}) {
  const [draft, setDraft] = useState(formatListInput(value));

  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <label htmlFor={id} className="text-sm font-semibold text-white">
          {label}
        </label>
        {!guide && (
          <span className="text-[11px] text-muted-foreground">{hint}</span>
        )}
      </div>
      {guide && <FieldHelp id={id} guide={guide} />}
      <textarea
        id={id}
        aria-describedby={
          guide ? `${helpIds(id).help} ${helpIds(id).counter}` : undefined
        }
        value={draft}
        rows={3}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value);
          onChange(parseListInput(event.target.value, maxItems));
        }}
        className={`${inputClass} resize-y leading-6`}
      />
      {guide && <FieldCounter id={id} value={draft} limit={guide.limit} />}
    </div>
  );
}

function EvidenceEditor({
  value,
  pending,
  onChange,
  onCancel,
  onSubmit,
}: {
  value: CandidateEvidenceInput;
  pending: boolean;
  onChange: (_value: CandidateEvidenceInput) => void;
  onCancel: () => void;
  onSubmit: (_event: React.FormEvent) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const aiGuidance = value.kind === "ai_usage" ? AI_EVIDENCE_GUIDANCE : null;
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>("#evidence-title")?.focus();
  }, []);
  const update = <Key extends keyof CandidateEvidenceInput>(
    key: Key,
    next: CandidateEvidenceInput[Key],
  ) => onChange({ ...value, [key]: next });

  return (
    <form
      ref={form}
      onSubmit={onSubmit}
      data-dashboard-surface="inset"
      className="mt-6 rounded-xl border border-accent/22 bg-background/55 p-5"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-white">
            {value.id ? "Edit evidence story" : "New evidence story"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Specific actions and verifiable outcomes are more useful than a
            polished summary.
          </p>
        </div>
        <button
          type="button"
          aria-label="Close evidence editor"
          disabled={pending}
          onClick={onCancel}
          className="rounded-lg border border-accent/12 p-2 text-muted-foreground hover:bg-accent/10"
        >
          <X className="h-4 w-4" aria-hidden={true} />
        </button>
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <div>
          <label
            htmlFor="evidence-kind"
            className="text-sm font-semibold text-white"
          >
            Evidence type
          </label>
          <select
            id="evidence-kind"
            aria-describedby="evidence-kind-hint"
            value={value.kind}
            onChange={(event) =>
              update(
                "kind",
                event.target.value as CandidateEvidenceInput["kind"],
              )
            }
            className={inputClass}
          >
            {EVIDENCE_KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p
            id="evidence-kind-hint"
            className="mt-2 text-xs leading-5 text-muted-foreground"
          >
            {
              EVIDENCE_KIND_OPTIONS.find(
                (option) => option.value === value.kind,
              )?.prompt
            }
          </p>
        </div>
        <TextField
          id="evidence-title"
          label="Short title"
          value={value.title}
          maxLength={MAX_EVIDENCE_TITLE}
          guide={FIELD_GUIDANCE.title}
          placeholder={
            aiGuidance
              ? "Regression testing with AI"
              : "Reduced release time from hours to minutes"
          }
          onChange={(next) => update("title", next)}
        />
      </div>

      {aiGuidance && (
        <details className="mt-4 text-xs leading-5 text-muted-foreground">
          <summary className="w-fit cursor-pointer font-semibold text-accent">
            See a fictional example
          </summary>
          <p className="mt-2 max-w-prose">{aiGuidance.example}</p>
        </details>
      )}

      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        Short, specific entries work best. Each field becomes facts and claims
        Aletheia can cite. Nothing is used unless it comes from what you enter
        here.
      </p>
      <div className="mt-5 grid gap-5">
        <TextAreaField
          id="evidence-context"
          label={aiGuidance ? "AI tool and workflow" : "Challenge and context"}
          hint={aiGuidance?.context}
          value={value.context}
          maxLength={MAX_FACT_EXCERPT}
          guide={FIELD_GUIDANCE.context}
          rows={3}
          placeholder={
            aiGuidance
              ? undefined
              : "What was difficult, constrained, unclear, or at risk?"
          }
          onChange={(next) => update("context", next)}
        />
        <TextAreaField
          id="evidence-actions"
          label={
            aiGuidance ? "What you did and checked" : "What you personally did"
          }
          hint={aiGuidance?.actions}
          value={value.actions}
          maxLength={MAX_FACT_EXCERPT}
          guide={FIELD_GUIDANCE.actions}
          rows={5}
          placeholder={
            aiGuidance
              ? undefined
              : "Describe your decisions, implementation, collaboration, and verification."
          }
          onChange={(next) => update("actions", next)}
        />
        <TextAreaField
          id="evidence-outcome"
          label="Outcome"
          hint={aiGuidance?.outcome}
          value={value.outcome}
          maxLength={MAX_FACT_EXCERPT}
          guide={FIELD_GUIDANCE.outcome}
          rows={3}
          placeholder={
            aiGuidance
              ? undefined
              : "What changed for users, the system, or the business?"
          }
          onChange={(next) => update("outcome", next)}
        />
        <div className="grid gap-5 md:grid-cols-3">
          <ListField
            id="evidence-metrics"
            label="Metrics"
            hint="Up to 8"
            guide={FIELD_GUIDANCE.metrics}
            value={value.metrics}
            maxItems={EVIDENCE_LIST_LIMITS.metrics.items}
            placeholder={"Only verified numbers\nHours to minutes"}
            onChange={(next) => update("metrics", next)}
          />
          <ListField
            id="evidence-skills"
            label="Skills and tools"
            hint="Up to 20"
            guide={FIELD_GUIDANCE.skills}
            value={value.skills}
            maxItems={EVIDENCE_LIST_LIMITS.skills.items}
            placeholder={"System design\nCI/CD"}
            onChange={(next) => update("skills", next)}
          />
          <ListField
            id="evidence-links"
            label="Proof links"
            hint="Up to 5"
            guide={FIELD_GUIDANCE.links}
            value={value.links}
            maxItems={EVIDENCE_LIST_LIMITS.links.items}
            placeholder="https://github.com/..."
            onChange={(next) => update("links", next)}
          />
        </div>
      </div>

      <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-accent/14 bg-accent/7 p-4">
        <input
          type="checkbox"
          checked={value.confirmed}
          onChange={(event) => update("confirmed", event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[#285D49]"
        />
        <span>
          <span className="block text-sm font-semibold text-white">
            Confirm this evidence is accurate
          </span>
          <span className="mt-1 block text-xs leading-5 text-muted-foreground">
            Confirm the project details are accurate. You can also confirm the
            project when you approve its individual facts.
          </span>
        </span>
      </label>

      <div className="mt-5 flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition-[background-color,opacity] hover:bg-[#367960] disabled:opacity-55"
        >
          <Save className="h-4 w-4" aria-hidden={true} />
          {pending ? "Saving…" : "Save evidence"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded-lg border border-accent/16 px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent/10"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function ClaimsPillRow({
  pill,
  title,
  disabled,
  onView,
  onCreate,
}: {
  pill: ClaimsPill | null;
  title: string;
  disabled: boolean;
  onView: () => void;
  onCreate: () => void;
}) {
  if (!pill) return null;
  const shape =
    "mt-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium";
  const working = pill.state === "working";
  // One button in every state, so starting a run never drops keyboard focus.
  return (
    <button
      type="button"
      disabled={disabled && !working}
      aria-disabled={working}
      onClick={
        working ? undefined : pill.state === "create" ? onCreate : onView
      }
      className={`${shape} transition-colors hover:bg-accent/15 disabled:cursor-not-allowed disabled:opacity-50 ${
        working
          ? "cursor-default border-accent/20 text-muted-foreground"
          : pill.state === "view"
            ? "border-accent/30 bg-accent/10 text-accent"
            : "border-amber-200/25 bg-amber-200/8 text-amber-100"
      }`}
    >
      {pill.label}
      {!working && (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-semibold">{pill.action}</span>
        </>
      )}
      <span className="sr-only"> for {title}</span>
    </button>
  );
}

function EvidenceStatus({ count }: { count: number }) {
  return count ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
      <CheckCircle2 className="h-3 w-3" aria-hidden={true} />
      {count} {count === 1 ? "fact" : "facts"} confirmed
    </span>
  ) : (
    <span className="rounded-full border border-amber-200/20 bg-amber-200/8 px-2 py-0.5 text-[11px] text-amber-100">
      Review needed
    </span>
  );
}

function NoticeMessage({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <p
      role={notice.type === "error" ? "alert" : "status"}
      className={`text-sm ${
        notice.type === "error" ? "text-rose-200" : "text-accent"
      }`}
    >
      {notice.message}
    </p>
  );
}

function ReadinessList({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[];
  tone: "required" | "recommended";
}) {
  return (
    <div className="mt-5">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
        {title}
      </p>
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li
            key={item}
            className="flex items-start gap-2 text-xs leading-5 text-muted-foreground"
          >
            <span
              className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                tone === "required" ? "bg-amber-200" : "bg-accent/65"
              }`}
            />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
