/**
 * One map for the skills a user has shown and the skills a question asks about. Sharing a
 * category lets an answer say "not Python, but Node.js, another backend technology". Categories
 * are listed from the most specific to the broadest; the first one two skills share is used.
 */
const CATEGORY_LABELS = {
  ai_coding: "AI coding tool",
  vector_db: "vector database",
  llm: "AI model platform",
  ai_framework: "AI framework",
  ml: "machine learning framework",
  bi: "BI tool",
  warehouse: "data warehouse",
  sql_db: "SQL database",
  nosql: "NoSQL database",
  streaming: "messaging and streaming tool",
  orchestration: "data pipeline tool",
  data: "data engineering technology",
  mobile: "mobile technology",
  frontend: "frontend technology",
  backend: "backend technology",
  containers: "container technology",
  iac: "infrastructure-as-code tool",
  ci: "CI/CD tool",
  monitoring: "monitoring tool",
  cloud: "cloud platform",
  testing: "testing tool",
  finance: "finance system",
  crm: "CRM system",
  database: "database technology",
} as const;
type Category = keyof typeof CATEGORY_LABELS;
const ORDER = Object.keys(CATEGORY_LABELS) as Category[];

type Skill = { name: string; match: RegExp; categories: readonly Category[] };
const skill = (
  categories: Category | readonly Category[],
  name: string,
  /** Case-sensitive, because names such as Go, React and Spark are also ordinary words. */
  pattern: string,
): Skill => ({
  name,
  match: new RegExp(
    `(?<![\\p{L}\\p{N}.#+-])(?:${pattern})(?![\\p{L}\\p{N}#+])`,
    "u",
  ),
  categories: [categories].flat(),
});

const SKILLS: readonly Skill[] = [
  // Languages and backend
  skill("backend", "Node.js", "[Nn]ode\\.?\\s?(?:js|JS)|NodeJS|Node"),
  skill(["frontend", "backend"], "TypeScript", "TypeScript"),
  skill(["frontend", "backend"], "JavaScript", "JavaScript"),
  skill("backend", "Express", "Express(?:\\.?js|JS)?"),
  skill("backend", "NestJS", "Nest\\.?(?:js|JS)"),
  skill(["ml", "data", "backend"], "Python", "[Pp]ython|PYTHON"),
  skill("backend", "Django", "Django"),
  skill("backend", "Flask", "Flask"),
  skill("backend", "FastAPI", "Fast\\s?API"),
  skill("backend", "Java", "Java|JAVA"),
  skill("backend", "Spring Boot", "Spring(?:\\s?Boot| Framework)"),
  skill("backend", "Kotlin", "Kotlin"),
  skill("backend", "Go", "Golang|Go(?!\\s+(?:to|live|through|back|on|from))"),
  skill("backend", "Rust", "Rust"),
  skill("backend", "Ruby on Rails", "Ruby on Rails|Rails"),
  skill("backend", "Ruby", "Ruby(?! on Rails)"),
  skill("backend", "PHP", "PHP"),
  skill("backend", "Laravel", "Laravel"),
  skill("backend", "C#", "C#"),
  skill("backend", ".NET", "(?:ASP)?\\.NET(?: Core)?"),
  skill("backend", "C++", "C\\+\\+"),
  skill("backend", "Scala", "Scala"),
  skill("backend", "Elixir", "Elixir"),
  // Frontend and mobile
  skill("frontend", "React", "React(?:\\.?js|JS)?(?! Native)"),
  skill("frontend", "Next.js", "Next\\.?(?:js|JS)"),
  skill("frontend", "Vue", "Vue(?:\\.?js|JS)?"),
  skill("frontend", "Angular", "Angular(?:JS)?"),
  skill("frontend", "Svelte", "Svelte(?:Kit)?"),
  skill("frontend", "Tailwind CSS", "Tailwind(?: CSS)?"),
  skill("mobile", "React Native", "React Native"),
  skill("mobile", "Flutter", "Flutter"),
  skill("mobile", "Swift", "Swift(?:UI)?"),
  // Databases and data
  skill(["sql_db", "database"], "Postgres", "[Pp]ostgre(?:s|SQL|sql)"),
  skill(["sql_db", "database"], "MySQL", "My\\s?SQL|mysql"),
  skill(
    ["sql_db", "database"],
    "SQL Server",
    "(?:MS |Microsoft )?SQL Server|MSSQL",
  ),
  skill(["sql_db", "database"], "SQLite", "SQLite"),
  skill(["sql_db", "database"], "Supabase", "Supabase"),
  skill(["warehouse", "sql_db"], "Snowflake", "[Ss]nowflake"),
  skill(["warehouse", "sql_db"], "BigQuery", "Big\\s?Query"),
  skill(["warehouse", "sql_db"], "Redshift", "Redshift"),
  skill(["warehouse", "data"], "Databricks", "Databricks"),
  skill(["nosql", "database"], "MongoDB", "Mongo(?:DB)?"),
  skill(["nosql", "database"], "DynamoDB", "Dynamo(?:DB)?"),
  skill(["nosql", "database"], "Redis", "Redis"),
  skill(["nosql", "database"], "Cassandra", "Cassandra"),
  skill("vector_db", "Pinecone", "Pinecone"),
  skill("vector_db", "pgvector", "pgvector"),
  skill("vector_db", "Weaviate", "Weaviate"),
  skill("streaming", "Kafka", "(?:Apache )?[Kk]afka"),
  skill("streaming", "RabbitMQ", "RabbitMQ"),
  skill("streaming", "Kinesis", "Kinesis"),
  skill("streaming", "Pub/Sub", "Pub/?Sub"),
  skill(["streaming", "data"], "Flink", "Flink"),
  skill("data", "Spark", "(?:Apache )?Spark|PySpark"),
  skill("data", "dbt", "dbt"),
  skill(["orchestration", "data"], "Airflow", "Airflow"),
  skill(["orchestration", "data"], "Dagster", "Dagster"),
  skill("bi", "Tableau", "Tableau"),
  skill("bi", "Looker", "Looker(?: Studio)?"),
  skill("bi", "Power BI", "Power\\s?BI"),
  skill("bi", "Metabase", "Metabase"),
  // AI
  skill("ai_coding", "Claude Code", "Claude Code"),
  skill("ai_coding", "Cursor", "Cursor"),
  skill("ai_coding", "GitHub Copilot", "(?:GitHub )?Copilot"),
  skill("ai_coding", "Codex", "Codex"),
  skill("llm", "Claude", "Claude(?! Code)"),
  skill("llm", "OpenAI", "OpenAI|GPT(?:-\\w+)?|ChatGPT"),
  skill("llm", "Gemini", "Gemini"),
  skill("llm", "Llama", "Llama"),
  skill("ai_framework", "LangChain", "LangChain"),
  skill("ai_framework", "LangGraph", "LangGraph"),
  skill("ai_framework", "LlamaIndex", "LlamaIndex"),
  skill("ai_framework", "CrewAI", "CrewAI"),
  skill("ml", "PyTorch", "PyTorch"),
  skill("ml", "TensorFlow", "TensorFlow"),
  skill("ml", "scikit-learn", "scikit-learn|sklearn"),
  // Infrastructure
  skill("cloud", "AWS", "AWS|Amazon Web Services"),
  skill("cloud", "Google Cloud", "GCP|Google Cloud(?: Platform)?"),
  skill("cloud", "Azure", "(?:Microsoft )?Azure"),
  skill("containers", "Docker", "Docker"),
  skill("containers", "Kubernetes", "[Kk]ubernetes|[Kk]8s|K8S"),
  skill("containers", "ECS", "ECS"),
  skill("iac", "Terraform", "Terraform"),
  skill("iac", "CloudFormation", "CloudFormation"),
  skill("iac", "Pulumi", "Pulumi"),
  skill("ci", "GitHub Actions", "GitHub Actions"),
  skill("ci", "Jenkins", "Jenkins"),
  skill("ci", "GitLab CI", "GitLab CI(?:/CD)?"),
  skill("ci", "CircleCI", "CircleCI"),
  skill("monitoring", "Datadog", "Datadog"),
  skill("monitoring", "Grafana", "Grafana"),
  skill("monitoring", "Prometheus", "Prometheus"),
  skill("monitoring", "Sentry", "Sentry"),
  skill("monitoring", "Splunk", "Splunk"),
  skill("testing", "Playwright", "Playwright"),
  skill("testing", "Cypress", "Cypress"),
  skill("testing", "Selenium", "Selenium"),
  skill("testing", "Jest", "Jest"),
  skill("testing", "Vitest", "Vitest"),
  skill("testing", "pytest", "[Pp]ytest"),
  // Business systems
  skill("finance", "NetSuite", "NetSuite"),
  skill("finance", "QuickBooks", "QuickBooks|QBO"),
  skill("finance", "Sage Intacct", "(?:Sage )?Intacct"),
  skill("finance", "SAP", "SAP"),
  skill("finance", "Ramp", "Ramp"),
  skill("crm", "Salesforce", "Salesforce"),
  skill("crm", "HubSpot", "HubSpot"),
];

/** The known skills a text names. */
export const skillsIn = (text: string) =>
  SKILLS.filter(({ match }) => match.test(text));

/** The one known skill a short phrase consists of, in any capitalisation. */
export function knownSkill(phrase: string) {
  const text = phrase.trim();
  return SKILLS.find(({ match, name }) => {
    if (name.toLowerCase() === text.toLowerCase()) return true;
    const found = new RegExp(match.source, "iu").exec(text);
    return found?.[0] === text;
  });
}

/** What two different skills have in common, such as "backend technology". */
export function sharedCategory(a: Skill, b: Skill) {
  if (a === b) return undefined;
  const shared = ORDER.find(
    (category) =>
      a.categories.includes(category) && b.categories.includes(category),
  );
  return shared && CATEGORY_LABELS[shared];
}
