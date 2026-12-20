import { ClipboardList, Mail, MessageSquareText } from "lucide-react";
import styles from "./landing-story.module.css";

const capabilities = [
  {
    id: "connection-notes",
    icon: MessageSquareText,
    title: "LinkedIn connection notes",
    body: "Opens with something from the person’s profile or post, then adds a piece of your work that fits.",
    detail:
      "Stays within LinkedIn’s 200 or 300 character limit. You choose which one applies to you.",
  },
  {
    id: "outreach-drafts",
    icon: Mail,
    title: "Cold emails and InMail",
    body: "Says why you are writing and sets your matching work beside what the role asks for.",
    detail:
      "Also drafts follow-ups, referral requests and messages to founders.",
  },
  {
    id: "application-answers",
    icon: ClipboardList,
    title: "Job application answers",
    body: "Paste up to five questions from YC, Greenhouse, Ashby or any other form, with the job description if you have it.",
    detail: "You read the answers and copy them into the form yourself.",
  },
];

export default function Capabilities() {
  return (
    <section id="product" className={styles.section}>
      <div className={styles.inner}>
        <h2 className="landing-section-reveal">What you can write with it</h2>
        <div className={styles.capabilities}>
          {capabilities.map(({ id, icon: Icon, title, body, detail }) => (
            <article key={id} id={id} className="landing-section-reveal">
              <Icon size={22} strokeWidth={1.5} aria-hidden="true" />
              <h3>{title}</h3>
              <p>{body}</p>
              <p className={styles.detail}>{detail}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
