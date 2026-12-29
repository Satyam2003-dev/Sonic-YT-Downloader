'use strict';

// Loaded in <head>, so the page never flashes the wrong wood
(() => {
  const system = window.matchMedia('(prefers-color-scheme: light)');
  window.applyMode = () => {
    const saved = localStorage.getItem('sonic_mode');
    const mode = ['dark', 'light'].includes(saved) ? saved : (system.matches ? 'light' : 'dark');
    document.documentElement.dataset.mode = mode;
    document.dispatchEvent(new Event('modechange'));
  };
  system.addEventListener('change', window.applyMode);
  window.applyMode();
})();
