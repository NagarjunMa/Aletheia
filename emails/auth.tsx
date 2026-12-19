import {
  Action,
  Divider,
  Eyebrow,
  Layout,
  LinkFallback,
  Paragraph,
  SignOff,
  Strong,
  Title,
} from "./components/Layout";
import { color, SUPPORT_EMAIL } from "./theme";

/**
 * Account emails sent by Supabase Auth. Supabase fills the placeholders, so
 * each component takes them as props and the export script passes the
 * template variables in.
 */
export type AuthLinkProps = {
  /** The one-time link. */
  url: string;
  /** The account's email address. */
  email: string;
};

const ACCOUNT_REASON =
  "You received this email because of activity on your Aletheia account.";

function Help() {
  return (
    <Paragraph style={{ margin: 0 }}>
      Need help? Write to{" "}
      <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: color.highlight }}>
        {SUPPORT_EMAIL}
      </a>
      .
    </Paragraph>
  );
}

export function ResetPasswordEmail({ url, email }: AuthLinkProps) {
  return (
    <Layout
      preview="Use this link to choose a new password."
      reason={ACCOUNT_REASON}
    >
      <Eyebrow>Account security</Eyebrow>
      <Title>Reset your password</Title>
      <Paragraph>
        We received a request to reset the password for <Strong>{email}</Strong>
        .
      </Paragraph>
      <Action href={url}>Choose a new password</Action>
      <LinkFallback href={url} />
      <Divider />
      <Paragraph>
        <Strong>The link can be used once</Strong> and expires soon. If it has
        expired, request a new one from the sign-in page.
      </Paragraph>
      <Paragraph>
        If you did not ask for this, you can ignore this email. Your password
        will not change.
      </Paragraph>
      <Help />
      <SignOff />
    </Layout>
  );
}

export function ConfirmSignupEmail({ url, email }: AuthLinkProps) {
  return (
    <Layout
      preview="Confirm your email address to finish creating your account."
      reason="You received this email because this address was used to create an Aletheia account."
    >
      <Eyebrow>One step left</Eyebrow>
      <Title>Confirm your email</Title>
      <Paragraph>
        Confirm that <Strong>{email}</Strong> is yours to finish creating your
        Aletheia account.
      </Paragraph>
      <Action href={url}>Confirm my email</Action>
      <LinkFallback href={url} />
      <Divider />
      <Paragraph>
        If you did not create an account, you can ignore this email. No account
        is activated without this confirmation.
      </Paragraph>
      <Help />
      <SignOff />
    </Layout>
  );
}

export function ChangeEmailEmail({
  url,
  email,
  newEmail,
}: AuthLinkProps & { newEmail: string }) {
  return (
    <Layout
      preview="Confirm the new email address for your account."
      reason={ACCOUNT_REASON}
    >
      <Eyebrow>Account security</Eyebrow>
      <Title>Confirm your new email</Title>
      <Paragraph>
        You asked to change your Aletheia email from <Strong>{email}</Strong> to{" "}
        <Strong>{newEmail}</Strong>.
      </Paragraph>
      <Action href={url}>Confirm the change</Action>
      <LinkFallback href={url} />
      <Divider />
      <Paragraph>
        If you did not ask for this, do not use the link, and change your
        password from the sign-in page.
      </Paragraph>
      <Help />
      <SignOff />
    </Layout>
  );
}

export function PasswordChangedEmail({ email }: Pick<AuthLinkProps, "email">) {
  return (
    <Layout
      preview="The password for your Aletheia account was changed."
      reason={ACCOUNT_REASON}
    >
      <Eyebrow>Account security</Eyebrow>
      <Title>Your password was changed</Title>
      <Paragraph>
        The password for <Strong>{email}</Strong> was just changed.
      </Paragraph>
      <Paragraph>If this was you, there is nothing more to do.</Paragraph>
      <Divider />
      <Paragraph>
        <Strong>If this was not you</Strong>, reset your password from the
        sign-in page straight away, then write to{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: color.highlight }}>
          {SUPPORT_EMAIL}
        </a>
        .
      </Paragraph>
      <SignOff />
    </Layout>
  );
}
