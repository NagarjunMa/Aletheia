import {
  LINKEDIN_BASIC_CONNECTION_MAX_CHARACTERS,
  LINKEDIN_CONNECTION_MAX_CHARACTERS,
} from "@/lib/ai/output-constraints";
import {
  MAX_APPROVED_CLAIMS_PER_SOURCE,
  MAX_SHORT_STATEMENT,
} from "@/lib/candidate-profile/claims";
import {
  MAX_FACT_EXCERPT,
  readFactReview,
} from "@/lib/candidate-profile/fact-review";
import type { CandidateEvidenceRecord } from "@/lib/candidate-profile/service";
import {
  EVIDENCE_LIST_LIMITS,
  MAX_EVIDENCE_TITLE,
  MIN_EVIDENCE_ACTIONS,
} from "@/lib/candidate-profile/schema";
import { MAX_RESUME_BYTES } from "@/lib/resumes/contracts";

/** The extension's job post box for LinkedIn notes; a test keeps the two equal. */
export const LINKEDIN_JOB_POST_MAX_CHARACTERS = 2000;
/** The readiness rule asks for at least two evidence stories. */
const PROJECTS_NEEDED = 2;

export const RESUME_LIMIT_TEXT = `PDF or TXT, up to ${MAX_RESUME_BYTES / 1024 / 1024} MB`;

/** `off` means claim ingestion is switched off, so no claims step exists. */
export type ClaimsMode = "off" | "manual" | "auto";

export type GettingStartedInput = {
  hasPrimaryResume: boolean;
  confirmedProjects: number;
  projectsWithClaims: number;
  claims: ClaimsMode;
  extensionSeen: boolean;
  generatedDrafts: number;
};

export type GettingStartedStep = {
  id: "resume" | "project" | "claims" | "extension" | "first_note";
  title: string;
  why: string;
  detail: string[];
  status: "done" | "current" | "todo";
  href: string;
  actionLabel: string;
};

export const CLAIMS_HOW: Record<Exclude<ClaimsMode, "off">, string> = {
  auto: "Created automatically when you confirm a project; you can edit or delete any claim.",
  manual: "Open a project and choose Suggest claims, then approve.",
};
export const CLAIMS_LIMITS_TEXT = `Up to ${MAX_APPROVED_CLAIMS_PER_SOURCE} claims per project. A short version of up to ${MAX_SHORT_STATEMENT} characters helps fit ${LINKEDIN_BASIC_CONNECTION_MAX_CHARACTERS}-character notes.`;

export function gettingStartedSteps(input: GettingStartedInput) {
  const confirmed = input.confirmedProjects;
  const partial =
    confirmed > 0 && confirmed < PROJECTS_NEEDED
      ? ` (${confirmed} of ${PROJECTS_NEEDED})`
      : "";
  const drafts: (Omit<GettingStartedStep, "status"> & { done: boolean })[] = [
    {
      id: "resume",
      title: "Upload your résumé",
      why: "Gives Aletheia your background so drafts are grounded in real experience.",
      detail: [`${RESUME_LIMIT_TEXT}.`, "You choose which lines become facts."],
      done: input.hasPrimaryResume,
      href: "/profile",
      actionLabel: "Add a résumé",
    },
    {
      id: "project",
      title: `Add two projects${partial}`,
      why: "Projects are the specific work your notes will cite.",
      detail: [
        `Short title, up to ${MAX_EVIDENCE_TITLE} characters.`,
        `What you personally did, ${MIN_EVIDENCE_ACTIONS} to ${MAX_FACT_EXCERPT} characters. Context and outcome are optional, up to ${MAX_FACT_EXCERPT} each.`,
        `Up to ${EVIDENCE_LIST_LIMITS.metrics.items} metrics, ${EVIDENCE_LIST_LIMITS.skills.items} skills and ${EVIDENCE_LIST_LIMITS.links.items} proof links.`,
        "Confirm each project and review its facts.",
      ],
      done: confirmed >= PROJECTS_NEEDED,
      href: "#evidence",
      actionLabel: "Open projects",
    },
    ...(input.claims === "off"
      ? []
      : [
          {
            id: "claims" as const,
            title: "Get claims for your projects",
            why: "Claims are single facts in your own words. Notes only use facts you have approved.",
            detail: [CLAIMS_HOW[input.claims], CLAIMS_LIMITS_TEXT],
            done: confirmed >= PROJECTS_NEEDED && input.projectsWithClaims >= 1,
            href: "#evidence",
            actionLabel: "See your claims",
          },
        ]),
    {
      id: "extension",
      title: "Install the extension",
      why: "The extension reads the LinkedIn profile you're viewing and fills the note.",
      detail: [
        "Add it from the Chrome Web Store.",
        "Sign in with this account.",
      ],
      done: input.extensionSeen,
      href: "/install",
      actionLabel: "Open the install guide",
    },
    {
      id: "first_note",
      title: "Generate your first note",
      why: "This is where your projects turn into a message you can send.",
      detail: [
        "Open a LinkedIn profile, then the extension.",
        `Pick ${LINKEDIN_BASIC_CONNECTION_MAX_CHARACTERS} or ${LINKEDIN_CONNECTION_MAX_CHARACTERS} characters.`,
        `Paste the job post, up to ${LINKEDIN_JOB_POST_MAX_CHARACTERS.toLocaleString("en-US")} characters, then Generate.`,
      ],
      done: input.generatedDrafts >= 1,
      href: "https://www.linkedin.com/",
      actionLabel: "Open LinkedIn",
    },
  ];
  const current = drafts.findIndex(({ done }) => !done);
  const steps: GettingStartedStep[] = drafts.map(
    ({ done, ...step }, index) => ({
      ...step,
      status: done ? "done" : index === current ? "current" : "todo",
    }),
  );
  const completed = drafts.filter(({ done }) => done).length;
  return {
    steps,
    completed,
    total: steps.length,
    allDone: completed === steps.length,
  };
}

/**
 * Checklist input from the dashboard's existing data. Activity covers 30 days,
 * and any successful generation also proves the extension or app was used.
 */
export function gettingStartedInput(data: {
  hasPrimaryResume: boolean;
  evidence: readonly CandidateEvidenceRecord[];
  claims: ClaimsMode;
  savedDrafts: number;
  successfulRequests: number;
}): GettingStartedInput {
  // Same rule as profile readiness: confirmed, with at least one reviewed fact.
  const confirmed = data.evidence.filter(
    (item) =>
      item.confirmed && readFactReview(item, item.factReview).length > 0,
  );
  const drafts = Math.max(data.savedDrafts, data.successfulRequests);
  return {
    hasPrimaryResume: data.hasPrimaryResume,
    confirmedProjects: confirmed.length,
    projectsWithClaims: confirmed.filter((item) => item.approvedClaims?.length)
      .length,
    claims: data.claims,
    extensionSeen: drafts > 0,
    generatedDrafts: drafts,
  };
}
