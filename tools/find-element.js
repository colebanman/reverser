import { z } from 'zod';
import { generateText, tool } from 'ai';
import { AXTreeBuilder } from '../ax-tree.js';
import { elementStore } from '../element-store.js';

const FIND_ELEMENT_SYSTEM_PROMPT = `Identify interactive elements (ref='UUID') matching the search query from the AXTree. 

Return ONLY a JSON object:
{
  "matches": [
    { "uuid": "UUID", "role": "role", "name": "name", "confidence": 0.95, "why": "reason" }
  ],
  "notes": "context"
}

Never return prose.`;

export function createFindElementTool(launcher, options = {}) {
  const model = options.model || 'google/gemini-2.5-flash-lite';
  return tool({
    description: `Search the current page for interactive elements matching descriptions. Returns element UUIDs that can be used with sandbox helpers.`,
    inputSchema: z.object({
      query: z.string().optional().describe('Search query'),
      queries: z.array(z.string()).optional().describe('Batch queries')
    }),
    execute: async ({ query, queries } = {}) => {
      const isBatch = queries && Array.isArray(queries) && queries.length > 0;
      const searchQueries = isBatch ? queries : [query];
      
      await launcher.ensureLaunched();
      const currentUrl = await launcher.getCurrentUrl();
      elementStore.setContext(currentUrl);
      
      const builder = new AXTreeBuilder(launcher.client, elementStore);
      await builder.build(false);
      const axTreeHtml = builder.toString(true);
      
      const results = {};
      for (let i = 0; i < searchQueries.length; i++) {
        const searchQuery = searchQueries[i];
        const queryKey = isBatch ? `query_${i + 1}` : 'query';
        try {
          const { text } = await generateText({
            model,
            system: FIND_ELEMENT_SYSTEM_PROMPT,
            prompt: `<page_structure>${axTreeHtml}</page_structure>\n<search_query>${searchQuery}</search_query>`,
            temperature: 0
          });
          // Some models wrap JSON in ``` fences; strip them before parsing.
          const cleaned = text
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/```$/, '')
            .trim();
          results[queryKey] = JSON.parse(cleaned);
        } catch (err) {
          results[queryKey] = { error: true, message: err.message };
        }
      }
      return JSON.stringify(isBatch ? results : results.query, null, 2);
    }
  });
}
export default createFindElementTool;
