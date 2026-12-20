"use client";

import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { RotateCcw } from "lucide-react";
import styles from "./landing-story.module.css";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const OPENING = "Hi Dana, your post on safer model releases stood out. ";
const APPROVED_FACT =
  "I added rollback tests in staging that caught two failed model releases before production.";
const INVENTED = " This cut incidents by 40%.";
const CLOSING = " Open to connecting?";
const CHECKED_LENGTH = (OPENING + APPROVED_FACT + CLOSING).length;

/** The finished state is the markup; the timeline only plays the steps that lead to it. */
export default function DraftCheck() {
  const root = useRef<HTMLElement>(null);
  const timeline = useRef<gsap.core.Timeline | null>(null);

  useGSAP(
    () => {
      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        const count = { value: CHECKED_LENGTH + INVENTED.length };
        const countLabel = root.current?.querySelector("[data-check-count]");
        const showCount = () => {
          if (countLabel)
            countLabel.textContent = String(Math.round(count.value));
        };

        timeline.current = gsap
          .timeline({
            delay: 0.7,
            defaults: { ease: "power2.out" },
            // Phones show the panel below the first screen, so it waits to be seen.
            scrollTrigger: { trigger: "[data-check-draft]", start: "top 85%" },
          })
          .from("[data-check-line]", {
            scaleY: 0,
            duration: 1,
            ease: "power2.inOut",
          })
          .from(
            "[data-check-draft]",
            { autoAlpha: 0, y: 14, duration: 0.6 },
            0.55,
          )
          .from(
            "[data-check-supported]",
            { "--mark": "0%", duration: 0.9, ease: "power1.inOut" },
            1.1,
          )
          .from(
            "[data-check-invented]",
            { "--strike": "0%", color: "#f7faf9", duration: 0.55 },
            2.3,
          )
          .fromTo(
            count,
            { value: CHECKED_LENGTH + INVENTED.length },
            { value: CHECKED_LENGTH, duration: 0.6, onUpdate: showCount },
            2.45,
          )
          .from(
            "[data-check-reason]",
            { autoAlpha: 0, x: -10, duration: 0.45 },
            2.7,
          )
          .from(
            "[data-check-ready]",
            { autoAlpha: 0, y: 8, duration: 0.45 },
            3.2,
          );

        return () => {
          timeline.current = null;
          if (countLabel) countLabel.textContent = String(CHECKED_LENGTH);
        };
      });
      return () => media.revert();
    },
    { scope: root },
  );

  return (
    <aside
      ref={root}
      className={`landing-context-ledger ${styles.check}`}
      data-landing-hero-item
      aria-label="Example of Aletheia checking a draft against approved facts"
    >
      <p className={styles.checkLabel}>A fact you approved</p>
      <div className={styles.thread}>
        <span
          className={styles.threadLine}
          data-check-line
          aria-hidden="true"
        />
        <p className={styles.fact}>{APPROVED_FACT}</p>

        <div data-check-draft>
          <p className={styles.checkLabel}>LinkedIn note to Dana</p>
          <p className={styles.draft}>
            {OPENING}
            <mark className={styles.supported} data-check-supported>
              {APPROVED_FACT}
            </mark>
            <del className={styles.invented} data-check-invented>
              {INVENTED}
            </del>
            {CLOSING}
          </p>
        </div>
      </div>

      <p className={styles.reason} data-check-reason>
        “40%” isn’t in your facts, so that sentence comes out.
      </p>
      <p className={styles.ready} data-check-ready>
        <span className="landing-context-status" aria-hidden="true" />
        <span>
          Ready for you to review,{" "}
          <span data-check-count>{CHECKED_LENGTH}</span> of 300 characters
        </span>
      </p>
      <div className={styles.checkFoot}>
        <span>Example with fictional people</span>
        <button
          type="button"
          className={styles.replay}
          onClick={() => timeline.current?.restart()}
        >
          <RotateCcw size={13} aria-hidden="true" />
          Play again
        </button>
      </div>
    </aside>
  );
}
