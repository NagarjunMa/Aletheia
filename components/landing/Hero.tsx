import { ArrowUpRight } from "lucide-react";
import { TRIAL_CREDITS } from "@/lib/billing/credits";
import DraftCheck from "./DraftCheck";

export default function Hero() {
  return (
    <section id="hero" className="landing-hero">
      <div
        className="landing-hero-aurora"
        data-hero-aurora
        aria-hidden="true"
      />
      <div className="landing-hero-grid" aria-hidden="true" />

      <div className="landing-hero-shell">
        <div className="landing-hero-copy">
          <h1 className="landing-hero-title" data-landing-hero-title>
            LinkedIn notes, emails and job answers, written from work you
            confirmed.
          </h1>

          <div className="landing-hero-support" data-landing-hero-item>
            <p>
              Add your projects and confirm the details. Aletheia picks the
              facts that fit the person or job, drafts the message, and checks
              it against them before you see it.
            </p>

            <div className="landing-hero-actions">
              <a href="/install" className="btn-primary">
                Get Aletheia on Chrome
                <ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" />
              </a>
              <a href="/demo" className="btn-secondary">
                See an example
              </a>
            </div>

            <p className="landing-hero-assurance">
              Free {TRIAL_CREDITS}-credit trial. Aletheia never clicks Send and
              never asks for your LinkedIn password.
            </p>
          </div>
        </div>

        <DraftCheck />
      </div>
    </section>
  );
}
