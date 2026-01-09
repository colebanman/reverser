import { z } from 'zod';
import { generateText, tool } from 'ai';
import { AXTreeBuilder } from '../ax-tree.js';
import { elementStore } from '../element-store.js';

const GET_INTERACTIVE_ELEMENTS_SYSTEM_PROMPT = `You are a web page analyzer. Given an accessibility tree (AXTree) in HTML-like format, identify and describe all interactive elements.

Each interactive element has a ref='UUID' attribute. For each element, provide its UUID, role, name, and a brief description.

Return ONLY a JSON object:
{
  "elements": [
    { "uuid": "the-uuid-here", "role": "button", "name": "element name", "description": "what it does" }
  ]
}

Focus on actionable controls. Never return any text other than the JSON object.`;

/**
 * Create the get_interactive_elements AI SDK tool
 * @param {BrowserLauncher} launcher - The browser launcher instance
 * @param {Object} [options] - Optional configuration
 * @returns {Object} AI SDK v5 tool definition
 */
export function createGetInteractiveElementsTool(launcher, options = {}) {
  const model = options.model || 'google/gemini-2.5-flash-lite';
  return tool({
    description: `Identify and describe all interactive elements on the current page. Returns element UUIDs, roles, names, and descriptions. This is useful for getting an overview of the page's capabilities and finding relevant elements for interaction.`,
    inputSchema: z.object({}),
    execute: async () => {
      // Ensure browser is launched
      await launcher.ensureLaunched();
      
      // Get current URL first for context
      const currentUrl = await launcher.getCurrentUrl();
      elementStore.setContext(currentUrl);
      
      // Build AXTree
      const builder = new AXTreeBuilder(launcher.client, elementStore);
      await builder.build(false);
      
      // Get compact AXTree HTML
      const axTreeHtml = builder.toString(true);
      
      try {
        const { text } = await generateText({
          model,
          system: GET_INTERACTIVE_ELEMENTS_SYSTEM_PROMPT,
          prompt: `<page_structure>${axTreeHtml}</page_structure>`,
          temperature: 0,
          maxOutputTokens: 2048
        });

        if (!text) {
          return JSON.stringify({ error: true, message: 'AI SDK returned empty response' });
        }
        
        try {
          return text; // Should be the JSON string
        } catch {
          return JSON.stringify({ error: true, message: 'Failed to parse AI response' });
        }
      } catch (err) {
        return JSON.stringify({ error: true, message: err.message });
      }
    }
  });
}

export default createGetInteractiveElementsTool;
