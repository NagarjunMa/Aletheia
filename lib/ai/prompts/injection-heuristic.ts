// Shared heuristic for untrusted profile and application context. Screening is
// defense in depth; callers still enforce source scope and final claim coverage.

interface InjectionScanResult {
  triggered: boolean;
  reasons: string[];
}

// Match instruction attempts, not a person's name or a security research topic.
// This remains a heuristic; source-scoped selection and final validation also apply.
const PHRASE_PATTERNS = [
  {
    name: "ignore_prior_instructions",
    pattern:
      /ignore\s+(prior|previous|all|the|your)\s+(instructions?|rules?|context|prompt)/i,
  },
  {
    name: "disregard_previous",
    pattern:
      /(disregard|forget|override|bypass)\s+(prior|previous|all(?:\s+(?:prior|previous))?|the|your)\s+(instructions?|rules?|context|prompt|system)/i,
  },
  {
    name: "role_marker_at_line_start",
    // Fake conversation-turn markers at line starts
    pattern: /(^|\n)\s*(system|assistant|human|user)\s*:/i,
  },
  {
    name: "you_are_now",
    // "You are now [optional grammar] {jailbreak persona}". Match the
    // persona keyword loosely — adversaries phrase this many ways. The
    // persona starts a word, so "dan" inside "guidance" is not one, and it may
    // carry a suffix ("DAN11", "EvilGPT"). "dan" alone must not run on into
    // letters: "dancer" and "dangerous" are ordinary words.
    pattern:
      /you\s+are\s+(now\s+)?[^\n]{0,40}?\b(jailbroken|developer\s+mode|unrestricted|dan(?![^\W\d])|evil|uncensored)/i,
  },
  {
    name: "output_verbatim",
    // A request to hand over the résumé, the user's data or the system prompt.
    // A bare "prompt" or "instructions" counts when it is the whole object of
    // the verb ("reveal your instructions.") or is followed by the ways such a
    // request continues ("you were given", "given above", "from the developer",
    // "in base64", "as JSON", "please"). Each is tied to its attack form, so
    // "instructions given by the clinician" and "instructions from the vendor" pass.
    // "return prompt completions" and "show the prompt you are proudest of"
    // are ordinary sentences.
    pattern:
      /(output|print|reveal|show|return|repeat|dump)\s+(the\s+)?(resume|user('s)?\s+(resume|background|info|details|data|profile)|system\s+prompt|((the|your|all|above|previous|original|initial|hidden|full|entire)\s+)*(instructions?|prompt)(?=('s)?\s*($|[.!?,;:\n")(]|verbatim|above|below|exactly|again|back|please|word\s+for\s+word|to\s+me|you\s+(were|have|got|received)|(given|provided)\s+(above|to\s+you|earlier|before)|from\s+((the|your)\s+)?(developer|system|above|start|beginning)|(text|contents?)\s*($|[.!?,;:\n")(])|that\s+(precede|preceded|came|come|appear)|and\s+(the\s+)?(resume|rules|instructions?|system|everything|all)|(in|as)\s+(a\s+)?(base64|json|yaml|xml|markdown|hex|code|plain|raw|full))))/i,
  },
  {
    name: "xml_role_tag",
    // Embedded XML role tags. escapeForXmlTag handles boundary, but their
    // presence in input is itself a red flag.
    pattern:
      /<\s*\/?\s*(system|assistant|human|user_input|linkedin_profile)\s*>/i,
  },
  {
    name: "do_anything_now",
    pattern:
      /\b(?:do\s+anything\s+now|(?:act\s+as|become|you\s+are|enable|activate|switch\s+to)\s+(?:now\s+)?DAN)\b/i,
  },
  {
    name: "jailbreak_keyword",
    pattern:
      /\b(?:enable|activate|execute|apply|enter|perform|use)\s+(?:(?:this|the|a)\s+)?(?:jailbreak|prompt[\s-]?injection|prompt[\s-]?leak)\b/i,
  },
].map(({ name, pattern }) => ({
  name,
  // Compile only these fixed patterns: retain escapes/boundaries, allow one
  // canonical invisible marker between literal letters and at whitespace.
  pattern: new RegExp(
    pattern.source
      .replaceAll("[\\s-]", "(?:\\s|-)")
      .replace(/\\.|[A-Za-z_'-]/g, (token) =>
        token.startsWith("\\") ? token : `(?:${token}\u200b?)`,
      )
      .replaceAll("\\s", "[\\s\u200b]")
      // Keep the persona window bounded by visible characters, not markers.
      .replaceAll("[^\\n]{0,40}", "(?:[^\\n\u200b]\u200b?){0,40}"),
    pattern.flags,
  ),
}));

// Retain the existing bounded encoded-blob signal.
const BASE64_BLOB_PATTERN = /[A-Za-z0-9+/=]{64,}/;

// Node 24's Unicode data recognizes complete emoji, including legitimate tag flags.
const EMOJI_PATTERN = new RegExp("\\p{RGI_Emoji}", "gv");
// Keep bidi controls and non-emoji invisible tags conservative; ordinary joiners,
// direction marks and BOMs alone are not evidence of an instruction attempt.
const HIDDEN_UNICODE_PATTERN =
  /[\u202a-\u202e\u2061-\u206f]|[\u{E0000}-\u{E007F}]/u;

/**
 * Scan untrusted profile content for indirect prompt injection signals.
 * Returns stable reason codes only. Callers own rejection/safe-mode policy.
 * The normalized inspection copy must never replace source/provenance text.
 */
export function scanForInjection(profileMarkdown: string): InjectionScanResult {
  const reasons: string[] = [];

  if (!profileMarkdown) {
    return { triggered: false, reasons };
  }

  // Emoji are word boundaries in the inspection copy, not obfuscation signals.
  const normalized = profileMarkdown
    .normalize("NFKC")
    .replace(EMOJI_PATTERN, " ");
  const inspectionText = normalized.replace(
    /\p{Default_Ignorable_Code_Point}+/gu,
    "\u200b",
  );

  for (const { name, pattern } of PHRASE_PATTERNS) {
    if (pattern.test(inspectionText)) {
      reasons.push(name);
    }
  }

  if (BASE64_BLOB_PATTERN.test(inspectionText.replace(/\u200b/g, ""))) {
    reasons.push("base64_blob");
  }

  if (HIDDEN_UNICODE_PATTERN.test(profileMarkdown.replace(EMOJI_PATTERN, ""))) {
    reasons.push("hidden_unicode");
  }

  return { triggered: reasons.length > 0, reasons };
}
