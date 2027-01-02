'use strict';

// Loaded in <head>, so the page never flashes the wrong appearance or accent
(() => {
  const system = window.matchMedia('(prefers-color-scheme: light)');
  const ACCENTS = ['red', 'golden-gate', 'solar-yellow', 'sierra-pine', 'pacific-blue', 'indigo', 'sonoma-violet'];
  window.applyMode = () => {
    const saved = localStorage.getItem('sonic_mode');
    const mode = ['dark', 'light'].includes(saved) ? saved : (system.matches ? 'light' : 'dark');
    document.documentElement.dataset.mode = mode;

    let savedAccent = localStorage.getItem('sonic_accent');
    if (savedAccent === 'mojave-rose') savedAccent = 'red'; // the rose theme became red
    const accent = ACCENTS.includes(savedAccent) ? savedAccent : 'golden-gate';
    document.documentElement.dataset.accent = accent;

    document.dispatchEvent(new Event('modechange'));
  };
  system.addEventListener('change', window.applyMode);
  window.applyMode();
})();
