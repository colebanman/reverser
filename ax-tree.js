import { elementStore } from './element-store.js';
import { randomUUID } from 'crypto';

/**
 * Represents a node in the Accessibility Tree
 */
export class AXNode {
  constructor(node) {
    this.nodeId = node.nodeId;
    this.role = node.role ? node.role.value : 'Unknown';
    this.name = node.name ? node.name.value : '';
    this.description = node.description ? node.description.value : '';
    this.value = node.value ? node.value.value : '';
    
    // Properties
    this.properties = {};
    if (node.properties) {
      for (const prop of node.properties) {
        this.properties[prop.name] = prop.value.value;
      }
    }

    this.ignored = node.ignored || false;
    this.ignoredReasons = node.ignoredReasons || [];
    
    this.children = [];
    this.parent = null;
    this.ref = null; // UUID for interactive elements
    
    // Bounding box (to be populated later if needed)
    this.bounds = null;
    
    // Backend Node ID from DOM if available
    this.backendDOMNodeId = node.backendDOMNodeId;
  }

  /**
   * Check if the node is interactive
   */
  isInteractive() {
    const interactiveRoles = [
      'link', 'button', 'checkbox', 'combobox', 'listbox', 'menuitem', 
      'menuitemcheckbox', 'menuitemradio', 'radio', 'searchbox', 'slider', 
      'spinbutton', 'switch', 'textbox', 'image'
    ];
    return !this.ignored && (interactiveRoles.includes(this.role) || this.properties.focusable);
  }

  /**
   * Build a stable-ish signature based on role/name and tree position.
   * This is best-effort for reuse across reloads when backendDOMNodeId changes.
   */
  getStableSignature() {
    const segments = [];
    let current = this;

    while (current) {
      const role = String(current.role || '').toLowerCase().trim();
      const name = String(current.name || '').toLowerCase().trim();
      let idx = 0;
      if (current.parent && Array.isArray(current.parent.children)) {
        const siblings = current.parent.children.filter((child) => {
          if (!child) return false;
          const childRole = String(child.role || '').toLowerCase().trim();
          const childName = String(child.name || '').toLowerCase().trim();
          return childRole === role && childName === name;
        });
        idx = Math.max(0, siblings.indexOf(current));
      }

      const extra = current.properties?.url ? `:url=${String(current.properties.url).toLowerCase()}` : '';
      segments.push(`${role}:${name}:${idx}${extra}`);
      current = current.parent;
    }

    return segments.reverse().join('>');
  }

  /**
   * Get property string for display as HTML attributes (using single quotes for JSON compatibility)
   */
  getPropertyString() {
    const parts = [];
    
    // Add common properties
    if (this.properties.focusable) parts.push("focusable='true'");
    if (this.properties.focused) parts.push("focused='true'");
    if (this.properties.disabled) parts.push("disabled='true'");
    if (this.properties.expanded !== undefined) parts.push(`expanded='${this.properties.expanded}'`);
    if (this.properties.checked !== undefined) parts.push(`checked='${this.properties.checked}'`);
    if (this.properties.selected !== undefined) parts.push(`selected='${this.properties.selected}'`);
    if (this.properties.level !== undefined) parts.push(`level='${this.properties.level}'`);
    if (this.properties.url) parts.push(`url='${this.properties.url}'`);

    return parts.join(' ');
  }

  /**
   * Recursively convert node to string in HTML-like style
   * @param {number} indent - Indentation level
   * @param {boolean} compact - If true, returns single line with no newlines/indentation
   */
  toString(indent = 0, compact = false) {
    const indentation = compact ? '' : '  '.repeat(indent);
    const newline = compact ? '' : '\n';
    let output = '';

    if (this.ignored) {
      output += `${indentation}<ignored>${newline}`;
      for (const child of this.children) {
        output += child.toString(indent + 1, compact);
      }
      output += `${indentation}</ignored>${newline}`;
      return output;
    }

    const refStr = this.ref ? ` ref='${this.ref}'` : '';
    const nameStr = this.name ? ` name='${this.name.replace(/'/g, "&apos;")}'` : '';
    const propStr = this.getPropertyString();
    const displayPropStr = propStr ? ` ${propStr}` : '';

    if (this.children.length === 0) {
      output += `${indentation}<${this.role}${refStr}${nameStr}${displayPropStr} />${newline}`;
    } else {
      output += `${indentation}<${this.role}${refStr}${nameStr}${displayPropStr}>${newline}`;
      for (const child of this.children) {
        output += child.toString(indent + 1, compact);
      }
      output += `${indentation}</${this.role}>${newline}`;
    }

    return output;
  }
}

/**
 * Builder for AXTree
 */
export class AXTreeBuilder {
  constructor(client, store = null) {
    this.client = client;
    this.root = null;
    this.interactiveNodes = [];
    this.elementStore = store || elementStore;
    this.currentUrl = null;
  }

  /**
   * Fetches and builds the accessibility tree
   * @param {boolean} clearStore - Whether to clear the element store before building (default: false for UUID stability)
   */
  async build(clearStore = false) {
    const { Accessibility, Page } = this.client;
    
    // Get current URL for UUID stability tracking
    try {
      const frameTree = await Page.getFrameTree();
      this.currentUrl = frameTree.frame?.url || null;
    } catch {
      // Fallback: try to get URL from Runtime
      try {
        const result = await this.client.Runtime.evaluate({ expression: 'window.location.href' });
        this.currentUrl = result.result?.value || null;
      } catch {
        this.currentUrl = null;
      }
    }
    
    // Only clear store if explicitly requested (e.g., on navigation)
    if (clearStore) {
      if (this.currentUrl) {
        // Clear only elements for this URL (in case of same-page refresh)
        this.elementStore.clearForUrl(this.currentUrl);
      } else {
        // Full clear if no URL available
        this.elementStore.clear();
      }
    }
    
    // Fetch the full AX tree
    const { nodes } = await Accessibility.getFullAXTree();
    
    if (!nodes || nodes.length === 0) {
      return null;
    }

    // Map of nodeId -> AXNode
    const nodeMap = new Map();
    const rawNodes = nodes;

    // First pass: Create all nodes
    for (const rawNode of rawNodes) {
      const axNode = new AXNode(rawNode);
      nodeMap.set(rawNode.nodeId, axNode);
      
      if (rawNode.role && rawNode.role.value === 'RootWebArea') {
        this.root = axNode;
      }
    }

    // Second pass: Build hierarchy and assign refs
    for (const rawNode of rawNodes) {
      const axNode = nodeMap.get(rawNode.nodeId);
      if (rawNode.childIds) {
        for (const childId of rawNode.childIds) {
          const childNode = nodeMap.get(childId);
          if (childNode) {
            childNode.parent = axNode;
            axNode.children.push(childNode);
          }
        }
      }

      // Assign UUIDs to interactive nodes and register in store
      if (axNode.isInteractive()) {
        this.assignRef(axNode);
        this.interactiveNodes.push(axNode);
      }
    }

    return this;
  }

  /**
   * Assign a UUID to an interactive node and register in ElementStore
   * Reuses UUID if element already exists (same backendDOMNodeId + URL)
   */
  assignRef(node) {
    // Generate a potential UUID (will be reused if element exists)
    const potentialUuid = randomUUID();
    const signature = node.getStableSignature();
    
    // Register in element store - this will reuse UUID if element already exists
    // We need to get current URL from Page domain
    const uuid = this.elementStore.register(potentialUuid, {
      backendDOMNodeId: node.backendDOMNodeId,
      nodeId: node.nodeId,
      role: node.role,
      name: node.name,
      properties: node.properties,
      signature
    }, this.currentUrl);
    
    node.ref = uuid;
  }

  /**
   * Get the tree as a formatted string
   * @param {boolean} compact - If true, returns single line with no newlines/indentation
   */
  toString(compact = false) {
    return this.root ? this.root.toString(0, compact) : 'Empty Tree';
  }

  /**
   * Get interactive elements map
   */
  getInteractiveElements() {
    const elements = {};
    for (const node of this.interactiveNodes) {
      elements[node.ref] = {
        role: node.role,
        name: node.name,
        nodeId: node.nodeId,
        backendDOMNodeId: node.backendDOMNodeId
      };
    }
    return elements;
  }
}
