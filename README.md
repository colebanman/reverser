# Reverser - AI Bug Bounty Agent

## Overview
Automated vulnerability scanner powered by AI. Uses browser automation + network analysis to find security issues in web applications.

## Architecture
```
agent.js                    # Main agent loop (streamText + reasoning)
prompt.txt                  # System prompt with tool docs
├── tools/
│   ├── sandbox.js          # Browser + network sandbox (CDP)
│   ├── find-element.js     # AI-powered element finder
│   ├── get-interactive-elements.js  # Page element scanner
│   └── report-finding.js   # Vulnerability reporter → MD files
├── cdp-sandbox.js          # CDP helpers (click, type, navigate, etc.)
├── network-sandbox.js      # Network helpers (axios, findRequests, etc.)
├── browser-launcher.js     # Chrome launcher via CDP
├── extension-launcher.js   # Extension-based CDP bridge launcher
├── extension/              # Chrome Extension source
│   ├── manifest.json       # Extension manifest (MV3)
│   ├── background.js       # CDP Bridge logic
│   ├── sidepanel.html      # Status & Monitoring UI
│   ├── native-host.js      # Native Messaging WebSocket server
│   └── install.js          # Registry installer for Native Host
└── findings/               # Generated vulnerability reports
```

## Tools (4)
| Tool | Purpose |
|------|---------|
| `sandbox` | Execute JS with browser helpers + network (axios, networkLog) |
| `find_element` | Find interactive elements by description → UUIDs |
| `get_interactive_elements` | List all page elements with UUIDs |
| `report_finding` | Save confirmed vulnerability to markdown |

## Key Sandbox Helpers
**Browser**: `navigate()`, `click(uuid)`, `type(uuid, text)`, `evaluate()`, `waitFor()`
**Network**: `networkLog.all`, `findRequests()`, `axios`, `toAxiosConfig()`, `fetchInBrowser()`

## Usage
```bash
bun run agent.js "Explore http://target.com/"
```

### Extension Mode (Run through local browser)
Use your existing browser sessions, cookies, and saved data.

1. **Install Extension**:
   - Go to `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `extension` folder.
   - Copy the **Extension ID**.

2. **Register Native Host**:
   ```bash
   node extension/install.js <YOUR_EXTENSION_ID>
   ```
   *Note: Restart Chrome completely after this step. On Windows, this creates a registry key and a `.bat` wrapper.*

3. **Activate & Run**:
   - Open the tab you want to analyze in Chrome.
   - (Optional) Right-click the extension icon -> **Open side panel** to see real-time logs.
   - Run the agent with the `--extension` flag:
   ```bash
   node agent.js "Analyze the current page" --extension
   ```
   *The bridge will automatically attach to your active tab.*

## Output
- Real-time console with `[THINK]`, `[TOOL]`, `[RESULT]` prefixes
- Debug log: `reverser-debug.log`
- Findings: `findings/*.md` + `findings/FINDINGS_SUMMARY.md`

## Model
- Primary: `google/gemini-3-flash` (with reasoning enabled)
- Element finder: `google/gemini-2.5-flash-lite`

## Dependencies
- `ai` (Vercel AI SDK v5)
- `chrome-remote-interface` (CDP)
- `ws` (WebSocket for extension bridge)
- `axios`, `zod`
