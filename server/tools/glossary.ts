import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineTool, recordUrl } from "./types.ts";

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../knowledge/glossary.md");

export type GlossaryEntry = { slug: string; term: string; text: string };

// One entry per "## " section, read on every call so edits apply at once.
export function readGlossary(): GlossaryEntry[] {
  const markdown = fs.readFileSync(FILE, "utf8");
  return markdown
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [title, ...body] = section.split("\n");
      const term = title.trim();
      return { slug: term.toLowerCase().replace(/[^a-z0-9]+/g, "-"), term, text: body.join("\n").trim() };
    });
}

const words = (text: string) => new Set(text.toLowerCase().match(/[a-zæøå0-9]+/g) ?? []);

export const glossaryTools = [
  defineTool({
    name: "search_glossary",
    title: "Search the company glossary",
    description:
      "Searches the company's own definitions: what counts as revenue, receivables, overdue, VAT handling, quarters, locked periods, which account a purchase goes to. Use it before answering a question that depends on a definition. Returns the best matching entries.",
    input: z.object({
      query: z.string().min(1).max(200).describe("Words to look for, e.g. \"revenue\" or \"office furniture\""),
    }),
    hints: { readOnly: true },
    handler: (input) => {
      const query = words(input.query);
      const scored = readGlossary()
        .map((entry) => {
          const termWords = words(entry.term);
          const bodyWords = words(entry.text);
          let score = 0;
          for (const word of query) score += (termWords.has(word) ? 3 : 0) + (bodyWords.has(word) ? 1 : 0);
          return { entry, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      return {
        entries: scored.map(({ entry }) => ({ term: entry.term, text: entry.text, url: recordUrl("glossary", entry.slug) })),
        count: scored.length,
      };
    },
  }),
];
