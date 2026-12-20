"use client";

import { useState } from "react";
import { Plus, Minus } from "lucide-react";
import type { LandingFaq } from "./landing-content";

export default function FAQ({ faqs }: { faqs: LandingFaq[] }) {
  const [open, setOpen] = useState<number | null>(null);

  return (
    <section
      id="faq"
      className="relative py-28 px-5 sm:px-8"
      style={{ background: "var(--l-bg)" }}
    >
      <div className="divider" />

      <div className="mx-auto max-w-7xl pt-20">
        {/* Header */}
        <div className="mb-16 grid md:grid-cols-2 gap-8 md:gap-12 items-end">
          <div className="landing-section-reveal">
            <h2
              style={{
                fontFamily: "var(--font-cormorant), Georgia, serif",
                fontWeight: 900,
                fontSize: "clamp(2rem, 4vw, 3rem)",
                lineHeight: 1.08,
                color: "var(--l-text)",
                letterSpacing: "-0.02em",
              }}
            >
              Questions people ask first
            </h2>
          </div>

          <p
            className="landing-section-reveal text-sm leading-relaxed"
            style={{ color: "var(--l-text-muted)" }}
          >
            Can&apos;t find the answer you&apos;re looking for?{" "}
            <a
              href="mailto:hello@aletheia.live"
              style={{
                color: "var(--l-blue)",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              Email us →
            </a>
          </p>
        </div>

        {/* Accordion */}
        <div className="landing-section-reveal">
          {faqs.map((faq, i) => (
            <div key={i}>
              <div className="divider" />
              <button
                type="button"
                onClick={() => setOpen(open === i ? null : i)}
                className="flex w-full items-center justify-between py-6 text-left cursor-pointer group"
                aria-expanded={open === i}
                aria-controls={`faq-panel-${i}`}
              >
                <span
                  id={`faq-question-${i}`}
                  className="pr-8 text-base font-medium"
                  style={{
                    color: open === i ? "var(--l-text)" : "var(--l-text-muted)",
                    transition: "color 0.15s ease",
                  }}
                >
                  {faq.question}
                </span>
                <span style={{ color: "var(--l-blue)", flexShrink: 0 }}>
                  {open === i ? (
                    <Minus size={14} aria-hidden="true" />
                  ) : (
                    <Plus size={14} aria-hidden="true" />
                  )}
                </span>
              </button>

              <div
                id={`faq-panel-${i}`}
                className={`landing-faq-panel ${open === i ? "open" : ""}`}
                aria-hidden={open !== i}
                aria-labelledby={`faq-question-${i}`}
                role="region"
              >
                <p
                  className="pb-8 text-sm leading-relaxed"
                  style={{
                    color: "var(--l-text-muted)",
                    background: "var(--l-surface-dark)",
                    backdropFilter: "blur(6px)",
                    padding: "1rem 1.25rem 2rem",
                  }}
                >
                  {faq.answer}
                </p>
              </div>
            </div>
          ))}
          <div className="divider" />
        </div>
      </div>
    </section>
  );
}
