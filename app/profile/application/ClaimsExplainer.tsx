import {
  CLAIMS_HOW,
  CLAIMS_LIMITS_TEXT,
} from "@/lib/onboarding/getting-started";

export default function ClaimsExplainer({ auto }: { auto: boolean }) {
  return (
    <details className="text-sm text-muted-foreground">
      <summary className="w-fit cursor-pointer font-semibold text-accent">
        What are claims?
      </summary>
      <ul className="mt-2 max-w-2xl list-disc space-y-1 pl-5 leading-6">
        <li>One fact per claim, taken from your own words.</li>
        <li>{CLAIMS_HOW[auto ? "auto" : "manual"]}</li>
        <li>
          Notes only use facts you have approved; claims are the short,
          single-fact form. Edit or delete them anytime.
        </li>
        <li>{CLAIMS_LIMITS_TEXT}</li>
      </ul>
    </details>
  );
}
