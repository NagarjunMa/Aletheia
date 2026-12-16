import { z } from "zod";
import { escapeForXmlTag } from "@/lib/ai/prompts/linkedin-connection";

export type CitedSentence = {
  index: number;
  text: string;
  citations: { citedText: string; document: number }[];
  /** A blank line came before it. */
  newParagraph?: boolean;
};
export const escapeData = (text: string) =>
  escapeForXmlTag(text).replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
export const escapeAttribute = (text: string) =>
  escapeData(text.replace(/&/gu, "&amp;")).replace(/"/gu, "&quot;");

// The installed SDK types predate Citations, so the reply is parsed from its raw shape.
const writerReplySchema = z.object({
  stop_reason: z.enum(["end_turn", "stop_sequence"]),
  content: z.array(
    z.object({
      type: z.literal("text"),
      text: z.string(),
      citations: z
        .array(
          z.object({
            type: z.literal("char_location"),
            cited_text: z.string(),
            document_index: z.number().int().min(0),
          }),
        )
        .nullish(),
    }),
  ),
});
const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/**
 * Splits the reply into sentences. A sentence gets the citations of every text block that
 * shares a visible character with it, so a sentence built from several blocks keeps them all.
 * Undefined when the reply is truncated, refused, empty or not cited text.
 */
export function parseCitedSentences(
  reply: unknown,
): CitedSentence[] | undefined {
  const read = readCitedText(reply);
  const sentences = read?.sentences(0, read.text.length);
  return sentences?.length ? sentences : undefined;
}

/** The reply's whole text, and the cited sentences inside any part of it. */
export function readCitedText(reply: unknown) {
  const parsed = writerReplySchema.safeParse(reply);
  if (!parsed.success) return undefined;
  let offset = 0;
  const blocks = parsed.data.content.map(({ text, citations }) => {
    const start = offset;
    offset += text.length;
    return { start, end: offset, citations: citations ?? [] };
  });
  const whole = parsed.data.content.map(({ text }) => text).join("");
  return {
    text: whole,
    sentences(from: number, to: number): CitedSentence[] {
      const sentences: CitedSentence[] = [];
      let previousEnd = from;
      for (const { segment, index } of segmenter.segment(
        whole.slice(from, to),
      )) {
        const start = from + index;
        const end = start + segment.length;
        const text = segment.trim();
        if (!/[\p{L}\p{N}]/u.test(text)) continue;
        const citations = new Map<string, CitedSentence["citations"][number]>();
        for (const block of blocks) {
          const first = Math.max(start, block.start);
          const last = Math.min(end, block.end);
          if (last <= first || !/\S/u.test(whole.slice(first, last))) continue;
          for (const { cited_text, document_index } of block.citations)
            citations.set(`${document_index}\u0000${cited_text}`, {
              citedText: cited_text,
              document: document_index,
            });
        }
        const gap = whole.slice(
          previousEnd,
          start + (segment.length - segment.trimStart().length),
        );
        sentences.push({
          index: sentences.length,
          text,
          citations: [...citations.values()],
          ...(sentences.length && /\n\s*\n/u.test(gap)
            ? { newParagraph: true }
            : {}),
        });
        previousEnd = start + segment.trimEnd().length;
      }
      return sentences;
    },
  };
}

export const numbersIn = (text: string) =>
  new Set(
    (text.match(/\d[\d,]*(?:\.\d+)?%?/gu) ?? []).map((number) =>
      number.replace(/,/gu, "").replace(/%$/u, ""),
    ),
  );

/** A JSON schema object with every property required, as strict tools need. */
export const strictObject = (properties: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
