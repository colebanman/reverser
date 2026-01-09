/**
 * CDP Sandbox - Executes user code with pre-injected CDP domains and helper functions
 * Now unified with network capabilities for seamless browser + API reverse-engineering
 */

import axios from 'axios';
import { createNetworkHelpers } from './network-sandbox.js';

const SANDBOX_PARAM_NAMES = [
  // CDP domains
  'Page', 'Runtime', 'DOM', 'Input', 'Network', 'Emulation', 'Accessibility',
  'elements',
  // Browser helpers
  'click', 'type', 'pressKey', 'clearInput', 'ensureFocus', 'selectAutocomplete', 'closeOverlay', 'selectOption', 'navigate',
  'scroll', 'getOuterHTML', 'waitFor', 'evaluate', 'waitForCondition', 'waitForTextGone', 'fetchInBrowser', 'replayRequest',
  // Network globals
  'networkLog', 'axios',
  // Network helpers
  'defineInput', 'defineOutput', 'toAxiosConfig', 'stripCookieHeaders', 'stripTrackingParams',
  'preview', 'getResponseText', 'getResponseJson', 'getRequestUrl', 'getRequestParams',
  'cloneRequestHeaders', 'findRequests', 'summarizeNetworkLog', 'testWorkflow', 'saveWorkflow',
  // Persistent globals helper
  'createGlobalVariable',
  '__globals'
];

const RESERVED_KEYWORDS = new Set([
  'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete',
  'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import',
  'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try',
  'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static'
]);

function isValidIdentifier(name) {
  return /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(name) && !RESERVED_KEYWORDS.has(name);
}

function injectGlobalConsts(code, globalNames) {
  if (!globalNames.length) return code;
  const constLines = globalNames
    .map(name => `const ${name} = __globals.get(${JSON.stringify(name)});`)
    .join('\n');

  const strictMatch = code.match(/^\s*(['"])use strict\1\s*;\s*/);
  if (strictMatch) {
    return `${strictMatch[0]}${constLines}\n${code.slice(strictMatch[0].length)}`;
  }

  return `${constLines}\n${code}`;
}

/**
 * Create helper functions that close over CDP domains and element store
 * @param {Object} protocol - CDP protocol domains
 * @param {ElementStore} elementStore - The element store instance
 */
function createHelpers(protocol, elementStore) {
  const { Page, Runtime, DOM, Input, Network, Emulation, Accessibility } = protocol;
  
  // Validate Input domain is available
  if (!Input) {
    throw new Error('Input domain not available. Cannot perform mouse/keyboard actions.');
  }

  /**
   * Click an element by UUID
   * Resolves UUID to backendDOMNodeId, gets bounding box, dispatches mouse events at center
   */
  async function click(uuid) {
    const elem = elementStore.get(uuid);
    if (!elem) {
      throw new Error(`Element with UUID "${uuid}" not found in store. Try running find_element again.`);
    }
    if (!elem.backendDOMNodeId) {
      throw new Error(`Element "${uuid}" has no backendDOMNodeId. Cannot click.`);
    }

    const backendNodeId = elem.backendDOMNodeId;

    // Strong scroll-into-view helper.
    async function scrollIntoViewStrong() {
      try {
        await DOM.scrollIntoViewIfNeeded({ backendNodeId });
      } catch {
        // ignore
      }

      try {
        const resolved = await DOM.resolveNode({ backendNodeId });
        const objectId = resolved?.object?.objectId;
        if (objectId) {
          await Runtime.callFunctionOn({
            objectId,
            functionDeclaration: `function () {
              try {
                if (this && typeof this.scrollIntoView === 'function') {
                  this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
                }
              } catch (e) {}
            }`,
            returnByValue: true
          });
        }
      } catch {
        // ignore
      }
    }

    await scrollIntoViewStrong();

    let model;
    try {
      const result = await DOM.getBoxModel({ backendNodeId });
      model = result.model;
    } catch (err1) {
      try {
        await new Promise(r => setTimeout(r, 150));
        await scrollIntoViewStrong();
        const result = await DOM.getBoxModel({ backendNodeId });
        model = result.model;
      } catch (err2) {
        try {
          await scrollIntoViewStrong();
          const resolved = await DOM.resolveNode({ backendNodeId });
          const objectId = resolved?.object?.objectId;
          if (objectId) {
            await Runtime.callFunctionOn({
              objectId,
              functionDeclaration: `function () {
                try {
                  if (typeof this.click === 'function') this.click();
                  else this.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                } catch (e) {}
              }`,
              returnByValue: true
            });
            return { clicked: uuid, strategy: 'jsClick' };
          }
        } catch {
          // ignore
        }

        throw new Error(
          `Failed to click "${uuid}". Could not compute box model after retry (${err2.message}). ` +
          `Element may be detached/hidden. Try re-running find_element.`
        );
      }
    }

    const quad = model.content;
    let centerX = (quad[0] + quad[2] + quad[4] + quad[6]) / 4;
    let centerY = (quad[1] + quad[3] + quad[5] + quad[7]) / 4;

    try {
      const metrics = Page?.getLayoutMetrics ? await Page.getLayoutMetrics() : null;
      const vp =
        metrics?.cssLayoutViewport ||
        metrics?.layoutViewport ||
        null;
      const vw = vp?.clientWidth;
      const vh = vp?.clientHeight;
      const offscreen =
        (typeof vw === 'number' && (centerX < 0 || centerX > vw)) ||
        (typeof vh === 'number' && (centerY < 0 || centerY > vh));
      if (offscreen) {
        await scrollIntoViewStrong();
        const result2 = await DOM.getBoxModel({ backendNodeId });
        const quad2 = result2.model.content;
        centerX = (quad2[0] + quad2[2] + quad2[4] + quad2[6]) / 4;
        centerY = (quad2[1] + quad2[3] + quad2[5] + quad2[7]) / 4;
      }
    } catch {
      // ignore
    }

    try {
      await scrollIntoViewStrong();
    } catch {
      // ignore
    }

    await Input.dispatchMouseEvent({
      type: 'mousePressed',
      x: centerX,
      y: centerY,
      button: 'left',
      clickCount: 1
    });
    await Input.dispatchMouseEvent({
      type: 'mouseReleased',
      x: centerX,
      y: centerY,
      button: 'left',
      clickCount: 1
    });

    return { clicked: uuid, x: centerX, y: centerY, strategy: 'mouse' };
  }

  async function ensureFocus(uuid, options = {}) {
    const elem = elementStore.get(uuid);
    if (!elem) {
      throw new Error(`Element with UUID "${uuid}" not found in store.`);
    }
    if (!elem.backendDOMNodeId) {
      throw new Error(`Element "${uuid}" has no backendDOMNodeId.`);
    }

    try {
      await DOM.scrollIntoViewIfNeeded({ backendNodeId: elem.backendDOMNodeId });
    } catch {
      // ignore
    }

    try {
      await DOM.focus({ backendNodeId: elem.backendDOMNodeId });
    } catch {
      // ignore
    }

    const clickResult = await click(uuid);

    const verify = options.verify !== false;
    if (verify) {
      try {
        const resolved = await DOM.resolveNode({ backendNodeId: elem.backendDOMNodeId });
        const objectId = resolved?.object?.objectId;
        if (objectId) {
          const activeRes = await Runtime.evaluate({ expression: 'document.activeElement', returnByValue: false });
          const activeId = activeRes?.result?.objectId;
          if (activeId) {
            const eqRes = await Runtime.callFunctionOn({
              objectId,
              arguments: [{ objectId: activeId }],
              functionDeclaration: `function (active) { try { return this === active; } catch (e) { return false; } }`,
              returnByValue: true
            });
            const ok = !!eqRes?.result?.value;
            return { focused: uuid, ok, click: clickResult };
          }
        }
      } catch {
        // ignore
      }
    }

    return { focused: uuid, ok: true, click: clickResult };
  }

  async function type(uuid, text, options = {}) {
    const elem = elementStore.get(uuid);
    if (!elem) {
      throw new Error(`Element with UUID "${uuid}" not found in store.`);
    }
    if (!elem.backendDOMNodeId) {
      throw new Error(`Element "${uuid}" has no backendDOMNodeId. Cannot type.`);
    }

    const {
      ensureFocused = true,
      method = 'auto',
      verifyFocusAfter = true
    } = options;

    if (ensureFocused) {
      await ensureFocus(uuid, { verify: false });
    } else {
      try {
        await DOM.focus({ backendNodeId: elem.backendDOMNodeId });
      } catch {
        // ignore
      }
    }

    const chosenMethod =
      method === 'auto'
        ? (typeof text === 'string' && text.length <= 60 ? 'keyEvents' : 'insertText')
        : method;

    if (chosenMethod === 'insertText') {
      await Input.insertText({ text });
    } else if (chosenMethod === 'keyEvents') {
      for (const ch of String(text)) {
        await Input.dispatchKeyEvent({
          type: 'keyDown',
          key: ch,
          text: ch,
          unmodifiedText: ch
        });
        await Input.dispatchKeyEvent({
          type: 'keyUp',
          key: ch
        });
      }
    } else {
      throw new Error(`Unknown type() method: "${chosenMethod}". Use: auto, insertText, keyEvents.`);
    }

    if (verifyFocusAfter) {
      try {
        const resolved = await DOM.resolveNode({ backendNodeId: elem.backendDOMNodeId });
        const objectId = resolved?.object?.objectId;
        if (objectId) {
          const activeRes = await Runtime.evaluate({ expression: 'document.activeElement', returnByValue: false });
          const activeId = activeRes?.result?.objectId;
          if (activeId) {
            const eqRes = await Runtime.callFunctionOn({
              objectId,
              arguments: [{ objectId: activeId }],
              functionDeclaration: `function (active) { try { return this === active; } catch (e) { return false; } }`,
              returnByValue: true
            });
            const ok = !!eqRes?.result?.value;
            if (!ok) {
              try {
                await ensureFocus(uuid, { verify: false });
              } catch {
                // ignore
              }
            }
            return { typed: text, into: uuid, method: chosenMethod, focusOk: ok };
          }
        }
      } catch {
        // ignore
      }
    }

    return { typed: text, into: uuid, method: chosenMethod };
  }

  function modifiersToMask(modifiers) {
    const bits = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
    if (!modifiers) return 0;
    if (typeof modifiers === 'number') return modifiers;
    if (!Array.isArray(modifiers)) return 0;
    let mask = 0;
    for (const m of modifiers) {
      if (m === 'ControlOrMeta') {
        mask |= bits.Control | bits.Meta;
      } else if (bits[m]) {
        mask |= bits[m];
      }
    }
    return mask;
  }

  function specForKey(key, keyDefinitions) {
    const def = keyDefinitions[key];
    if (def) return { key: def.key, code: def.code, keyCode: def.keyCode, text: def.key.length === 1 ? def.key : undefined };

    if (typeof key === 'string' && key.length === 1) {
      const upper = key.toUpperCase();
      const charCode = upper.charCodeAt(0);
      const isLetter = upper >= 'A' && upper <= 'Z';
      const isDigit = key >= '0' && key <= '9';
      const code = isLetter ? `Key${upper}` : isDigit ? `Digit${key}` : undefined;
      return { key, code, keyCode: charCode, text: key };
    }
    return null;
  }

  async function pressKey(keyOrSpec) {
    const keyDefinitions = {
      'Enter': { key: 'Enter', code: 'Enter', keyCode: 13 },
      'Tab': { key: 'Tab', code: 'Tab', keyCode: 9 },
      'Escape': { key: 'Escape', code: 'Escape', keyCode: 27 },
      'Backspace': { key: 'Backspace', code: 'Backspace', keyCode: 8 },
      'Delete': { key: 'Delete', code: 'Delete', keyCode: 46 },
      'ArrowUp': { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
      'ArrowDown': { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
      'ArrowLeft': { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
      'ArrowRight': { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
      'Space': { key: ' ', code: 'Space', keyCode: 32 },
      'Home': { key: 'Home', code: 'Home', keyCode: 36 },
      'End': { key: 'End', code: 'End', keyCode: 35 },
      'PageUp': { key: 'PageUp', code: 'PageUp', keyCode: 33 },
      'PageDown': { key: 'PageDown', code: 'PageDown', keyCode: 34 }
    };

    const spec =
      typeof keyOrSpec === 'string'
        ? { key: keyOrSpec }
        : (keyOrSpec && typeof keyOrSpec === 'object' ? keyOrSpec : null);

    if (!spec || !spec.key || typeof spec.key !== 'string') {
      throw new Error('pressKey expects a string key or an object like { key: "a", modifiers: ["Control"] }.');
    }

    const modifiers = modifiersToMask(spec.modifiers);
    const base = specForKey(spec.key, keyDefinitions);
    if (!base) {
      throw new Error(`Unknown key: "${spec.key}".`);
    }

    const keyDown = {
      type: 'keyDown',
      key: base.key,
      code: spec.code || base.code,
      windowsVirtualKeyCode: spec.keyCode || base.keyCode,
      nativeVirtualKeyCode: spec.keyCode || base.keyCode,
      modifiers
    };
    const keyUp = {
      type: 'keyUp',
      key: base.key,
      code: spec.code || base.code,
      windowsVirtualKeyCode: spec.keyCode || base.keyCode,
      nativeVirtualKeyCode: spec.keyCode || base.keyCode,
      modifiers
    };

    if (!modifiers && base.text) {
      keyDown.text = base.text;
      keyDown.unmodifiedText = base.text;
    }

    await Input.dispatchKeyEvent(keyDown);
    await Input.dispatchKeyEvent(keyUp);

    return { pressed: spec.key, modifiers };
  }

  async function clearInput(uuid, options = {}) {
    const elem = elementStore.get(uuid);
    if (!elem) {
      throw new Error(`Element with UUID "${uuid}" not found in store.`);
    }
    if (!elem.backendDOMNodeId) {
      throw new Error(`Element "${uuid}" has no backendDOMNodeId.`);
    }

    await DOM.focus({ backendNodeId: elem.backendDOMNodeId });

    let modifier = options.modifier;
    if (!modifier) {
      try {
        const platformRes = await Runtime.evaluate({ expression: 'navigator.platform', returnByValue: true });
        const platform = platformRes.result?.value || '';
        modifier = platform.includes('Mac') ? 'Meta' : 'Control';
      } catch {
        modifier = 'Control';
      }
    }

    try {
      await pressKey({ key: 'a', modifiers: [modifier] });
      await pressKey('Backspace');
      return { cleared: uuid, strategy: 'selectAll+Backspace', modifier };
    } catch (e) {
      try {
        const resolved = await DOM.resolveNode({ backendNodeId: elem.backendDOMNodeId });
        const objectId = resolved?.object?.objectId;
        if (objectId) {
          await Runtime.callFunctionOn({
            objectId,
            functionDeclaration: `function () {
              try {
                if (this && typeof this.value !== 'undefined') this.value = '';
                if (this && this.isContentEditable) this.textContent = '';
                this.dispatchEvent(new Event('input', { bubbles: true }));
                this.dispatchEvent(new Event('change', { bubbles: true }));
              } catch (e) {}
            }`,
            returnByValue: true
          });
          return { cleared: uuid, strategy: 'callFunctionOn' };
        }
      } catch {
        // ignore
      }
      throw e;
    }
  }

  async function selectAutocomplete(uuid, text, options = {}) {
    const {
      down = 1,
      confirmKey = 'Enter',
      waitMs = 600,
      typingMethod = 'auto'
    } = options;

    await ensureFocus(uuid, { verify: false });
    await clearInput(uuid);
    await type(uuid, text, { method: typingMethod, verifyFocusAfter: true });
    await waitFor(waitMs);

    const downCount = Math.max(0, Number(down) || 0);
    for (let i = 0; i < downCount; i++) {
      await pressKey('ArrowDown');
    }
    await pressKey(confirmKey);
    return { selected: true, uuid, text, down: downCount, confirmKey };
  }

  async function selectOption(uuid, text, options = {}) {
    const { waitMs = 500, exact = false } = options;
    const elem = elementStore.get(uuid);
    if (!elem) {
      throw new Error(`Element with UUID "${uuid}" not found in store.`);
    }
    
    let isSelect = false;
    try {
      const resolved = await DOM.resolveNode({ backendDOMNodeId: elem.backendDOMNodeId });
      const objectId = resolved?.object?.objectId;
      if (objectId) {
        const checkRes = await Runtime.callFunctionOn({
          objectId,
          functionDeclaration: `function() { return this.tagName === 'SELECT'; }`,
          returnByValue: true
        });
        isSelect = !!checkRes?.result?.value;
        
        if (isSelect) {
          const selectRes = await Runtime.callFunctionOn({
            objectId,
            arguments: [{ value: text }, { value: !!exact }],
            functionDeclaration: `function(text, exact) {
              const normalized = String(text).toLowerCase().trim();
              const options = Array.from(this.options);
              const match = options.find(o => {
                const oText = (o.text || '').toLowerCase().trim();
                const oValue = (o.value || '').toLowerCase().trim();
                return exact 
                  ? (oText === normalized || oValue === normalized)
                  : (oText.includes(normalized) || oValue.includes(normalized));
              });
              if (match) {
                this.value = match.value;
                this.dispatchEvent(new Event('change', { bubbles: true }));
                this.dispatchEvent(new Event('input', { bubbles: true }));
                return { found: true, text: match.text };
              }
              return { found: false };
            }`,
            returnByValue: true
          });
          
          if (selectRes?.result?.value?.found) {
            return { selected: text, actual: selectRes.result.value.text, method: 'native-select' };
          }
        }
      }
    } catch (err) {
      // ignore
    }

    await click(uuid);
    await waitFor(waitMs);

    const clickResult = await evaluate(`((text, exact) => {
      const normalized = String(text).toLowerCase().trim();
      const selector = 'option, [role="option"], [role="menuitem"], a, button, li, span, div';
      const candidates = Array.from(document.querySelectorAll(selector));
      
      const visibleCandidates = candidates.filter(el => {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        return true;
      });

      const match = visibleCandidates.find(el => {
        const content = (el.innerText || el.textContent || '').toLowerCase().trim();
        return exact ? content === normalized : content.includes(normalized);
      });

      if (match) {
        match.scrollIntoView({ block: 'center', inline: 'center' });
        match.click();
        return { found: true, text: match.innerText || match.textContent };
      }
      return { found: false };
    })(${JSON.stringify(text)}, ${!!exact})`);

    if (!clickResult || !clickResult.found) {
      throw new Error(`Could not find option matching "${text}" after clicking dropdown.`);
    }

    return { selected: text, actual: clickResult.text, method: 'click-and-search' };
  }

  async function closeOverlay(focusUuid, options = {}) {
    const { times = 1, waitMs = 150 } = options;
    if (focusUuid) {
      await ensureFocus(focusUuid, { verify: false });
    }
    const n = Math.max(1, Number(times) || 1);
    for (let i = 0; i < n; i++) {
      await pressKey('Escape');
      await waitFor(waitMs);
    }
    return { closed: true, times: n };
  }

  async function navigate(url) {
    if (typeof elementStore.clearTransient === 'function') {
      elementStore.clearTransient();
    } else {
      elementStore.clear();
    }
    
    const loadPromise = Page.loadEventFired();
    const navigateTimeoutMs = 10000;
    let navigateTimer;
    const navigateTimeout = new Promise((resolve) => {
      navigateTimer = setTimeout(() => resolve({ timedOut: true }), navigateTimeoutMs);
    });
    let result = await Promise.race([Page.navigate({ url }), navigateTimeout]);
    clearTimeout(navigateTimer);
    
    const timeoutMs = 10000;
    let timeoutId;
    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => {
        resolve({ timedOut: true });
      }, timeoutMs);
    });
    
    try {
      await Promise.race([loadPromise, timeoutPromise]);
    } finally {
      clearTimeout(timeoutId);
    }
    
    return { navigated: url, frameId: result?.frameId || null };
  }

  async function scroll(direction, amount = 300) {
    let x = 0, y = 0;
    switch (direction) {
      case 'down': y = amount; break;
      case 'up': y = -amount; break;
      case 'right': x = amount; break;
      case 'left': x = -amount; break;
      default:
        throw new Error(`Unknown scroll direction: "${direction}".`);
    }

    await Runtime.evaluate({
      expression: `window.scrollBy(${x}, ${y})`
    });

    return { scrolled: direction, amount };
  }

  async function getOuterHTML(uuid) {
    const elem = elementStore.get(uuid);
    if (!elem) {
      throw new Error(`Element with UUID "${uuid}" not found in store.`);
    }
    if (!elem.backendDOMNodeId) {
      throw new Error(`Element "${uuid}" has no backendDOMNodeId.`);
    }

    const result = await DOM.getOuterHTML({ backendNodeId: elem.backendDOMNodeId });
    return result.outerHTML;
  }

  async function waitFor(ms) {
    await new Promise(resolve => setTimeout(resolve, ms));
    return { waited: ms };
  }

  async function evaluate(expression) {
    let exprString = expression;
    if (typeof expression === 'function') {
      exprString = `(${expression.toString()})()`;
    }

    const result = await Runtime.evaluate({ 
      expression: exprString,
      returnByValue: true,
      userGesture: true,
      awaitPromise: true
    });
    
    if (result.exceptionDetails) {
      const exception = result.exceptionDetails.exception;
      const description = exception?.description || result.exceptionDetails.text;
      throw new Error(`Evaluation error: ${description}`);
    }
    
    return result.result.value;
  }

  async function waitForCondition(expression, options = {}) {
    const timeoutMs = Math.max(0, Number(options.timeoutMs ?? 10000));
    const intervalMs = Math.max(50, Number(options.intervalMs ?? 250));
    const start = Date.now();

    while (true) {
      const ok = await evaluate(expression);
      if (ok) return { ok: true, expression, elapsedMs: Date.now() - start };
      if (Date.now() - start >= timeoutMs) {
        return { ok: false, expression, elapsedMs: Date.now() - start, timeoutMs };
      }
      await waitFor(intervalMs);
    }
  }

  async function waitForTextGone(text, options = {}) {
    const escaped = JSON.stringify(String(text ?? ''));
    const expr = `(() => {
      try {
        const t = document?.body?.innerText || document?.documentElement?.innerText || '';
        return !t.includes(${escaped});
      } catch (e) { return true; }
    })()`;
    return waitForCondition(expr, options);
  }

  async function fetchInBrowser(url, options = {}) {
    const fetchCode = `(async () => {
      const url = ${JSON.stringify(url)};
      const options = ${JSON.stringify(options)};
      if (!options.credentials) options.credentials = 'include';
      try {
        const response = await fetch(url, options);
        const headers = {};
        response.headers.forEach((value, key) => { headers[key] = value; });
        let body;
        const contentType = headers['content-type'] || '';
        const cloned = response.clone();
        try {
          if (contentType.includes('application/json')) body = await response.json();
          else body = await response.text();
        } catch (e) { body = await cloned.text(); }
        return { ok: response.ok, status: response.status, statusText: response.statusText, headers, body, url: response.url };
      } catch (error) { return { error: true, message: error.message, name: error.name }; }
    })()`;

    const result = await Runtime.evaluate({
      expression: fetchCode,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    });
    if (result.exceptionDetails) throw new Error(`fetchInBrowser error: ${result.exceptionDetails.text}`);
    return result.result.value;
  }

  async function replayRequest(recordedEntry, overrides = {}) {
    const entryUrl = recordedEntry?.url || recordedEntry?.request?.url;
    const entryMethod = recordedEntry?.method || recordedEntry?.request?.method || 'GET';
    const entryHeaders = recordedEntry?.headers || recordedEntry?.request?.headers || {};
    const entryPostData = recordedEntry?.postData || recordedEntry?.request?.postData;
    if (!entryUrl) throw new Error('replayRequest requires a recorded request entry with a url property');

    const forbiddenHeaders = [
      'host', 'content-length', 'connection', 'upgrade-insecure-requests',
      'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform',
      'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site', 'sec-fetch-user',
      'referer', 'origin', 'user-agent', 'cookie'
    ];

    const filteredHeaders = {};
    Object.keys(entryHeaders).forEach(key => {
      if (!forbiddenHeaders.includes(key.toLowerCase())) filteredHeaders[key] = entryHeaders[key];
    });

    const fetchOptions = {
      method: (overrides.method || entryMethod).toUpperCase(),
      credentials: 'include',
      headers: { ...filteredHeaders, ...(overrides.headers || {}) }
    };

    const body = overrides.body !== undefined ? overrides.body : entryPostData;
    if (body && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(fetchOptions.method)) {
      if (typeof body === 'object') {
        fetchOptions.body = JSON.stringify(body);
        if (!fetchOptions.headers['Content-Type'] && !fetchOptions.headers['content-type']) {
          fetchOptions.headers['Content-Type'] = 'application/json';
        }
      } else fetchOptions.body = body;
    }

    let finalUrl = overrides.url || entryUrl;
    if (overrides.params) {
      const urlObj = new URL(finalUrl);
      Object.entries(overrides.params).forEach(([key, value]) => {
        urlObj.searchParams.set(key, value);
      });
      finalUrl = urlObj.toString();
    }

    return fetchInBrowser(finalUrl, fetchOptions);
  }

  return {
    click, type, pressKey, clearInput, ensureFocus, selectAutocomplete, closeOverlay, selectOption, navigate,
    scroll, getOuterHTML, waitFor, evaluate, waitForCondition, waitForTextGone, fetchInBrowser, replayRequest
  };
}

export async function executeSandbox(code, { protocol, elementStore, networkLog, saveHandlers, globalStore }) {
  const hasBrowser = protocol && protocol.Page;
  const Page = protocol?.Page;
  const Runtime = protocol?.Runtime;
  const DOM = protocol?.DOM;
  const Input = protocol?.Input;
  const Network = protocol?.Network;
  const Emulation = protocol?.Emulation;
  const Accessibility = protocol?.Accessibility;
  
  const toolCallPatterns = [/\bfind_element\s*\(/, /\bget_interactive_elements\s*\(/];
  for (const pattern of toolCallPatterns) {
    if (pattern.test(code)) {
      return { error: true, message: "Cannot call find_element or get_interactive_elements from inside sandbox code." };
    }
  }
  
  let browserHelpers;
  if (hasBrowser) {
    browserHelpers = createHelpers(protocol, elementStore);
  } else {
    const noBrowserError = (fnName) => async () => {
      throw new Error(`Cannot use ${fnName}() - browser is not launched.`);
    };
    browserHelpers = {
      click: noBrowserError('click'),
      type: noBrowserError('type'),
      pressKey: noBrowserError('pressKey'),
      clearInput: noBrowserError('clearInput'),
      ensureFocus: noBrowserError('ensureFocus'),
      selectAutocomplete: noBrowserError('selectAutocomplete'),
      closeOverlay: noBrowserError('closeOverlay'),
      selectOption: noBrowserError('selectOption'),
      navigate: noBrowserError('navigate'),
      scroll: noBrowserError('scroll'),
      getOuterHTML: noBrowserError('getOuterHTML'),
      waitFor: async (ms) => { await new Promise(r => setTimeout(r, ms)); return { waited: ms }; },
      evaluate: noBrowserError('evaluate'),
      waitForCondition: noBrowserError('waitForCondition'),
      waitForTextGone: noBrowserError('waitForTextGone'),
      fetchInBrowser: noBrowserError('fetchInBrowser'),
      replayRequest: noBrowserError('replayRequest')
    };
  }
  
  const {
    click, type, pressKey, clearInput, ensureFocus, selectAutocomplete, closeOverlay, selectOption, navigate,
    scroll, getOuterHTML, waitFor, evaluate, waitForCondition, waitForTextGone, fetchInBrowser, replayRequest
  } = browserHelpers;
  
  const networkHelpers = createNetworkHelpers(networkLog || { all: [], filtered: [], meta: {} }, saveHandlers || {});
  const {
    defineInput, defineOutput, toAxiosConfig, stripCookieHeaders, stripTrackingParams,
    preview, getResponseText, getResponseJson, getRequestUrl, getRequestParams,
    cloneRequestHeaders, findRequests, summarizeNetworkLog, testWorkflow, saveWorkflow,
    __getOutputs
  } = networkHelpers;
  const getOutputs = typeof __getOutputs === 'function' ? __getOutputs : () => ({});

  const persistentGlobals = globalStore instanceof Map ? globalStore : new Map();
  const createGlobalVariable = (name, value) => {
    if (typeof name !== 'string' || !isValidIdentifier(name)) throw new Error(`Invalid identifier: "${name}"`);
    if (SANDBOX_PARAM_NAMES.includes(name)) throw new Error(`Conflict with built-in: "${name}"`);
    if (persistentGlobals.has(name)) throw new Error(`Already exists: "${name}"`);
    persistentGlobals.set(name, value);
    return value;
  };

  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
  try {
    const globalNames = Array.from(persistentGlobals.keys());
    const codeWithGlobals = injectGlobalConsts(code, globalNames);
    const fn = new AsyncFunction(...SANDBOX_PARAM_NAMES, codeWithGlobals);
    const result = await fn(
      Page, Runtime, DOM, Input, Network, Emulation, Accessibility,
      elementStore,
      click, type, pressKey, clearInput, ensureFocus, selectAutocomplete, closeOverlay, selectOption, navigate, scroll, getOuterHTML, waitFor, evaluate,
      waitForCondition, waitForTextGone, fetchInBrowser, replayRequest,
      networkLog || { all: [], filtered: [], meta: {} }, axios,
      defineInput, defineOutput, toAxiosConfig, stripCookieHeaders, stripTrackingParams,
      preview, getResponseText, getResponseJson, getRequestUrl, getRequestParams,
      cloneRequestHeaders, findRequests, summarizeNetworkLog, testWorkflow, saveWorkflow,
      createGlobalVariable, persistentGlobals
    );
    const outputs = getOutputs();
    if (result && typeof result === 'object' && !Array.isArray(result)) {
      return { ...result, outputs };
    }
    return { result, outputs };
  } catch (error) {
    return { error: true, message: error.message, stack: error.stack, name: error.name };
  }
}

export default executeSandbox;
