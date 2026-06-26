'use strict';

/**
 * Simple in-memory cache with TTL support and automatic garbage collection.
 */
class MemoryCache {
  constructor() {
    this.cache = new Map();
    // Run garbage collection every 5 minutes
    this.gcInterval = setInterval(() => this.gc(), 5 * 60 * 1000);
    if (this.gcInterval.unref) {
      this.gcInterval.unref(); // Prevent blocking process exit
    }
  }

  /**
   * Set a value in the cache
   * @param {string} key - Cache key
   * @param {any} value - Cache value
   * @param {number} ttlMs - Time-To-Live in milliseconds
   */
  set(key, value, ttlMs) {
    const expiresAt = Date.now() + ttlMs;
    this.cache.set(key, { value, expiresAt });
  }

  /**
   * Retrieve a value from the cache
   * @param {string} key - Cache key
   * @returns {any|null} The cached value, or null if missing/expired
   */
  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  /**
   * Delete a key from the cache
   * @param {string} key
   */
  delete(key) {
    this.cache.delete(key);
  }

  /**
   * Clear the entire cache
   */
  clear() {
    this.cache.clear();
  }

  /**
   * Garbage collect expired keys
   */
  gc() {
    const now = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (now > entry.expiresAt) {
        this.cache.delete(key);
      }
    }
  }
}

module.exports = new MemoryCache();
