import { ArrowUpRight } from "lucide-react";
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
            LinkedIn notes, emails and job answers, written from facts you
            approved.
          </h1>

          <div className="landing-hero-support" data-landing-hero-item>
            <p>
              Add your projects and approve the facts. Aletheia picks the ones
              that fit the person or job, drafts the message, and checks it
              against your facts before you see it.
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
              Free 40-credit trial. Aletheia never clicks Send and never asks
              for your LinkedIn password.
            </p>
          </div>
        </div>

        <DraftCheck />
      </div>
    </section>
  );
}
