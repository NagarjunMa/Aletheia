import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import ApplicationProfileEditor from "@/app/profile/application/ApplicationProfileEditor";
import DashboardView from "./DashboardView";
import { loadDashboard } from "./load-dashboard";
import { listedResumeAvailability } from "@/lib/candidate-profile/resume-availability";
import { isAutoClaimsEnabled } from "@/lib/candidate-profile/claim-flags";

export const dynamic = "force-dynamic";
// Server actions on this page include claim generation, which makes two model
// calls and stops itself after 50 seconds.
export const maxDuration = 60;

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) redirect("/auth/login");
  const data = await loadDashboard(supabase, user.id);
  const primary = data.resumes?.find((resume) => resume.is_primary);
  const applicationProfile = data.application;
  const claimsOn = process.env.NEXT_PUBLIC_CLAIM_INGESTION_ENABLED === "true";
  const autoClaims = claimsOn && isAutoClaimsEnabled();
  return (
    <DashboardView
      key={user.id}
      ownerId={user.id}
      name={data.profileName || user.email?.split("@")[0] || "there"}
      email={user.email ?? ""}
      data={data}
      claims={autoClaims ? "auto" : claimsOn ? "manual" : "off"}
      candidateEditor={
        applicationProfile && data.resumes !== null ? (
          <ApplicationProfileEditor
            key={user.id}
            initialProfile={applicationProfile.profile}
            initialEvidence={applicationProfile.evidence}
            hasPrimaryResume={Boolean(primary)}
            autoClaimsEnabled={autoClaims}
            {...(primary && {
              uploadedPrimaryResumeId: primary.id,
              resumeAvailability: listedResumeAvailability(primary),
            })}
          />
        ) : (
          <p role="status">
            Profile context is temporarily unavailable. Refresh to try again;
            your saved details have not been changed.
          </p>
        )
      }
    />
  );
}
