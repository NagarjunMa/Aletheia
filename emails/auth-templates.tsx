import type { ReactElement } from "react";
import { render } from "react-email";
import {
  ChangeEmailEmail,
  ConfirmSignupEmail,
  PasswordChangedEmail,
  ResetPasswordEmail,
} from "./auth";

// Supabase Auth fills these Go template variables when it sends the email.
const url = "{{ .ConfirmationURL }}";
const email = "{{ .Email }}";
const newEmail = "{{ .NewEmail }}";

/** The Supabase Auth templates, in the order of the dashboard's list. */
export const AUTH_TEMPLATES: readonly {
  /** File under supabase/templates. */
  file: string;
  /** Subject to enter in the Supabase dashboard. */
  subject: string;
  element: ReactElement;
}[] = [
  {
    file: "confirm-signup.html",
    subject: "Confirm your email for Aletheia",
    element: <ConfirmSignupEmail url={url} email={email} />,
  },
  {
    file: "reset-password.html",
    subject: "Reset your Aletheia password",
    element: <ResetPasswordEmail url={url} email={email} />,
  },
  {
    file: "change-email.html",
    subject: "Confirm your new email for Aletheia",
    element: <ChangeEmailEmail url={url} email={email} newEmail={newEmail} />,
  },
  {
    file: "password-changed.html",
    subject: "Your Aletheia password was changed",
    element: <PasswordChangedEmail email={email} />,
  },
];

export function renderAuthTemplate(element: ReactElement): Promise<string> {
  return render(element, { pretty: true });
}
