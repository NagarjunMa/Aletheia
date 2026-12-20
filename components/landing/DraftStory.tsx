"use client";

import { useRef, type ReactNode } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Check } from "lucide-react";
import styles from "./landing-story.module.css";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const ASSISTANT_REST =
  "support assistant that answered billing questions for two pilot teams.";
const ROLLBACK =
  "I added rollback tests in staging that caught two failed model releases before production.";
const TRAINING = "I trained five new support agents.";

const steps: { title: string; body: string; visual: ReactNode }[] = [
  {
    title: "You confirm your work",
    body: "Add a project and confirm the details. Aletheia takes short facts from it, using only what you wrote. You can edit or delete any of them.",
    visual: (
      <ul className={styles.facts}>
        {[`I built a prototype ${ASSISTANT_REST}`, ROLLBACK, TRAINING].map(
          (fact) => (
            <li key={fact} data-story-item>
              <span className={styles.tick} data-story-tick aria-hidden="true">
                <Check size={13} strokeWidth={2.4} />
              </span>
              {fact}
            </li>
          ),
        )}
      </ul>
    ),
  },
  {
    title: "It picks the ones that fit",
    body: "Paste a job description or open a LinkedIn profile. Aletheia looks for the facts that match, and leaves the others out.",
    visual: (
      <dl className={styles.matches}>
        <div data-story-item>
          <dt>Experience building AI assistants</dt>
          <dd>
            <span className={styles.link} data-story-link aria-hidden="true" />I
            built a prototype {ASSISTANT_REST}
          </dd>
        </div>
        <div data-story-item>
          <dt>Careful release practices</dt>
          <dd>
            <span className={styles.link} data-story-link aria-hidden="true" />
            {ROLLBACK}
          </dd>
        </div>
        <div className={styles.unused} data-story-item>
          <dt>Not asked for in this job</dt>
          <dd>{TRAINING}</dd>
        </div>
      </dl>
    ),
  },
  {
    title: "It checks the draft",
    body: "Before you see it, the draft is compared with your facts for anything added, changed or left out. One missing word can turn a prototype into a finished product.",
    visual: (
      <div>
        <p className={styles.passage} data-story-item>
          I built a{" "}
          <ins className={styles.restored} data-story-restored>
            prototype
          </ins>{" "}
          {ASSISTANT_REST}
        </p>
        <p className={styles.reason} data-story-item>
          The draft left out “prototype”. The check put it back.
        </p>
      </div>
    ),
  },
  {
    title: "You decide what happens next",
    body: "Edit it, copy it, or throw it away. If a truthful draft isn’t possible, you get the reason and what to add, and the credits go back to your balance.",
    visual: (
      <div>
        <p className={styles.passage} data-story-item>
          This draft needs a fact about leading a team. Add a project that shows
          it, then try again.
        </p>
        <p className={styles.returned} data-story-item>
          3 credits returned
        </p>
      </div>
    ),
  },
];

export default function DraftStory() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-story-line]", {
          scaleY: 0,
          ease: "none",
          scrollTrigger: {
            trigger: "[data-story-steps]",
            start: "top 65%",
            end: "bottom 65%",
            scrub: 0.4,
          },
        });

        for (const step of gsap.utils.toArray<HTMLElement>(
          "[data-story-step]",
          root.current,
        )) {
          const find = gsap.utils.selector(step);
          const parts = {
            ticks: find("[data-story-tick]"),
            links: find("[data-story-link]"),
            restored: find("[data-story-restored]"),
          };
          const reveal = gsap.timeline({
            defaults: { ease: "power3.out" },
            scrollTrigger: { trigger: step, start: "top 68%" },
          });
          reveal
            .from(find("[data-story-node]"), {
              scale: 0,
              duration: 0.5,
              ease: "back.out(2)",
            })
            .from(
              find("[data-story-item]"),
              { autoAlpha: 0, x: 28, duration: 0.6, stagger: 0.16 },
              0.1,
            );
          if (parts.ticks.length)
            reveal.from(
              parts.ticks,
              { scale: 0, duration: 0.4, ease: "back.out(2.4)", stagger: 0.2 },
              0.55,
            );
          if (parts.links.length)
            reveal.from(
              parts.links,
              { scaleX: 0, duration: 0.6, stagger: 0.2 },
              0.45,
            );
          if (parts.restored.length)
            reveal.from(
              parts.restored,
              { autoAlpha: 0, "--mark": "0%", y: -14, duration: 0.6 },
              0.8,
            );
        }
      });
      return () => media.revert();
    },
    { scope: root },
  );

  return (
    <section id="features" ref={root} className={styles.section}>
      <div className={styles.inner}>
        <h2>How Aletheia keeps a draft truthful</h2>
        <div className={styles.steps} data-story-steps>
          <span className={styles.rail} aria-hidden="true">
            <span data-story-line />
          </span>
          <ol>
            {steps.map(({ title, body, visual }) => (
              <li key={title} className={styles.step} data-story-step>
                <span
                  className={styles.node}
                  data-story-node
                  aria-hidden="true"
                />
                <div>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </div>
                <div className={styles.visual}>{visual}</div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
