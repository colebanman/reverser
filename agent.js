import 'dotenv/config';
import { streamText, stepCountIs } from 'ai';
import { BrowserLauncher } from './browser-launcher.js';
import { ExtensionLauncher } from './extension-launcher.js';
import { createFindElementTool } from './tools/find-element.js';
import { createSandboxTool } from './tools/sandbox.js';
import { createGetInteractiveElementsTool } from './tools/get-interactive-elements.js';
import { createReportFindingTool } from './tools/report-finding.js';
import { AgentLogger } from './logger.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Read system prompt from prompt.txt
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const systemPrompt = fs.readFileSync(path.join(__dirname, 'prompt.txt'), 'utf8');

/**
 * Run the Reverser agent with a given task
 * @param {string} task - The bug bounty task to accomplish
 */
async function runAgent(task, options = {}) {
  const {
    maxSteps = 50,
    headless = false,
    verbose = true,
    primaryModel = 'google/gemini-3-flash',
    findElementModel = 'google/gemini-2.5-flash-lite'
  } = options;

  const logger = new AgentLogger({ logFile: 'reverser-debug.log' });
  logger.logTaskStart(task, { maxSteps, headless, verbose });

  const useExtension = process.env.USE_EXTENSION === 'true' || options.useExtension === true;
  
  const userDataDir = path.resolve(__dirname, 'chrome-data');
  if (!fs.existsSync(userDataDir)) {
    fs.mkdirSync(userDataDir, { recursive: true });
  }

  let launcher;
  if (useExtension) {
    launcher = new ExtensionLauncher({
      port: process.env.CDP_PORT || 9222
    });
  } else {
    launcher = new BrowserLauncher({
      headless,
      userDataDir,
      chromeFlags: headless ? ['--headless=new', '--disable-blink-features=AutomationControlled'] : []
    });
  }

  const cleanup = async () => {
    if (launcher.isLaunched) {
      try { await launcher.close(); } catch (e) {}
    }
  };

  const onExit = () => cleanup().finally(() => process.exit());
  process.once('SIGINT', onExit);
  process.once('SIGTERM', onExit);

  try {
    // Tools definition
    const tools = {
      find_element: createFindElementTool(launcher, { model: findElementModel }),
      sandbox: createSandboxTool(launcher),
      get_interactive_elements: createGetInteractiveElementsTool(launcher, { model: findElementModel }),
      report_finding: createReportFindingTool()
    };

    if (verbose) console.log(`Starting Reverser with task: "${task}"`);
    if (verbose) console.log(`Model: ${primaryModel}`);

    if (useExtension) {
      process.stdout.write('⏳ Searching for Chrome extension CDP Bridge...');
      const connectionTimer = setInterval(() => {
        process.stdout.write('.');
      }, 500);
      
      try {
        await launcher.ensureLaunched();
        clearInterval(connectionTimer);
        console.log(' ✅ Connected!');
      } catch (err) {
        clearInterval(connectionTimer);
        console.log(' ❌ Failed.');
        throw err;
      }
    }

    let stepCount = 0;
    const startTime = Date.now();
    const steps = [];
    
    if (verbose) console.log(`\n[${new Date().toISOString()}] Starting streamText with reasoning enabled...`);
    
    // Use streamText for real-time visibility
    const streamResult = streamText({
      model: primaryModel,
      tools,
      stopWhen: stepCountIs(maxSteps),
      system: systemPrompt,
      prompt: task,
      // Enable reasoning/thinking for Gemini models
      providerOptions: {
        google: {
          thinkingConfig: {
            thinkingBudget: 4096,  // Limit thinking to avoid long waits
            includeThoughts: true,
          },
        },
      },
      onStepFinish({ text, toolCalls, toolResults, finishReason, usage, reasoning, reasoningDetails }) {
        stepCount++;
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        
        logger.logStepStart();
        steps.push({ text, toolCalls, toolResults, finishReason, usage });
        
        if (verbose) {
          console.log(`\n${'='.repeat(60)}`);
          console.log(`[Step ${stepCount}] +${elapsed}s | Reason: ${finishReason}`);
          console.log('='.repeat(60));
        }
        
        // Log reasoning/thinking if available
        if (reasoning) {
          const reasoningStr = typeof reasoning === 'string' ? reasoning : JSON.stringify(reasoning);
          if (verbose) console.log(`  [Reasoning] ${reasoningStr.slice(0, 500)}${reasoningStr.length > 500 ? '...' : ''}`);
          logger.log(`[REASONING] ${reasoningStr}`);
        }
        if (reasoningDetails) {
          const detailsStr = typeof reasoningDetails === 'string' ? reasoningDetails : JSON.stringify(reasoningDetails);
          if (verbose) console.log(`  [Reasoning Details] ${detailsStr.slice(0, 300)}`);
        }
        
        if (text) {
          logger.logAgentText(text);
          if (verbose) console.log(`  [Agent Text] ${text.slice(0, 500)}${text.length > 500 ? '...' : ''}`);
        }
        
        if (toolCalls && toolCalls.length > 0) {
          for (const tc of toolCalls) {
            logger.logToolCall(tc);
            const input = tc.input || tc.args || {};
            if (verbose) {
              console.log(`  [Tool Call] ${tc.toolName}`);
              if (tc.toolName === 'sandbox') {
                const code = input.code || '';
                console.log(`    Code: ${code.slice(0, 200)}${code.length > 200 ? '...' : ''}`);
              } else if (tc.toolName === 'find_element') {
                console.log(`    Query: "${input.query || input.queries?.join(', ') || '?'}"`);
              }
            }
          }
        }
        
        if (toolResults && toolResults.length > 0) {
          for (const tr of toolResults) {
            logger.logToolResult(tr);
            if (verbose) {
              const rawResult = tr.result ?? tr.output ?? '(no result)';
              const resultStr = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult);
              console.log(`  [Tool Result] ${tr.toolName}: ${resultStr.slice(0, 300)}${resultStr.length > 300 ? '...' : ''}`);
            }
          }
        }
        
        if (verbose) {
          console.log(`  [Usage] Prompt: ${usage?.promptTokens || 0}, Completion: ${usage?.completionTokens || 0}`);
          console.log(`[Step ${stepCount}] Complete.`);
        }
        
        logger.logStepFinish({ finishReason, usage });
      }
    });

    // Stream and log in real-time
    if (verbose) console.log('\n--- Streaming output ---\n');
    
    let currentText = '';
    let reasoningBuffer = '';
    
    for await (const part of streamResult.fullStream) {
      switch (part.type) {
        case 'reasoning':
          // Reasoning/thinking output
          reasoningBuffer += part.text || '';
          if (verbose && part.text) {
            process.stdout.write(`[THINK] ${part.text}`);
          }
          break;
        case 'text-delta':
          currentText += part.text || '';
          if (verbose && part.text) {
            process.stdout.write(part.text);
          }
          break;
        case 'tool-call':
          if (verbose) {
            console.log(`\n[TOOL] ${part.toolName} called`);
          }
          break;
        case 'tool-result':
          if (verbose) {
            const rawResult = part.result ?? part.output ?? '(no result)';
            const resultStr = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult);
            console.log(`[RESULT] ${part.toolName}: ${(resultStr || '').slice(0, 150)}...`);
          }
          break;
        case 'step-finish':
          if (verbose) {
            console.log(`\n[STEP COMPLETE] Reason: ${part.finishReason}`);
          }
          break;
        case 'error':
          console.error(`[STREAM ERROR] ${part.error}`);
          break;
      }
    }
    
    // Get final results
    const finalText = await streamResult.text;
    const finishReason = await streamResult.finishReason;
    const usage = await streamResult.usage;
    
    if (verbose) {
      console.log(`\n${'='.repeat(60)}`);
      console.log(`[${new Date().toISOString()}] Stream completed after ${stepCount} steps`);
      console.log(`[Result] finishReason: ${finishReason}`);
      console.log('='.repeat(60));
    }

    const finalResult = {
      text: finalText,
      steps: stepCount,
      finishReason,
      usage
    };

    logger.logTaskEnd(finalResult);
    return finalResult;

  } catch (error) {
    logger.logError(error, 'agent execution');
    console.error(`\n[${new Date().toISOString()}] Agent error:`, error.message);
    console.error('Full error:', error);
    throw error;
  } finally {
    process.off('SIGINT', onExit);
    process.off('SIGTERM', onExit);
    await cleanup();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('Usage: node agent.js "<bug bounty task>" [--extension]');
    process.exit(0);
  }
  
  const extensionFlag = args.includes('--extension');
  const task = args.filter(a => a !== '--extension').join(' ');
  
  try {
    const result = await runAgent(task, { 
      headless: false,
      useExtension: extensionFlag
    });
    console.log('\n=== Final Result ===\n');
    console.log(result.text || '(No final text output)');
    console.log(`\nSteps: ${result.steps}, Finish Reason: ${result.finishReason}`);
  } catch (err) {
    console.error('Failed:', err.message);
    process.exit(1);
  }
}

// More robust check for main module in ESM/Bun
const isMain = () => {
  if (typeof process === 'undefined' || !process.argv || !process.argv[1]) return false;
  try {
    const scriptPath = path.resolve(fileURLToPath(import.meta.url));
    const argvPath = path.resolve(process.argv[1]);
    return scriptPath === argvPath || 
           scriptPath.replace(/\.js$/, '') === argvPath.replace(/\.js$/, '') ||
           scriptPath.toLowerCase() === argvPath.toLowerCase();
  } catch (e) {
    return false;
  }
};

if (isMain()) {
  main();
}

export { runAgent };
