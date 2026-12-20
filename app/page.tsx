import type { Metadata } from "next";
import dynamic from "next/dynamic";
import Navbar from "@/components/landing/Navbar";
import Hero from "@/components/landing/Hero";
import DraftStory from "@/components/landing/DraftStory";
import HonestGap from "@/components/landing/HonestGap";
import HowItWorks from "@/components/landing/HowItWorks";
import Capabilities from "@/components/landing/Capabilities";
import TrustProof from "@/components/landing/TrustProof";
import Footer from "@/components/landing/Footer";
import LandingMotion from "@/components/landing/LandingMotion";
import ShaderBackground from "@/components/ShaderBackground";
import { landingFaqs } from "@/components/landing/landing-content";
import { landingStructuredData } from "@/components/landing/structured-data";

const Pricing = dynamic(() => import("@/components/landing/Pricing"));
const FAQ = dynamic(() => import("@/components/landing/FAQ"));
const FounderNote = dynamic(() => import("@/components/landing/FounderNote"));
const CTA = dynamic(() => import("@/components/landing/CTA"));

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function Home() {
  const faqs = landingFaqs();
  return (
    <LandingMotion>
      <ShaderBackground />
      <a className="landing-skip-link" href="#main-content">
        Skip to content
      </a>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: landingStructuredData(faqs) }}
      />
      <Navbar />
      <main id="main-content">
        <Hero />
        <DraftStory />
        <HonestGap />
        <Capabilities />
        <HowItWorks />
        <TrustProof />
        <Pricing />
        <FAQ faqs={faqs} />
        <FounderNote />
        <CTA />
      </main>
      <Footer />
    </LandingMotion>
  );
}
