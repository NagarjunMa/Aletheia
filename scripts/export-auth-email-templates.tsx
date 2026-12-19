/**
 * Writes the Supabase Auth email templates to supabase/templates. Run after
 * changing emails/auth.tsx or the shared layout, then paste each file into the
 * Supabase dashboard (see supabase/templates/README.md).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUTH_TEMPLATES, renderAuthTemplate } from "../emails/auth-templates";

async function main() {
  const directory = join(process.cwd(), "supabase", "templates");
  mkdirSync(directory, { recursive: true });
  for (const { file, element } of AUTH_TEMPLATES) {
    writeFileSync(join(directory, file), await renderAuthTemplate(element));
    process.stdout.write(`wrote supabase/templates/${file}\n`);
  }
}

void main();
