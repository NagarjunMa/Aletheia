import { Column, Row, Section, Text } from "react-email";
import {
  Action,
  Divider,
  Eyebrow,
  Layout,
  Paragraph,
  SignOff,
  Strong,
  Title,
} from "./components/Layout";
import { color, font, SITE_URL, SUPPORT_EMAIL } from "./theme";

export type WelcomeEmailProps = {
  /** First name, or empty when the account has none. */
  firstName: string;
};

export const WELCOME_SUBJECT = "Welcome to Aletheia";

const steps = [
  {
    title: "Upload your résumé",
    body: "PDF or TXT, up to 5 MB. You choose which lines can be used.",
  },
  {
    title: "Add two projects",
    body: "The work you want to be known for. Short, specific entries work best.",
  },
  {
    title: "Install the Chrome extension",
    body: "Open a LinkedIn profile and generate your first note.",
  },
];

function Step({
  index,
  title,
  body,
}: {
  index: number;
  title: string;
  body: string;
}) {
  return (
    <Row style={{ margin: "0 0 18px" }}>
      <Column style={{ width: "44px", verticalAlign: "top" }}>
        {/* A sized cell: Outlook ignores width and height on text. */}
        <table role="presentation" cellPadding={0} cellSpacing={0}>
          <tbody>
            <tr>
              <td
                width={30}
                height={30}
                align="center"
                valign="middle"
                style={{
                  width: "30px",
                  height: "30px",
                  borderRadius: "15px",
                  border: `1px solid ${color.highlight}`,
                  color: color.highlight,
                  fontFamily: font.body,
                  fontSize: "13px",
                  fontWeight: 600,
                  lineHeight: "28px",
                  textAlign: "center",
                }}
              >
                {index}
              </td>
            </tr>
          </tbody>
        </table>
      </Column>
      <Column style={{ verticalAlign: "top" }}>
        <Text
          style={{
            margin: "3px 0 2px",
            color: color.text,
            fontFamily: font.body,
            fontSize: "15px",
            fontWeight: 600,
            lineHeight: "22px",
          }}
        >
          {title}
        </Text>
        <Text
          style={{
            margin: 0,
            color: color.muted,
            fontFamily: font.body,
            fontSize: "14px",
            lineHeight: "22px",
          }}
        >
          {body}
        </Text>
      </Column>
    </Row>
  );
}

export default function WelcomeEmail({ firstName }: WelcomeEmailProps) {
  return (
    <Layout
      preview="Three steps to your first evidence-backed draft."
      reason="You received this email because you created an Aletheia account."
    >
      <Eyebrow>Welcome</Eyebrow>
      <Title>
        {firstName ? `Good to have you, ${firstName}.` : "Good to have you."}
      </Title>
      <Paragraph>
        Aletheia helps you write LinkedIn notes, emails and application answers
        from your own experience.{" "}
        <Strong>Every draft is built only from facts you have approved</Strong>,
        and you review each one before it is sent.
      </Paragraph>

      <Divider />

      <Eyebrow>Three steps to your first draft</Eyebrow>
      <Section style={{ margin: "8px 0 0" }}>
        {steps.map((step, index) => (
          <Step key={step.title} index={index + 1} {...step} />
        ))}
      </Section>

      <Action href={`${SITE_URL}/dashboard`}>Set up my profile</Action>

      <Divider />

      <Paragraph style={{ margin: 0 }}>
        Questions? Reply to this email or write to{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: color.highlight }}>
          {SUPPORT_EMAIL}
        </a>
        . A person reads every message.
      </Paragraph>
      <SignOff />
    </Layout>
  );
}

WelcomeEmail.PreviewProps = { firstName: "Asha" } satisfies WelcomeEmailProps;
