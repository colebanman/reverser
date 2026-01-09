import { ExtensionLauncher } from '../extension-launcher.js';
import http from 'http';
import { WebSocketServer } from 'ws';

/**
 * Mock Bridge Server to test ExtensionLauncher
 */
async function testExtensionLauncher() {
  console.log('Testing ExtensionLauncher connection logic...');
  
  const port = 9333;
  let serverHit = false;
  let wsHit = false;

  // 1. Setup Mock HTTP Server
  const server = http.createServer((req, res) => {
    if (req.url === '/json/version') {
      serverHit = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 
        Browser: 'Mock Browser',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser`
      }));
    } else if (req.url === '/json/list' || req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{
        id: 'mock-tab',
        type: 'page',
        title: 'Mock Page',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/mock-tab`
      }]));
    }
  });

  // 2. Setup Mock WebSocket Server
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws, req) => {
    wsHit = true;
    console.log(`Mock WS connection received for: ${req.url}`);
    ws.on('message', (message) => {
      const parsed = JSON.parse(message);
      // Respond to any method with success
      ws.send(JSON.stringify({ id: parsed.id, result: {} }));
    });
  });

  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));

  try {
    const launcher = new ExtensionLauncher({ port, host: '127.0.0.1' });
    const connection = await launcher.ensureLaunched();
    
    console.log('Connection successful:', !!connection.client);
    console.log('HTTP Server Hit:', serverHit);
    console.log('WebSocket Hit:', wsHit);

    if (connection.client && serverHit && wsHit) {
      console.log('✅ ExtensionLauncher verification passed!');
    } else {
      throw new Error('Verification failed: Missing connection components');
    }

    await launcher.close();
  } catch (err) {
    console.error('❌ Verification failed:', err.message);
    process.exit(1);
  } finally {
    server.close();
    wss.close();
  }
}

testExtensionLauncher();
