"use client";

import { Fragment, useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import styles from "./landing-story.module.css";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const ANSWER =
  "I do not have direct experience with Python, but I have worked with Node.js, another backend technology.";

export default function HonestGap() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-gap-word]", {
          opacity: 0.22,
          ease: "none",
          stagger: 0.4,
          scrollTrigger: {
            trigger: "[data-gap-answer]",
            start: "top 82%",
            end: "bottom 52%",
            scrub: 0.3,
          },
        });
      });
      return () => media.revert();
    },
    { scope: root },
  );

  return (
    <section id="honest-answers" ref={root} className={styles.section}>
      <div className={`${styles.inner} ${styles.gap}`}>
        <div>
          <h2>If you haven’t done it, the answer says so</h2>
          <p className={styles.gapNote}>
            When a question asks for experience you lack, Aletheia’s application
            answers can state the gap and offer the closest work you have done.
            It searches your whole profile first, then asks you to check.
          </p>
        </div>
        <figure>
          <figcaption>
            “How much have you used Python in production?”
          </figcaption>
          <blockquote data-gap-answer>
            {ANSWER.split(" ").map((word, index) => (
              <Fragment key={index}>
                <span data-gap-word>{word}</span>{" "}
              </Fragment>
            ))}
          </blockquote>
        </figure>
      </div>
    </section>
  );
}
