import fs from 'fs';
import os from 'os';
import path from 'path';

export const DEFAULT_WORKFLOWS_DIRNAME = 'api-workflows';
export function getDefaultWorkflowsDir() { return path.join(os.tmpdir(), DEFAULT_WORKFLOWS_DIRNAME); }
export function resolveWorkflowsDir(explicitDir) {
  const baseDir = explicitDir || process.env.API_WORKFLOWS_DIR || getDefaultWorkflowsDir();
  return path.resolve(baseDir);
}
export function ensureWorkflowsDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
  return dirPath;
}
export function getWorkflowPaths(workflowsDir, workflowId) {
  const dir = path.join(workflowsDir, `${workflowId}.output`);
  return { dir, specPath: path.join(dir, 'spec.json'), runnerPath: path.join(dir, 'runner.js'), outputPath: path.join(dir, 'output.json') };
}
