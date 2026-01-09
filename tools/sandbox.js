import { z } from 'zod';
import { tool } from 'ai';
import { executeSandbox } from '../cdp-sandbox.js';
import { elementStore } from '../element-store.js';
import { WorkflowSaver } from '../workflow-saver.js';

const SANDBOX_DOCS = `Execute JavaScript code in a unified browser + network sandbox.
You have full access to browser automation (CDP) AND network reverse-engineering (axios + networkLog).
Available helpers: click(uuid), type(uuid, text), pressKey(key), clearInput(uuid), ensureFocus(uuid), selectOption(uuid, text), navigate(url), scroll(dir, amount), getOuterHTML(uuid), waitFor(ms), evaluate(expr), waitForCondition(expr), fetchInBrowser(url), replayRequest(entry).
Network helpers: networkLog.all, networkLog.filtered, findRequests(criteria), getResponseJson(entry), toAxiosConfig(entry), axios, defineInput(name, default), defineOutput(name, val), saveWorkflow(spec).`;

export function createSandboxTool(launcher, options = {}) {
  const workflowSaver = new WorkflowSaver(options);
  const globalStore = new Map();

  return tool({
    description: SANDBOX_DOCS,
    inputSchema: z.object({
      code: z.string().describe('JavaScript code to execute')
    }),
    execute: async ({ code }) => {
      try {
        const isBrowserCode = /\b(navigate|click|type|clearInput|pressKey|selectOption|getOuterHTML|waitFor|evaluate|networkLog)\b/.test(code);
        if (isBrowserCode) await launcher.ensureLaunched();
        const networkLog = launcher.getNetworkLog();
        const saveHandlers = {
          saveWorkflow: async (params) => workflowSaver.saveWorkflow(params)
        };
        const result = await executeSandbox(code, { protocol: launcher.protocol, elementStore, networkLog, saveHandlers, globalStore });
        return typeof result === 'object' ? result : { result };
      } catch (error) {
        return { error: true, message: error.message };
      }
    }
  });
}
export default createSandboxTool;
