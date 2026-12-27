/* CrawlVet static site interactions — theme toggle, copy buttons, tabs, filters. Zero network calls. */

const THEME_KEY = 'crawlvet-theme';

function storedTheme() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function effectiveTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'light' || attr === 'dark') return attr;
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function updateThemeButton() {
  const button = document.querySelector('[data-theme-toggle]');
  if (!button) return;
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  const label = next === 'dark' ? 'Switch to dark theme' : 'Switch to light theme';
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
  const icon = next === 'dark' ? '\u263e' : '\u2600';
  button.textContent = `${icon} Theme: ${next === 'dark' ? 'Dark' : 'Light'}`;
}

function initTheme() {
  updateThemeButton();
  const button = document.querySelector('[data-theme-toggle]');
  if (button) {
    button.addEventListener('click', () => {
      const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* storage unavailable: session-only toggle */
      }
      updateThemeButton();
    });
  }
  if (window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (!storedTheme()) updateThemeButton();
    };
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
    else if (typeof media.addListener === 'function') media.addListener(onChange);
  }
}

async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through to the legacy selection path */
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

function copyStatusElement(button) {
  const wrap = button.closest('[data-copy-wrap]');
  if (wrap) {
    const local = wrap.querySelector('.copy-status');
    if (local) return local;
  }
  return document.querySelector('[data-copy-status]');
}

const copyTimers = new WeakMap();
const buttonTimers = new WeakMap();

function flashStatus(element, message, isError) {
  if (!element) return;
  const previous = copyTimers.get(element);
  if (previous) window.clearTimeout(previous);
  element.textContent = message;
  element.style.color = isError ? 'var(--danger)' : 'var(--accent-strong)';
  const timer = window.setTimeout(() => {
    if (element.textContent === message) element.textContent = '';
    copyTimers.delete(element);
  }, 2400);
  copyTimers.set(element, timer);
}

function flashButtonLabel(button, label) {
  if (!(button instanceof HTMLButtonElement)) return;
  if (!button.dataset.copyOrigLabel) {
    button.dataset.copyOrigLabel = button.textContent ?? 'Copy';
  }
  const previous = buttonTimers.get(button);
  if (previous) window.clearTimeout(previous);
  button.textContent = label;
  const timer = window.setTimeout(() => {
    button.textContent = button.dataset.copyOrigLabel ?? 'Copy';
    buttonTimers.delete(button);
  }, 2000);
  buttonTimers.set(button, timer);
}

function initCopyButtons() {
  document.addEventListener('click', async (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('[data-copy-value], [data-copy-target]');
    if (!button) return;
    let text = '';
    const value = button.getAttribute('data-copy-value');
    if (value !== null) {
      text = value;
    } else {
      const selector = button.getAttribute('data-copy-target');
      const targetNode = selector ? document.querySelector(selector) : null;
      if (targetNode && 'value' in targetNode) text = String(targetNode.value);
      else if (targetNode) text = targetNode.textContent ?? '';
    }
    if (!text) {
      flashStatus(copyStatusElement(button), 'Nothing to copy yet.', true);
      return;
    }
    const ok = await copyToClipboard(text);
    flashButtonLabel(button, ok ? 'Copied' : 'Copy manually');
    flashStatus(
      copyStatusElement(button),
      ok ? 'Copied to clipboard.' : 'Copy failed — select the text and copy manually.',
      !ok,
    );
  });
}

function initTabs() {
  const roots = document.querySelectorAll('[data-tabs]');
  for (const root of roots) {
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const panels = [...root.querySelectorAll('[role="tabpanel"]')];
    if (tabs.length === 0 || panels.length === 0) continue;

    const activate = (index, moveFocus) => {
      const safeIndex = (index + tabs.length) % tabs.length;
      tabs.forEach((tab, tabIndex) => {
        const selected = tabIndex === safeIndex;
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
        tab.tabIndex = selected ? 0 : -1;
        const panelId = tab.getAttribute('aria-controls');
        const panel = panelId ? document.getElementById(panelId) : null;
        if (panel) panel.hidden = !selected;
      });
      if (moveFocus) tabs[safeIndex]?.focus();
    };

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(index, false));
      tab.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          event.preventDefault();
          activate(index + 1, true);
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          event.preventDefault();
          activate(index - 1, true);
        } else if (event.key === 'Home') {
          event.preventDefault();
          activate(0, true);
        } else if (event.key === 'End') {
          event.preventDefault();
          activate(tabs.length - 1, true);
        }
      });
    });

    const initial = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    activate(initial >= 0 ? initial : 0, false);
  }
}

function initPlaybooks() {
  const list = document.querySelector('[data-playbook-list]');
  if (!list) return;

  const cards = [...list.querySelectorAll('[data-playbook]')];
  const search = document.querySelector('[data-playbook-search]');
  const domainButtons = [...document.querySelectorAll('[data-domain-filter]')];
  const platformButtons = [...document.querySelectorAll('[data-platform-filter]')];
  const count = document.querySelector('[data-playbook-count]');
  const empty = document.querySelector('[data-playbook-empty]');

  const state = { query: '', domain: 'all', platform: 'generic' };

  const apply = () => {
    let visible = 0;
    for (const card of cards) {
      const domainMatch = state.domain === 'all' || card.dataset.domain === state.domain;
      const haystack = card.dataset.search ?? '';
      const queryMatch = state.query === '' || haystack.includes(state.query);
      const show = domainMatch && queryMatch;
      card.hidden = !show;
      if (show) visible += 1;
      for (const step of card.querySelectorAll('[data-platform-step]')) {
        step.hidden = step.dataset.platformStep !== state.platform;
      }
    }
    if (count) {
      count.textContent = `${visible} of ${cards.length} playbooks shown`;
    }
    if (empty) empty.hidden = visible > 0;
  };

  if (search) {
    search.addEventListener('input', () => {
      state.query = search.value.trim().toLowerCase();
      apply();
    });
  }
  for (const button of domainButtons) {
    button.addEventListener('click', () => {
      state.domain = button.dataset.domainFilter ?? 'all';
      for (const other of domainButtons) {
        other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
      }
      apply();
    });
  }
  for (const button of platformButtons) {
    button.addEventListener('click', () => {
      state.platform = button.dataset.platformFilter ?? 'generic';
      for (const other of platformButtons) {
        other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
      }
      apply();
    });
  }
  apply();
}

function init() {
  initTheme();
  initCopyButtons();
  initTabs();
  initPlaybooks();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
