import type { CSSProperties, ReactNode } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from "react-email";
import { color, font, SITE_URL, SUPPORT_EMAIL } from "../theme";

const paragraph: CSSProperties = {
  margin: "0 0 16px",
  color: color.muted,
  fontFamily: font.body,
  fontSize: "15px",
  lineHeight: "24px",
};

export function Paragraph({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return <Text style={{ ...paragraph, ...style }}>{children}</Text>;
}

/** Bright text for the words a reader should not miss. */
export function Strong({ children }: { children: ReactNode }) {
  return <span style={{ color: color.text, fontWeight: 600 }}>{children}</span>;
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Heading
      as="h1"
      style={{
        margin: "0 0 14px",
        color: color.text,
        fontFamily: font.display,
        fontSize: "34px",
        fontWeight: 500,
        letterSpacing: "-0.01em",
        lineHeight: "40px",
      }}
    >
      {children}
    </Heading>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <Text
      style={{
        margin: "0 0 12px",
        color: color.highlight,
        fontFamily: font.body,
        fontSize: "11px",
        fontWeight: 600,
        letterSpacing: "0.16em",
        lineHeight: "16px",
        textTransform: "uppercase",
      }}
    >
      {children}
    </Text>
  );
}

export function Action({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Section style={{ margin: "28px 0 8px" }}>
      <Button
        href={href}
        style={{
          boxSizing: "border-box",
          display: "inline-block",
          padding: "14px 30px",
          borderRadius: "10px",
          border: `1px solid ${color.highlight}`,
          backgroundColor: color.action,
          color: color.text,
          fontFamily: font.body,
          fontSize: "15px",
          fontWeight: 600,
          lineHeight: "20px",
          textDecoration: "none",
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

/** The plain link under a button, for clients that block buttons. */
export function LinkFallback({ href }: { href: string }) {
  return (
    <Paragraph
      style={{ margin: "16px 0 0", fontSize: "13px", lineHeight: "20px" }}
    >
      If the button does not work, copy this link into your browser:
      <br />
      <Link
        href={href}
        style={{ color: color.highlight, wordBreak: "break-all" }}
      >
        {href}
      </Link>
    </Paragraph>
  );
}

export function Divider() {
  return (
    <Hr
      style={{
        margin: "28px 0",
        border: "none",
        borderTop: `1px solid ${color.border}`,
      }}
    />
  );
}

export function SignOff() {
  return (
    <Paragraph style={{ margin: "28px 0 0" }}>
      With regards,
      <br />
      <Strong>The Aletheia team</Strong>
    </Paragraph>
  );
}

const footerLink: CSSProperties = {
  color: color.muted,
  textDecoration: "underline",
};

export function Layout({
  preview,
  reason,
  children,
}: {
  /** Inbox preview line. */
  preview: string;
  /** Why the reader received this email. */
  reason: string;
  children: ReactNode;
}) {
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="dark" />
        <meta name="supported-color-schemes" content="dark" />
      </Head>
      <Body
        style={{
          margin: 0,
          padding: "32px 12px",
          backgroundColor: color.canvas,
          fontFamily: font.body,
        }}
      >
        <Preview>{preview}</Preview>
        <Container style={{ maxWidth: "560px", margin: "0 auto" }}>
          <Section style={{ padding: "0 0 24px", textAlign: "center" }}>
            <Link href={SITE_URL}>
              <Img
                src={`${SITE_URL}/email/aletheia-lockup.png`}
                alt="Aletheia home"
                width="230"
                height="64"
                // The text styles show when a client blocks images.
                style={{
                  display: "inline-block",
                  border: "none",
                  color: color.text,
                  fontFamily: font.display,
                  fontSize: "24px",
                }}
              />
            </Link>
          </Section>

          <Section
            style={{
              borderRadius: "16px",
              border: `1px solid ${color.border}`,
              backgroundColor: color.surface,
              overflow: "hidden",
            }}
          >
            {/* Accent line; clients without gradients show the solid color. */}
            <Section
              style={{
                height: "4px",
                lineHeight: "4px",
                fontSize: "4px",
                backgroundColor: color.action,
                backgroundImage: `linear-gradient(90deg, ${color.action} 0%, ${color.highlight} 50%, ${color.action} 100%)`,
              }}
            >
              &nbsp;
            </Section>
            <Section style={{ padding: "36px 36px 40px" }}>{children}</Section>
          </Section>

          <Section style={{ padding: "24px 12px 0", textAlign: "center" }}>
            <Text
              style={{
                margin: "0 0 8px",
                color: color.muted,
                fontFamily: font.body,
                fontSize: "12px",
                lineHeight: "18px",
              }}
            >
              {reason}
            </Text>
            <Text
              style={{
                margin: 0,
                color: color.muted,
                fontFamily: font.body,
                fontSize: "12px",
                lineHeight: "18px",
              }}
            >
              <Link href={`mailto:${SUPPORT_EMAIL}`} style={footerLink}>
                {SUPPORT_EMAIL}
              </Link>
              {"  ·  "}
              <Link href={`${SITE_URL}/privacy`} style={footerLink}>
                Privacy
              </Link>
              {"  ·  "}
              <Link href={`${SITE_URL}/terms`} style={footerLink}>
                Terms
              </Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
