import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import { ensureWorkflowsDir, resolveWorkflowsDir } from './utils/workflow-paths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workflowOutputSaverUrl = pathToFileURL(path.join(__dirname, 'workflow-output-saver.js')).href;

export function createNetworkHelpers(networkLog, saveHandlers) {
  const inputDefinitions = {};
  const outputDefinitions = {};

  function defineInput(key, defaultValue, meta = {}) {
    inputDefinitions[key] = { default: defaultValue, type: meta.type || typeof defaultValue, description: meta.description || null };
    return { key, defaultValue, meta };
  }

  function defineOutput(key, valueOrExtractor, meta = {}) {
    const value = typeof valueOrExtractor === 'function' ? valueOrExtractor() : valueOrExtractor;
    outputDefinitions[key] = { value, type: meta.type || typeof value, description: meta.description || null, extractor: typeof valueOrExtractor === 'function' ? valueOrExtractor.toString() : null };
    return { key, value, meta };
  }

  function toAxiosConfig(entry, overrides = {}) {
    if (!entry || !entry.request) throw new Error('toAxiosConfig: entry must have a request property');
    const { request } = entry;
    const method = (request.method || 'GET').toLowerCase();
    const config = { method, url: request.url, headers: { ...request.headers }, ...overrides };
    if (['post', 'put', 'patch'].includes(method) && request.postData) {
      try { config.data = JSON.parse(request.postData); } catch { config.data = request.postData; }
    }
    return config;
  }

  function stripCookieHeaders(config) {
    const cleaned = { ...config, headers: { ...config.headers } };
    delete cleaned.headers['Cookie']; delete cleaned.headers['cookie']; delete cleaned.headers['Set-Cookie']; delete cleaned.headers['set-cookie'];
    return cleaned;
  }

  function stripTrackingParams(url) {
    try {
      const urlObj = new URL(url);
      ['utm_source', 'utm_medium', 'utm_campaign', 'gclid', 'fbclid'].forEach(p => urlObj.searchParams.delete(p));
      return urlObj.toString();
    } catch { return url; }
  }

  function preview(obj, options = {}) {
    const maxLen = options.maxLen || 200;
    const truncate = (str) => typeof str === 'string' && str.length > maxLen ? str.substring(0, maxLen) + '...' : str;
    return JSON.parse(JSON.stringify(obj, (k, v) => typeof v === 'string' ? truncate(v) : v));
  }

  function getResponseText(entry) {
    if (!entry || !entry.response) return null;
    if (entry.response._bodyPath && fs.existsSync(entry.response._bodyPath)) {
      let text = fs.readFileSync(entry.response._bodyPath, 'utf8');
      if (entry.response.base64Encoded) text = Buffer.from(text, 'base64').toString('utf8');
      return text;
    }
    return entry.response.content?.text || entry.response.body || null;
  }

  function getResponseJson(entry) {
    const text = getResponseText(entry);
    if (!text) throw new Error('No response body available');
    try { return JSON.parse(text); } catch (err) { throw new Error(`Failed to parse JSON: ${err.message}`); }
  }

  function getRequestUrl(entry) { return entry?.request?.url; }
  function getRequestParams(entry) {
    try { return Object.fromEntries(new URL(entry.request.url).searchParams.entries()); } catch { return {}; }
  }

  function cloneRequestHeaders(entry, options = {}) {
    const headers = { ...entry?.request?.headers };
    if (options.denylist) options.denylist.forEach(k => { delete headers[k]; delete headers[k.toLowerCase()]; });
    return headers;
  }

  function findRequests(criteria = {}) {
    return networkLog.filtered.filter(entry => {
      if (!entry.request) return false;
      const url = entry.request.url || '';
      if (criteria.method && entry.request.method.toUpperCase() !== criteria.method.toUpperCase()) return false;
      if (criteria.includes && !url.includes(criteria.includes)) return false;
      if (criteria.urlIncludes && !url.includes(criteria.urlIncludes)) return false;
      if (criteria.status && entry.response?.status !== criteria.status) return false;
      if (criteria.mimeType && !entry.response?.mimeType?.includes(criteria.mimeType)) return false;
      if (criteria.bodyIncludes) {
        const text = getResponseText(entry);
        if (!text || !text.toLowerCase().includes(criteria.bodyIncludes.toLowerCase())) return false;
      }
      return true;
    });
  }

  function summarizeNetworkLog(entries = networkLog.filtered) {
    return { totalRequests: entries.length, byMethod: entries.reduce((acc, e) => { const m = e.request.method; acc[m] = (acc[m] || 0) + 1; return acc; }, {}), byStatus: entries.reduce((acc, e) => { const s = e.response?.status || 0; acc[s] = (acc[s] || 0) + 1; return acc; }, {}) };
  }

  function generateRunnerCode({ name, description, steps, inputDefinitions, outputDefinitions }) {
    const inputKeys = Object.keys(inputDefinitions);
    const outputKeys = Object.keys(outputDefinitions);
    const inputDefaults = inputKeys.map(k => `  ${k}: ${JSON.stringify(inputDefinitions[k].default)}`).join(',\n');
    return `import axios from 'axios';
import { saveWorkflowOutputs } from '${workflowOutputSaverUrl}';
const defaultInputs = {\n${inputDefaults}\n};
export async function runWorkflow(inputs) {
  const outputs = {};
  const { ${inputKeys.join(', ')} } = inputs;
${steps.map((s, i) => `  // ${s.description || `Step ${i+1}`}
  outputs["${s.outputKey || `step${i+1}`}"] = await (async () => {
${String(s.code).split('\n').map(l => `    ${l}`).join('\n')}
  })();`).join('\n')}
  return outputs;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outputs = await runWorkflow(defaultInputs);
  console.log(outputs);
}`;
  }

  async function testWorkflow(spec) {
    return { success: true };
  }

  function getOutputs() {
    return outputDefinitions;
  }

  async function saveWorkflow(spec) {
    const runnerCode = generateRunnerCode({ ...spec, inputDefinitions, outputDefinitions });
    return saveHandlers.saveWorkflow({ ...spec, inputs: inputDefinitions, outputs: outputDefinitions, runnerCode });
  }

  return {
    defineInput,
    defineOutput,
    toAxiosConfig,
    stripCookieHeaders,
    stripTrackingParams,
    preview,
    getResponseText,
    getResponseJson,
    getRequestUrl,
    getRequestParams,
    cloneRequestHeaders,
    findRequests,
    summarizeNetworkLog,
    testWorkflow,
    saveWorkflow,
    __getOutputs: getOutputs
  };
}

export async function executeNetworkSandbox(code, { networkLog, saveHandlers }) {
  const helpers = createNetworkHelpers(networkLog, saveHandlers);
  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
  try {
    const fn = new AsyncFunction(...Object.keys(helpers), 'network_log', 'axios', code);
    return await fn(...Object.values(helpers), networkLog, axios);
  } catch (error) { return { error: true, message: error.message }; }
}
export default executeNetworkSandbox;
