const CONNECTION_DEGREE = /^•[ \t]*(?:1st|2nd|3rd)$/u;
const INLINE_CONNECTION_DEGREE = /[ \t]•[ \t]*(?:1st|2nd|3rd)$/u;
const POST_AGE = /^\d+[smhdwy][ \t]*•$/u;
const HASHTAG_LINE = /^#[\p{L}\p{M}\p{N}_]+(?:[ \t]+#[\p{L}\p{M}\p{N}_]+)*$/u;

function copiedPostHeader(lines: readonly string[], allowInlineDegree = false) {
  const header = lines
    .slice(0, 16)
    .map((line, index) => ({
      text: (allowInlineDegree ? line.replaceAll("·", "•") : line).trim(),
      index,
    }))
    .filter(({ text }) => text);
  const degree = header[1];
  const inlineDegree =
    allowInlineDegree &&
    header[0] &&
    INLINE_CONNECTION_DEGREE.test(header[0].text);
  const age = header
    .slice(inlineDegree ? 1 : 2, 6)
    .find(({ text }) => POST_AGE.test(text));
  if (age && (inlineDegree || (degree && CONNECTION_DEGREE.test(degree.text))))
    return {
      degreeIndex: inlineDegree ? header[0]!.index : degree!.index,
      ageIndex: age.index,
    };
  return undefined;
}

function removeDuplicateCopiedPost(
  value: string,
  allowInlineDegree: boolean,
): string {
  const middle = Math.floor(value.length / 2);
  const first = value.slice(0, middle).trimEnd();
  const second = value.slice(middle).trimStart();
  const separator = value.slice(first.length, value.length - second.length);
  if (
    first === second &&
    /\n[ \t]*\n/u.test(separator) &&
    copiedPostHeader(first.split("\n"), allowInlineDegree)
  )
    return first;
  return value;
}

export function separateJobContext(
  value: string,
  view: "full" | "post_body" = "full",
) {
  const postBodyOnly = view === "post_body";
  const lines = removeDuplicateCopiedPost(
    value.replace(/\r\n?/gu, "\n").trim(),
    postBodyOnly,
  ).split("\n");
  let bodyEnd = lines.length;
  while (bodyEnd > 0) {
    const line = lines[bodyEnd - 1]!.trim();
    if (line && !HASHTAG_LINE.test(line)) break;
    bodyEnd--;
  }
  const hashtags = lines
    .splice(bodyEnd)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => line.split(/[ \t]+/u));

  // Only treat standalone labels as page controls inside a recognized post header.
  const header = copiedPostHeader(lines, postBodyOnly);
  let body = lines;
  if (header) {
    const { degreeIndex, ageIndex } = header;
    const firstBodyLine = lines.findIndex(
      (line, index) => index > ageIndex && line.trim() !== "",
    );
    body = lines.filter((line, index) => {
      if (
        postBodyOnly &&
        (index <= ageIndex ||
          (index === firstBodyLine && line.trim() === "Follow"))
      )
        return false;
      if (index === degreeIndex || index === ageIndex) return false;
      const text = line.trim();
      if (index < ageIndex && text === "Visit my website") return false;
      return index !== ageIndex + 1 || text !== "Follow";
    });
  }

  return { body: body.join("\n").trim(), hashtags: [...new Set(hashtags)] };
}
