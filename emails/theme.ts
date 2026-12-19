/** Phthalo palette and type stacks shared by every email. */
export const color = {
  canvas: "#020403",
  surface: "#091814",
  border: "#1E4938",
  action: "#285D49",
  highlight: "#78B49B",
  text: "#F7FAF9",
  muted: "#AEBDB7",
} as const;

// Web fonts do not load in most email clients, so these end in safe families.
export const font = {
  body: '"DM Sans", "Helvetica Neue", Helvetica, Arial, sans-serif',
  display: '"Cormorant Garamond", Georgia, "Times New Roman", serif',
} as const;

/** Images and links in an email must be absolute. */
export const SITE_URL = "https://www.aletheia.live";
export const SUPPORT_EMAIL = "hello@aletheia.live";
