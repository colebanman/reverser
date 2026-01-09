/**
 * ElementStore - Singleton store that maps UUIDs to element data
 * Used to track interactive elements between find_element and sandbox operations
 * Maintains UUID stability by reusing UUIDs for same elements (same backendDOMNodeId + URL)
 */
export class ElementStore {
  constructor() {
    this.elements = new Map(); // Map: uuid -> elementData
    this.elementKeyToUuid = new Map(); // Map: "url|backendDOMNodeId" -> uuid (for stability)
    this.stableKeyToUuid = new Map(); // Map: "url|signature" -> uuid (best-effort stability across reloads)
    this.lastUrl = null;
    this.lastUpdated = null;
    this.epoch = 0; // Increments on navigation/clear
  }

  /**
   * Generate a stable key for an element based on URL and backendDOMNodeId
   * @param {string} url - Current page URL
   * @param {number} backendDOMNodeId - Backend DOM node ID
   * @returns {string} Stable key
   */
  _getElementKey(url, backendDOMNodeId) {
    return `${url}|${backendDOMNodeId}`;
  }

  _getStableKey(url, signature) {
    return `${url}|${signature}`;
  }

  /**
   * Register an element, reusing UUID if element already exists
   * @param {string} uuid - Unique identifier for the element (will be reused if element exists)
   * @param {Object} elementData - Element data including backendDOMNodeId, role, name, etc.
   * @param {string} currentUrl - Current page URL for stability tracking
   * @returns {string} The UUID assigned (may be reused)
   */
  register(uuid, elementData, currentUrl = null) {
    const url = currentUrl || this.lastUrl || '';
    const backendDOMNodeId = elementData.backendDOMNodeId;
    const signature = elementData.signature;
    
    if (!backendDOMNodeId) {
      // No backendDOMNodeId - try signature-based stability first
      if (signature) {
        const stableKey = this._getStableKey(url, signature);
        if (this.stableKeyToUuid.has(stableKey)) {
          const existingUuid = this.stableKeyToUuid.get(stableKey);
          this.elements.set(existingUuid, {
            ...elementData,
            registeredAt: Date.now(),
            epoch: this.epoch,
            reused: true
          });
          return existingUuid;
        }
        this.stableKeyToUuid.set(stableKey, uuid);
      }

      this.elements.set(uuid, {
        ...elementData,
        registeredAt: Date.now(),
        epoch: this.epoch
      });
      return uuid;
    }
    
    const key = this._getElementKey(url, backendDOMNodeId);
    
    // Check if we already have this element
    if (this.elementKeyToUuid.has(key)) {
      const existingUuid = this.elementKeyToUuid.get(key);
      // Update the element data but keep the same UUID
      this.elements.set(existingUuid, {
        ...elementData,
        registeredAt: Date.now(),
        epoch: this.epoch,
        reused: true
      });
      if (signature) {
        this.stableKeyToUuid.set(this._getStableKey(url, signature), existingUuid);
      }
      return existingUuid;
    }

    // If backend ID is new but signature matches a previous element, reuse that UUID
    if (signature) {
      const stableKey = this._getStableKey(url, signature);
      if (this.stableKeyToUuid.has(stableKey)) {
        const existingUuid = this.stableKeyToUuid.get(stableKey);
        this.elementKeyToUuid.set(key, existingUuid);
        this.elements.set(existingUuid, {
          ...elementData,
          registeredAt: Date.now(),
          epoch: this.epoch,
          reused: true
        });
        return existingUuid;
      }
    }

    // New element, register it
    this.elementKeyToUuid.set(key, uuid);
    if (signature) {
      this.stableKeyToUuid.set(this._getStableKey(url, signature), uuid);
    }
    this.elements.set(uuid, {
      ...elementData,
      registeredAt: Date.now(),
      epoch: this.epoch
    });
    return uuid;
  }

  /**
   * Get element data by UUID
   * @param {string} uuid - The UUID to look up
   * @returns {Object|null} Element data or null if not found
   */
  get(uuid) {
    return this.elements.get(uuid) || null;
  }

  /**
   * Check if a UUID exists in the store
   * @param {string} uuid - The UUID to check
   * @returns {boolean}
   */
  has(uuid) {
    return this.elements.has(uuid);
  }

  /**
   * Clear all stored elements (should be called on navigation)
   * Increments epoch to mark all future elements as new
   */
  clear() {
    this.elements.clear();
    this.elementKeyToUuid.clear();
    this.stableKeyToUuid.clear();
    this.lastUpdated = null;
    this.epoch++;
  }

  /**
   * Clear transient element mappings while preserving stable signatures.
   * Use this on navigation to allow UUID reuse across reloads.
   */
  clearTransient() {
    this.elements.clear();
    this.elementKeyToUuid.clear();
    this.lastUpdated = null;
    this.epoch++;
  }

  /**
   * Clear elements for a specific URL (for same-page updates)
   * Keeps elements from other URLs if navigating between pages
   */
  clearForUrl(url) {
    const keysToDelete = [];
    for (const [key, uuid] of this.elementKeyToUuid) {
      if (key.startsWith(`${url}|`)) {
        keysToDelete.push(key);
        this.elements.delete(uuid);
      }
    }
    for (const key of keysToDelete) {
      this.elementKeyToUuid.delete(key);
    }
    const stableKeysToDelete = [];
    for (const [key] of this.stableKeyToUuid) {
      if (key.startsWith(`${url}|`)) {
        stableKeysToDelete.push(key);
      }
    }
    for (const key of stableKeysToDelete) {
      this.stableKeyToUuid.delete(key);
    }
    this.epoch++;
  }

  /**
   * Update the last known URL and timestamp
   * @param {string} url - Current page URL
   */
  setContext(url) {
    this.lastUrl = url;
    this.lastUpdated = Date.now();
  }

  /**
   * Get the number of stored elements
   * @returns {number}
   */
  get size() {
    return this.elements.size;
  }

  /**
   * Get all UUIDs
   * @returns {string[]}
   */
  getAllUuids() {
    return Array.from(this.elements.keys());
  }

  /**
   * Convert store to JSON for debugging
   * @returns {Object}
   */
  toJSON() {
    const obj = {};
    for (const [uuid, data] of this.elements) {
      obj[uuid] = data;
    }
    return {
      lastUrl: this.lastUrl,
      lastUpdated: this.lastUpdated,
      count: this.elements.size,
      elements: obj
    };
  }
}

// Singleton instance
export const elementStore = new ElementStore();

export default ElementStore;
