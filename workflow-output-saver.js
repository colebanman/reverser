import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureWorkflowsDir, resolveWorkflowsDir } from './utils/workflow-paths.js';

export async function saveWorkflowOutputs(workflowId, inputs, outputs, error) {
  const workflowsDir = resolveWorkflowsDir();
  ensureWorkflowsDir(workflowsDir);
  const outputFilePath = path.join(workflowsDir, `${workflowId}.output.json`);
  const outputData = { workflowId, runTimestamp: new Date().toISOString(), inputs, outputs, error: error ? { message: error.message } : null };
  fs.writeFileSync(outputFilePath, JSON.stringify(outputData, null, 2), 'utf8');
}
