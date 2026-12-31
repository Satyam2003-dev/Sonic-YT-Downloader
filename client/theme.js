'use strict';

// Loaded in <head>, so the page never flashes the wrong appearance or accent
(() => {
  const system = window.matchMedia('(prefers-color-scheme: light)');
  const ACCENTS = ['golden-gate', 'pacific-blue', 'sierra-pine', 'sonoma-violet', 'mojave-rose', 'solar-yellow'];
  window.applyMode = () => {
    const saved = localStorage.getItem('sonic_mode');
    const mode = ['dark', 'light'].includes(saved) ? saved : (system.matches ? 'light' : 'dark');
    document.documentElement.dataset.mode = mode;

    const savedAccent = localStorage.getItem('sonic_accent');
    const accent = ACCENTS.includes(savedAccent) ? savedAccent : 'golden-gate';
    document.documentElement.dataset.accent = accent;

    document.dispatchEvent(new Event('modechange'));
  };
  system.addEventListener('change', window.applyMode);
  window.applyMode();
})();
