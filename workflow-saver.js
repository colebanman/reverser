import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { ensureWorkflowsDir, resolveWorkflowsDir, getWorkflowPaths } from './utils/workflow-paths.js';

export class WorkflowSaver {
  constructor(options = {}) {
    this.workflowsDir = resolveWorkflowsDir(options.workflowsDir);
    this.ensureWorkflowsDir();
  }
  ensureWorkflowsDir() { ensureWorkflowsDir(this.workflowsDir); }
  generateWorkflowId(name) { return name ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').substring(0, 50) : `workflow-${Date.now()}`; }
  saveWorkflow({ name, description, inputs, outputs, steps, runnerCode, targetPath }) {
    let workflowId, specPath, runnerPath;
    if (targetPath) {
      runnerPath = targetPath.endsWith('.json') ? targetPath.replace('.json', '.runner.js') : targetPath;
      specPath = runnerPath.replace('.runner.js', '.json');
      workflowId = path.basename(runnerPath, '.runner.js');
    } else {
      workflowId = this.generateWorkflowId(name);
      const paths = getWorkflowPaths(this.workflowsDir, workflowId);
      specPath = paths.specPath; runnerPath = paths.runnerPath;
    }
    const spec = { name: name || workflowId, description, version: '1.0.0', createdAt: new Date().toISOString(), inputs: inputs || {}, outputs: outputs || {}, steps: steps || [] };
    ensureWorkflowsDir(path.dirname(runnerPath));
    fs.writeFileSync(specPath, JSON.stringify(spec, null, 2), 'utf8');
    fs.writeFileSync(runnerPath, runnerCode, 'utf8');
    return { workflowId, specPath, runnerPath };
  }
}
export default WorkflowSaver;
