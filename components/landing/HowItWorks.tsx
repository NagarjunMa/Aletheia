import styles from "./landing-story.module.css";

const steps = [
  {
    title: "Install and sign in",
    body: "Add the extension from the Chrome Web Store and create your account with email or Google.",
  },
  {
    title: "Add your work",
    body: "Upload your résumé and add one or two projects: what you built, how, and what changed.",
  },
  {
    title: "Approve the facts",
    body: "Read the facts Aletheia takes from your projects. Keep the ones that are right and edit the rest.",
  },
  {
    title: "Draft, edit, send",
    body: "Open a LinkedIn profile or paste application questions. Review the draft, then copy it or fill it into a supported field.",
  },
];

export default function HowItWorks() {
  return (
    <section id="how-it-works" className={styles.section}>
      <div className={styles.inner}>
        <h2 className="landing-section-reveal">Getting to your first draft</h2>
        <ol className={styles.setup}>
          {steps.map(({ title, body }) => (
            <li key={title} className="landing-section-reveal">
              <h3>{title}</h3>
              <p>{body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
