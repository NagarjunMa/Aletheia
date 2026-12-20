import {
  APPLICATION_ANSWER_CREDITS,
  GENERATION_CREDIT_COSTS,
  TRIAL_CREDITS,
} from "@/lib/billing/credits";
import { getPublishedExtensionVersion } from "@/lib/extension-contract";
import { applicationAnswerContract } from "@/modules/outreach/domain/generation-admission";

export type LandingFaq = { question: string; answer: string };

/** Follows the version in the Chrome Web Store, because older versions charge one flat price. */
function applicationPrice(): string {
  return applicationAnswerContract(getPublishedExtensionVersion())
    .perQuestionCredits
    ? `${APPLICATION_ANSWER_CREDITS} credits for each application answer`
    : `${GENERATION_CREDIT_COSTS.yc_application} credits for a set of up to five application answers`;
}

export function landingPrices(): string[] {
  return [
    `${GENERATION_CREDIT_COSTS.linkedin_connection} credits for a LinkedIn connection note`,
    `${GENERATION_CREDIT_COSTS.cold_email} credits for a cold email or InMail`,
    applicationPrice(),
  ];
}

export function landingFaqs(): LandingFaq[] {
  return [
    {
      question: "What is Aletheia?",
      answer:
        "Aletheia is a Chrome extension and web app that drafts LinkedIn connection notes, cold emails, InMail and job application answers. It writes about your work using facts you have reviewed and approved, and checks the draft against them before you see it. You edit and send everything yourself.",
    },
    {
      question: "Does Aletheia make things up?",
      answer:
        "It is built not to. Your work is described from facts you approved, and each draft is checked for anything added or changed. If a truthful draft isn’t possible, you are told what is missing. AI checks can still miss something, so read every draft before you use it.",
    },
    {
      question: "What if a question asks about experience I don’t have?",
      answer:
        "The application answer can say so plainly and offer the closest work you have done. For example, it can say you have not used Python but have worked with Node.js, another backend technology. Aletheia asks you to check any gap it states.",
    },
    {
      question: "Which job applications does it work with?",
      answer:
        "Any form with written questions, including YC, Greenhouse and Ashby. Paste up to five questions into the extension, add the job description if you have it, then copy the answers into the form yourself.",
    },
    {
      question: "How is Aletheia different from ChatGPT?",
      answer:
        "A general chatbot works from whatever you type into the conversation. Aletheia keeps a library of your projects and the facts you approved, picks the ones that fit the person or job, and checks the draft against them. It also works next to the LinkedIn profile you have open.",
    },
    {
      question: "Why do I need to approve facts first?",
      answer:
        "A résumé bullet often leaves out what you did and what changed. Add a project, confirm the details, and Aletheia can use them in your drafts. If you edit a project later, its facts need your approval again.",
    },
    {
      question: "What does the extension read?",
      answer:
        "After you consent, it reads visible details on supported LinkedIn profiles you visit. That content is sent to Aletheia only when you request a draft. It does not read Apollo profiles; it can only place a draft into an Apollo compose field. You can withdraw consent in the extension settings.",
    },
    {
      question: "Does Aletheia send messages for me?",
      answer:
        "No. You can copy a draft or fill it into a supported message field. Aletheia never clicks Send, submits a form or contacts anyone.",
    },
    {
      question: "Can it learn how I write?",
      answer:
        "Yes, from your feedback. After you approve at least three drafts, Aletheia can use the wording and structure you prefer in later ones.",
    },
    {
      question: "How much does Aletheia cost?",
      answer: `New accounts get ${TRIAL_CREDITS} trial credits, granted once. Aletheia uses ${landingPrices().join(", ")}. Refill checkout is not currently available, so there is no paid plan to buy.`,
    },
    {
      question: "Is Aletheia affiliated with LinkedIn?",
      answer:
        "No. Aletheia is an independent product and is not affiliated with, endorsed by, or sponsored by LinkedIn.",
    },
  ];
}
