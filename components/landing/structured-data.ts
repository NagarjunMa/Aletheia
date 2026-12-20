import { TRIAL_CREDITS } from "@/lib/billing/credits";
import { getChromeWebStoreUrl } from "@/lib/extension-contract";
import type { LandingFaq } from "./landing-content";

const ORIGIN = "https://www.aletheia.live";

/** JSON-LD for the landing page, escaped for use inside a script element. */
export function landingStructuredData(faqs: LandingFaq[]): string {
  const organization = { "@id": `${ORIGIN}/#organization` };
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        ...organization,
        name: "Aletheia",
        url: ORIGIN,
        logo: `${ORIGIN}/aletheia-apple-touch.png`,
        email: "hello@aletheia.live",
        founder: { "@type": "Person", name: "Nagarjun Mallesh" },
        sameAs: [getChromeWebStoreUrl()],
      },
      {
        "@type": "WebSite",
        "@id": `${ORIGIN}/#website`,
        name: "Aletheia",
        url: ORIGIN,
        publisher: organization,
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${ORIGIN}/#app`,
        name: "Aletheia",
        url: ORIGIN,
        description:
          "Chrome extension and web app that drafts LinkedIn connection notes, cold emails, InMail and job application answers from facts the user has approved. Users review and send everything themselves.",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Chrome",
        installUrl: getChromeWebStoreUrl(),
        publisher: organization,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
          name: `${TRIAL_CREDITS}-credit trial`,
        },
      },
      {
        "@type": "FAQPage",
        "@id": `${ORIGIN}/#faq`,
        mainEntity: faqs.map(({ question, answer }) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: { "@type": "Answer", text: answer },
        })),
      },
    ],
  }).replace(/</g, "\\u003c");
}
