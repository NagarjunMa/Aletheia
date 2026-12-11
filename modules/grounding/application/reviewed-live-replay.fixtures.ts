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
