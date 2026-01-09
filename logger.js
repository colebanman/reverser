import fs from 'fs';
import path from 'path';

/**
 * Debug logger that writes to a file, resetting each run
 */
export class AgentLogger {
  constructor(options = {}) {
    this.logFile = options.logFile || 'agent-debug.log';
    this.onLine = typeof options.onLine === 'function' ? options.onLine : null;
    this.stepCount = 0;
    this.startTime = Date.now();
    
    // In non-production, always enable full logging
    this.fullLogging = process.env.NODE_ENV !== 'production';
    
    // Add run divider to existing log file
    const divider = `\n\n${'='.repeat(80)}\nAGENT RUN: ${new Date().toISOString()}\n${'='.repeat(80)}\n`;
    this._writeRaw(divider);
    
    this.log('='.repeat(80));
    this.log('AGENT DEBUG LOG');
    this.log(`Started: ${new Date().toISOString()}`);
    this.log(`Full logging: ${this.fullLogging ? 'ENABLED (non-production)' : 'DISABLED (production)'}`);
    this.log('='.repeat(80));
  }

  _writeRaw(raw) {
    fs.appendFileSync(this.logFile, raw);
    if (this.onLine) {
      const lines = String(raw).split(/\r?\n/);
      for (const line of lines) {
        if (!line) continue;
        this.onLine(line);
      }
    }
  }

  /**
   * Get elapsed time since start
   */
  elapsed() {
    const ms = Date.now() - this.startTime;
    const seconds = (ms / 1000).toFixed(2);
    return `+${seconds}s`;
  }

  /**
   * Write a line to the log file
   */
  log(message) {
    const line = `[${this.elapsed()}] ${message}\n`;
    fs.appendFileSync(this.logFile, line);
    if (this.onLine) this.onLine(line.trimEnd());
  }

  /**
   * Log task start
   */
  logTaskStart(task, options) {
    this.log('');
    this.log('-'.repeat(80));
    this.log('TASK START');
    this.log('-'.repeat(80));
    this.log(`Task: ${task}`);
    this.log(`Options: ${JSON.stringify(options)}`);
    this.log('');
  }

  /**
   * Log a new step
   */
  logStepStart() {
    this.stepCount++;
    this.log('');
    this.log(`${'='.repeat(40)} STEP ${this.stepCount} ${'='.repeat(40)}`);
  }

  /**
   * Log tool call with full details
   */
  logToolCall(toolCall) {
    this.log('');
    this.log(`>>> TOOL CALL: ${toolCall.toolName}`);
    this.log(`    Tool Call ID: ${toolCall.toolCallId || 'N/A'}`);
    
    const input = toolCall.input || toolCall.args || {};
    
    if (toolCall.toolName === 'sandbox' || toolCall.toolName === 'network_sandbox') {
      this.log('    [CODE]');
      const code = input.code || '(empty)';
      // Indent code for readability
      const lines = code.split('\n');
      for (const line of lines) {
        this.log(`      ${line}`);
      }
      this.log('    [/CODE]');
    } else if (toolCall.toolName === 'find_element') {
      if (input.queries && Array.isArray(input.queries)) {
        this.log(`    Batch queries (${input.queries.length}):`);
        for (let i = 0; i < input.queries.length; i++) {
          this.log(`      ${i + 1}. "${input.queries[i]}"`);
        }
      } else {
        this.log(`    Query: "${input.query || '(undefined)'}"`);
      }
    } else if (toolCall.toolName === 'get_interactive_elements') {
      this.log('    (Fetching all interactive elements)');
    } else {
      this.log(`    Input: ${JSON.stringify(input, null, 2)}`);
    }
  }

  /**
   * Log tool result with full details
   */
  logToolResult(toolResult) {
    this.log('');
    this.log(`<<< TOOL RESULT: ${toolResult.toolName}`);
    this.log(`    Tool Call ID: ${toolResult.toolCallId || 'N/A'}`);
    
    const result = toolResult.result || toolResult.output;
    
    if (toolResult.toolName === 'find_element') {
      // Pretty print find_element results (single or batch)
      try {
        const parsed = typeof result === 'string' ? JSON.parse(result) : result;
        
        // Check if this is a batch result
        if (parsed.batch && parsed.results) {
          this.log('    [BATCH FIND ELEMENT RESULTS]');
          this.log(`    Total queries: ${parsed.total_queries}`);
          for (const [queryKey, queryResult] of Object.entries(parsed.results)) {
            this.log(`    --- ${queryKey}: "${queryResult.query || 'N/A'}" ---`);
            if (queryResult.error) {
              this.log(`      ❌ Error: ${queryResult.message || queryResult.error}`);
            } else if (queryResult.matches && Array.isArray(queryResult.matches)) {
              for (const match of queryResult.matches) {
                this.log(`      - UUID: ${match.uuid}`);
                this.log(`        Role: ${match.role || 'N/A'}`);
                this.log(`        Name: ${match.name || 'N/A'}`);
                this.log(`        Confidence: ${match.confidence || 'N/A'}`);
                if (match.warning) {
                  this.log(`        ⚠️  Warning: ${match.warning}`);
                }
              }
              this.log(`      Total matches: ${queryResult.matches.length}`);
            } else {
              this.log(`      (No matches)`);
            }
            if (queryResult.notes) {
              this.log(`      Notes: ${queryResult.notes}`);
            }
          }
          this.log('    [/BATCH FIND ELEMENT RESULTS]');
        } else {
          // Single query result (backward compatible)
          this.log('    [MATCHES]');
          if (parsed.matches && Array.isArray(parsed.matches)) {
            for (const match of parsed.matches) {
              this.log(`      - UUID: ${match.uuid}`);
              this.log(`        Role: ${match.role || 'N/A'}`);
              this.log(`        Name: ${match.name || 'N/A'}`);
              this.log(`        Confidence: ${match.confidence || 'N/A'}`);
              this.log(`        Why: ${match.why || 'N/A'}`);
              if (match.warning) {
                this.log(`        ⚠️  Warning: ${match.warning}`);
              }
            }
            this.log(`    Total: ${parsed.matches.length} matches`);
          } else {
            this.log(`      (No matches array)`);
          }
          if (parsed.notes) {
            this.log(`    Notes: ${parsed.notes}`);
          }
          if (parsed.error) {
            this.log(`    ❌ Error: ${parsed.message || parsed.error}`);
          }
          this.log('    [/MATCHES]');
        }
      } catch {
        // Not JSON, log as-is
        this.log(`    Result: ${String(result).slice(0, 500)}`);
      }
    } else if (toolResult.toolName === 'get_interactive_elements') {
      try {
        const parsed = typeof result === 'string' ? JSON.parse(result) : result;
        if (parsed.elements && Array.isArray(parsed.elements)) {
          this.log(`    [INTERACTIVE ELEMENTS] Found ${parsed.elements.length} elements`);
          for (const el of parsed.elements.slice(0, 20)) {
            this.log(`      - ${el.uuid}: <${el.role} name='${el.name}'>`);
          }
          if (parsed.elements.length > 20) {
            this.log(`      ... and ${parsed.elements.length - 20} more`);
          }
        } else {
          this.log(`    Result: ${JSON.stringify(result).slice(0, 500)}`);
        }
      } catch {
        this.log(`    Result: ${String(result).slice(0, 500)}`);
      }
    } else if (toolResult.toolName === 'sandbox' || toolResult.toolName === 'network_sandbox') {
      const toolLabel = toolResult.toolName === 'network_sandbox' ? 'NETWORK_SANDBOX RESULT' : 'SANDBOX RESULT';
      this.log(`    [${toolLabel}]`);
      if (typeof result === 'string') {
        const lines = result.split('\n');
        // In non-production, log all lines; in production, limit to 20
        const maxLines = this.fullLogging ? lines.length : 20;
        for (const line of lines.slice(0, maxLines)) {
          this.log(`      ${line}`);
        }
        if (lines.length > maxLines) {
          this.log(`      ... (${lines.length - maxLines} more lines)`);
        }
      } else {
        // In non-production, log full JSON; in production, truncate
        const jsonStr = JSON.stringify(result, null, 2);
        if (this.fullLogging) {
          this.log(`      ${jsonStr}`);
        } else {
          this.log(`      ${jsonStr.slice(0, 2000)}`);
          if (jsonStr.length > 2000) {
            this.log(`      ... (truncated, ${jsonStr.length - 2000} more chars)`);
          }
        }
      }
      this.log(`    [/${toolLabel}]`);
    } else {
      // In non-production, log full result; in production, truncate
      const jsonStr = JSON.stringify(result, null, 2);
      if (this.fullLogging) {
        this.log(`    Result: ${jsonStr}`);
      } else {
        this.log(`    Result: ${jsonStr.slice(0, 500)}`);
      }
    }
  }

  /**
   * Log agent text output
   */
  logAgentText(text) {
    if (!text) return;
    this.log('');
    this.log('--- AGENT TEXT ---');
    const lines = text.split('\n');
    for (const line of lines) {
      this.log(`  ${line}`);
    }
    this.log('--- /AGENT TEXT ---');
  }

  /**
   * Log step finish with metadata
   */
  logStepFinish(data) {
    const { finishReason, usage } = data;
    this.log('');
    this.log(`Step ${this.stepCount} finished`);
    this.log(`  Finish reason: ${finishReason || 'N/A'}`);
    if (usage) {
      // AI SDK v5 usage structure
      const promptTokens = usage.promptTokens || usage.inputTokens || 0;
      const completionTokens = usage.completionTokens || usage.outputTokens || 0;
      const totalTokens = usage.totalTokens || (promptTokens + completionTokens) || 0;
      this.log(`  Tokens - Prompt: ${promptTokens}, Completion: ${completionTokens}, Total: ${totalTokens}`);
    }
  }

  /**
   * Log an error
   */
  logError(error, context = '') {
    this.log('');
    this.log(`❌ ERROR ${context ? `(${context})` : ''}`);
    this.log(`  Message: ${error.message || error}`);
    if (error.stack) {
      this.log('  Stack:');
      const lines = error.stack.split('\n').slice(0, 10);
      for (const line of lines) {
        this.log(`    ${line}`);
      }
    }
  }

  /**
   * Log task completion
   */
  logTaskEnd(result) {
    this.log('');
    this.log('='.repeat(80));
    this.log('TASK COMPLETE');
    this.log('='.repeat(80));
    this.log(`Total steps: ${this.stepCount}`);
    this.log(`Duration: ${this.elapsed()}`);
    this.log(`Finish reason: ${result?.finishReason || 'N/A'}`);
    if (result?.usage) {
      this.log(`Total tokens: ${result.usage.totalTokens || 0}`);
    }
    this.log('');
    this.log('Final text:');
    this.log(result?.text || '(no text)');
    this.log('');
    this.log('='.repeat(80));
  }

  /**
   * Log raw data (for debugging)
   */
  logRaw(label, data) {
    this.log('');
    this.log(`[RAW] ${label}:`);
    try {
      const str = JSON.stringify(data, null, 2);
      const lines = str.split('\n').slice(0, 50);
      for (const line of lines) {
        this.log(`  ${line}`);
      }
      if (str.split('\n').length > 50) {
        this.log('  ... (truncated)');
      }
    } catch {
      this.log(`  ${String(data).slice(0, 1000)}`);
    }
  }
}

export default AgentLogger;
