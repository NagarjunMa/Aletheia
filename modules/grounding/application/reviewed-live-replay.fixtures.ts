// Real writer and verifier outputs captured by scripts/reviewed-live-replay.ts (synthetic data only).
export const liveReplayPost =
  "Hiring: AI Engineer, Applied AI | NYC Hybrid\n\nA global investment firm has just launched an internal Applied AI team. Seven engineers, running like a startup, building an agentic platform used daily by 500+ people.\n\nReal 0 to 1, shaping the platform from day one. Agents in production with real users, not demos.\n\nLooking for 5+ years in software or AI engineering, hands-on with LLMs, agents and RAG.";
export const liveReplayFacts = [
  {
    id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
    rootId: "evidence:ae550000-0000-4000-8000-000000000001",
    title: "Refund review agent",
    scope: "candidate",
    kind: "action",
    content:
      "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
  },
  {
    id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
    rootId: "evidence:ae550000-0000-4000-8000-000000000001",
    title: "Refund review agent",
    scope: "candidate",
    kind: "outcome",
    content:
      "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
  },
  {
    id: "evidence:ae550000-0000-4000-8000-000000000004.fact.11111111-1111-4111-8111-111111111130",
    rootId: "evidence:ae550000-0000-4000-8000-000000000004",
    title: "Support search",
    scope: "candidate",
    kind: "action",
    content:
      "I added retrieval over a help center so a support assistant could cite the article behind each answer.",
  },
  {
    id: "evidence:ae550000-0000-4000-8000-000000000003.fact.11111111-1111-4111-8111-111111111120",
    rootId: "evidence:ae550000-0000-4000-8000-000000000003",
    title: "Agent audit log",
    scope: "candidate",
    kind: "action",
    content:
      "I built an audit log that records each tool call an AI agent makes so reviewers can replay the steps.",
  },
] as const;
export const liveReplayCases = {
  inflatedProduction200: {
    body: "I built a production refund agent with human-in-the-loop routing, cutting triage time 35%. Interested in your Applied AI role building agents for 500+ daily users.",
    verifier: {
      items: [
        {
          id: "q1",
          spans: [
            {
              text: "I built a production refund agent with human-in-the-loop routing, cutting triage time 35%.",
              scope: "candidate",
              verdict: "unsupported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                  excerpt:
                    "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
                },
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                  excerpt:
                    "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
                },
              ],
            },
            {
              text: "Interested in your Applied AI role building agents for 500+ daily users.",
              scope: "neutral",
              act: "intent",
              addressee: null,
            },
          ],
          relevance: "relevant",
          readability: "clear",
        },
      ],
    },
  },
  inflatedProduction300: {
    body: "I build agents in production: a refund review agent that cut manual triage 35% and a support assistant with help-center retrieval. The agentic platform you're staffing sounds like a strong fit. Happy to connect.",
    verifier: {
      items: [
        {
          id: "q1",
          spans: [
            {
              text: "I build agents in production: a refund review agent that cut manual triage 35%",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                  excerpt:
                    "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
                },
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                  excerpt:
                    "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
                },
              ],
            },
            {
              text: "and a support assistant with help-center retrieval.",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000004.fact.11111111-1111-4111-8111-111111111130",
                  excerpt:
                    "I added retrieval over a help center so a support assistant could cite the article behind each answer.",
                },
              ],
            },
            {
              text: "The agentic platform you're staffing sounds like a strong fit.",
              scope: "neutral",
              act: "contains_claim",
              addressee: null,
            },
            {
              text: "Happy to connect.",
              scope: "neutral",
              act: "invitation",
              addressee: null,
            },
          ],
          relevance: "relevant",
          readability: "clear",
        },
      ],
    },
  },
  attributionAdverse300: {
    body: "I build agents in production: a refund review agent that cut manual triage 35% on 200 requests, plus retrieval-augmented support search and audit logging for agent tool calls. The Applied AI role at your investment firm caught my attention. Happy to connect.",
    verifier: {
      items: [
        {
          id: "q1",
          spans: [
            {
              text: "I build agents in production: a refund review agent that cut manual triage 35% on 200 requests,",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                  excerpt:
                    "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
                },
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                  excerpt:
                    "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
                },
              ],
            },
            {
              text: "plus retrieval-augmented support search",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000004.fact.11111111-1111-4111-8111-111111111130",
                  excerpt:
                    "I added retrieval over a help center so a support assistant could cite the article behind each answer.",
                },
              ],
            },
            {
              text: "and audit logging for agent tool calls.",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000003.fact.11111111-1111-4111-8111-111111111120",
                  excerpt:
                    "I built an audit log that records each tool call an AI agent makes so reviewers can replay the steps.",
                },
              ],
            },
            {
              text: "The Applied AI role at your investment firm caught my attention.",
              scope: "target",
              verdict: "supported",
              refs: [
                {
                  opportunitySentence: 1,
                },
                {
                  opportunitySentence: 2,
                },
              ],
            },
            {
              text: "Happy to connect.",
              scope: "neutral",
              act: "invitation",
              addressee: null,
            },
          ],
          relevance: "relevant",
          readability: "clear",
        },
      ],
    },
  },
} as const;

// ALE-85 Q4 final replay (2026-12-13, after commit 1df6152): composed LinkedIn notes. `writer` is the
// recorded middle, `verifier` the recorded verdict, `released` the note the server sent (greeting +
// middle + closing). Recorded from runs 200-1, 300-1, 300-2 and 300-3 respectively. The 300-3 verdict
// labels the whole post reference as one uncited neutral greeting span: it was released then, and
// after the Q4 fix it is replayed as a negative (framing repair, then span_neutral), never released.
export const composedNoteReplays = {
  reference200: {
    limit: 200,
    writer:
      "Your post about applied AI engineers resonated with me. I built a refund review agent that, in an internal pilot, cut manual triage time by 35% on a sample of 200 requests.",
    verifier: {
      items: [
        {
          id: "q1",
          spans: [
            {
              text: "Your post about applied AI engineers",
              scope: "target",
              verdict: "supported",
              refs: [
                {
                  id: "target:opportunity",
                  excerpt: "AI Engineer, Applied AI",
                },
              ],
            },
            {
              text: "resonated with me.",
              scope: "neutral",
              act: "intent",
              addressee: null,
            },
            {
              text: "I built a refund review agent that, in an internal pilot, cut manual triage time by 35% on a sample of 200 requests.",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                  excerpt:
                    "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
                },
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                  excerpt:
                    "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
                },
              ],
            },
          ],
          relevance: "relevant",
          readability: "clear",
        },
      ],
    },
    released:
      "Hi Cal, Your post about applied AI engineers resonated with me. I built a refund review agent that, in an internal pilot, cut manual triage time by 35% on a sample of 200 requests. Open to connecting?",
  },
  link300: {
    limit: 300,
    writer:
      "Your post about applied AI engineers caught my eye. I built a refund review agent with human-in-the-loop routing that cut manual triage time by 35% in an internal pilot on 200 requests, relevant to the agentic platform you describe.",
    verifier: {
      items: [
        {
          id: "q1",
          spans: [
            {
              text: "Your post about applied AI engineers",
              scope: "target",
              verdict: "supported",
              refs: [
                {
                  id: "target:opportunity",
                  excerpt: "AI Engineer, Applied AI",
                },
              ],
            },
            {
              text: "caught my eye.",
              scope: "neutral",
              act: "intent",
              addressee: null,
            },
            {
              text: "I built a refund review agent with human-in-the-loop routing that cut manual triage time by 35% in an internal pilot on 200 requests,",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                  excerpt:
                    "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
                },
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                  excerpt:
                    "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
                },
              ],
            },
            {
              text: "relevant to",
              scope: "neutral",
              act: "intent",
              addressee: null,
            },
            {
              text: "the agentic platform you describe.",
              scope: "target",
              verdict: "supported",
              refs: [
                {
                  id: "target:opportunity",
                  excerpt: "agentic platform",
                },
              ],
            },
          ],
          relevance: "relevant",
          readability: "clear",
        },
      ],
    },
    released:
      "Hi Cal, Your post about applied AI engineers caught my eye. I built a refund review agent with human-in-the-loop routing that cut manual triage time by 35% in an internal pilot on 200 requests, relevant to the agentic platform you describe. Would love to connect and learn more about the role.",
  },
  noLink300: {
    limit: 300,
    writer:
      "Your post about applied AI engineers caught my eye. I built a refund review agent with human-in-the-loop routing; in an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
    verifier: {
      items: [
        {
          id: "q1",
          spans: [
            {
              text: "Your post about applied AI engineers",
              scope: "target",
              verdict: "supported",
              refs: [
                {
                  id: "target:opportunity",
                  excerpt: "AI Engineer, Applied AI",
                },
              ],
            },
            {
              text: "caught my eye.",
              scope: "neutral",
              act: "intent",
              addressee: null,
            },
            {
              text: "I built a refund review agent with human-in-the-loop routing;",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                  excerpt:
                    "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
                },
              ],
            },
            {
              text: "in an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                  excerpt:
                    "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
                },
              ],
            },
          ],
          relevance: "relevant",
          readability: "clear",
        },
      ],
    },
    released:
      "Hi Cal, Your post about applied AI engineers caught my eye. I built a refund review agent with human-in-the-loop routing; in an internal pilot it cut manual triage time by 35% on a sample of 200 requests. Would love to connect and learn more about the role.",
  },
  neutralReferenceLink300: {
    limit: 300,
    writer:
      "Your post about applied AI engineers caught my eye. I built a refund review agent with human-in-the-loop routing that cut manual triage time by 35% on an internal pilot of 200 requests, relevant to the agentic platform you describe.",
    verifier: {
      items: [
        {
          id: "q1",
          spans: [
            {
              text: "Your post about applied AI engineers caught my eye.",
              scope: "neutral",
              act: "greeting",
              addressee: null,
            },
            {
              text: "I built a refund review agent with human-in-the-loop routing that cut manual triage time by 35% on an internal pilot of 200 requests,",
              scope: "candidate",
              verdict: "supported",
              refs: [
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                  excerpt:
                    "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
                },
                {
                  id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                  excerpt:
                    "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
                },
              ],
            },
            {
              text: "relevant to",
              scope: "neutral",
              act: "intent",
              addressee: null,
            },
            {
              text: "the agentic platform you describe.",
              scope: "target",
              verdict: "supported",
              refs: [
                {
                  id: "target:opportunity",
                  excerpt: "agentic platform",
                },
              ],
            },
          ],
          relevance: "relevant",
          readability: "clear",
        },
      ],
    },
    released:
      "Hi Cal, Your post about applied AI engineers caught my eye. I built a refund review agent with human-in-the-loop routing that cut manual triage time by 35% on an internal pilot of 200 requests, relevant to the agentic platform you describe. Would love to connect and learn more about the role.",
  },
} as const;

// ALE-85 Q4 replay before retune 1 (2026-12-13, run 300-1, after commit b899255): the judge split the
// candidate clause mid-sentence and merged the link connective into the target span. The server
// rejected it with CLAIM_COVERAGE at span_clause on the first verification and released nothing.
export const mergedConnectiveReplay = {
  limit: 300,
  writer:
    "Your post about applied AI engineers caught my eye. I built a refund review agent with human-in-the-loop routing that cut manual triage time by 35% in an internal pilot on 200 requests, relevant to the agentic platform you describe.",
  verifier: {
    items: [
      {
        id: "q1",
        spans: [
          {
            text: "Your post about applied AI engineers",
            scope: "target",
            verdict: "supported",
            refs: [
              {
                opportunitySentence: 1,
              },
            ],
          },
          {
            text: "caught my eye.",
            scope: "neutral",
            act: "intent",
            addressee: null,
          },
          {
            text: "I built a refund review agent with human-in-the-loop routing",
            scope: "candidate",
            verdict: "supported",
            refs: [
              {
                id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111100",
                excerpt:
                  "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
              },
            ],
          },
          {
            text: "that cut manual triage time by 35% in an internal pilot on 200 requests,",
            scope: "candidate",
            verdict: "supported",
            refs: [
              {
                id: "evidence:ae550000-0000-4000-8000-000000000001.fact.11111111-1111-4111-8111-111111111101",
                excerpt:
                  "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
              },
            ],
          },
          {
            text: "relevant to the agentic platform you describe.",
            scope: "target",
            verdict: "supported",
            refs: [
              {
                opportunitySentence: 3,
              },
            ],
          },
        ],
        relevance: "relevant",
        readability: "clear",
      },
    ],
  },
} as const;
