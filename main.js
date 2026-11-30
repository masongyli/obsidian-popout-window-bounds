'use strict';
// Popout Window Bounds
// Obsidian 1.14 opens Settings / Community plugins / Community themes in their own
// window, at a hard-coded size, always centered on the main window, and it never
// remembers what you resize/move them to. Obsidian already has (unused) code to
// save & restore those bounds via `popoutStorageKey`; this plugin switches it on.
//
// Setting "Remember last position and size":
//   on  -> reopen where you last left the window (key: popout-window-bounds-<name>)
//   off -> always open at 90% of the main window, centered (temporary key:
//          popout-window-bounds-fit-<name>, deleted on close). Remembered bounds
//          are left untouched, so turning it back on restores them.

const { Plugin, PluginSettingTab, Setting, Notice } = require('obsidian');

const PREFIX = 'popout-window-bounds-';
const FIT_PREFIX = PREFIX + 'fit-';
const NAMES = ['settings', 'community-plugins', 'community-themes', 'community'];
const FIT_RATIO = 0.9; // default size: at most 90% of the main window
const DEFAULT_SETTINGS = { rememberBounds: true };

function findPopoutBase(obj) {
  let p = obj && Object.getPrototypeOf(obj);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  while (p && p !== Object.prototype) {
    if (own(p, 'open') && own(p, 'close') && own(p, 'getPopoutOptions') && own(p, 'isInPopoutWindow')) return p;
    p = Object.getPrototypeOf(p);
  }
  return null;
}

function nameFor(modal) {
  const cl = modal && modal.modalEl && modal.modalEl.classList;
  if (!cl) return null;
  if (cl.contains('mod-settings')) return 'settings';
  if (cl.contains('mod-community-theme')) return 'community-themes';
  if (cl.contains('mod-community-plugin')) return 'community-plugins';
  if (cl.contains('mod-community-modal')) return 'community';
  return null;
}

const isOurKey = (k) => typeof k === 'string' && k.startsWith(PREFIX);
const isFitKey = (k) => typeof k === 'string' && k.startsWith(FIT_PREFIX);

// Default size (shrunk to fit inside the main window), centered on the main window.
function fittedBounds(modal) {
  const opts = (typeof modal.getPopoutOptions === 'function' && modal.getPopoutOptions()) || {};
  const width = Math.round(Math.min(opts.width || 900, window.outerWidth * FIT_RATIO));
  const height = Math.round(Math.min(opts.height || 700, window.outerHeight * FIT_RATIO));
  const x = Math.round(window.screenX + (window.outerWidth - width) / 2);
  const y = Math.round(window.screenY + (window.outerHeight - height) / 2);
  return { x, y, width, height };
}

const plainRect = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });

// Bounds in the units Obsidian uses when it creates the window (BrowserWindow bounds).
// Do NOT use win.screenX/outerWidth: on Windows they include the invisible resize
// border (~4px per side), so saving them made the window grow by 8x4px on every
// open/close until it no longer fit on the screen.
function boundsOf(win) {
  if (!win || win.closed) return null;
  const ew = win.electronWindow;
  try {
    if (ew) {
      if (ew.isMaximized() || ew.isFullScreen() || ew.isMinimized()) return null;
      return plainRect(ew.getBounds());
    }
  } catch (e) { /* fall through */ }
  return { x: win.screenX, y: win.screenY, width: win.outerWidth, height: win.outerHeight };
}

// Work area (screen minus taskbar) of the display the bounds are on.
function workAreaFor(b) {
  try {
    const scr = window.electron && window.electron.remote && window.electron.remote.screen;
    if (scr) return plainRect(scr.getDisplayMatching(b).workArea);
  } catch (e) { /* fall through */ }
  const s = window.screen;
  return { x: s.availLeft || 0, y: s.availTop || 0, width: s.availWidth, height: s.availHeight };
}

// Shrink and move the bounds so the whole window, title bar buttons included,
// is on screen.
function clampToScreen(b) {
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return null;
  const wa = workAreaFor(b);
  const width = Math.min(b.width, wa.width);
  const height = Math.min(b.height, wa.height);
  const x = Math.min(Math.max(b.x, wa.x), wa.x + wa.width - width);
  const y = Math.min(Math.max(b.y, wa.y), wa.y + wa.height - height);
  return { x, y, width, height };
}

const sameRect = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

class PopoutWindowBoundsSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Remember last position and size')
      .setDesc(
        'On: the Settings, Community plugins and Community themes windows reopen where you last left them. ' +
        'Off: they always open at 90% of the main Obsidian window, centered on it.'
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.rememberBounds).onChange(async (value) => {
          this.plugin.settings.rememberBounds = value;
          await this.plugin.saveSettings();
        })
      );
  }
}

module.exports = class PopoutWindowBoundsPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.addSettingTab(new PopoutWindowBoundsSettingTab(this.app, this));

    const plugin = this;
    const app = this.app;
    const base = findPopoutBase(app.setting);
    if (!base) {
      console.warn('[popout-window-bounds] Could not find Obsidian popout modal class; plugin inactive.');
      new Notice('Popout Window Bounds: this Obsidian version is not supported.');
      return;
    }

    const origOpen = base.open;
    const origClose = base.close;

    base.open = function (...args) {
      try {
        const usePopout = typeof this.shouldUsePopout === 'function' && this.shouldUsePopout();
        const name = nameFor(this);
        if (usePopout && name && !this.isInPopoutWindow() && (!this.popoutStorageKey || isOurKey(this.popoutStorageKey))) {
          let key;
          // Obsidian only checks that a saved position is on a display; it never
          // shrinks a saved size, so always clamp before it reads the bounds.
          if (plugin.settings.rememberBounds) {
            key = PREFIX + name;
            const saved = app.loadLocalStorage(key);
            const fixed = clampToScreen(saved) || clampToScreen(fittedBounds(this));
            if (!sameRect(saved, fixed)) app.saveLocalStorage(key, fixed);
          } else {
            key = FIT_PREFIX + name;
            app.saveLocalStorage(key, clampToScreen(fittedBounds(this)));
          }
          this.popoutStorageKey = key;
        }
      } catch (e) {
        console.error('[popout-window-bounds] open hook failed', e);
      }
      return origOpen.apply(this, args);
    };

    base.close = function (...args) {
      const key = this.popoutStorageKey;
      const fit = isFitKey(key);
      const remember = isOurKey(key) && !fit;
      let snapshot = null, prior = null;
      if (remember) {
        try {
          snapshot = boundsOf(typeof this.getPopoutWindow === 'function' ? this.getPopoutWindow() : null);
          prior = app.loadLocalStorage(key);
        } catch (e) { /* ignore */ }
      }
      const result = origClose.apply(this, args);
      try {
        if (fit) {
          app.saveLocalStorage(key, null); // temporary bounds, never kept
        } else if (remember) {
          // Save the new bounds only while remembering is on and the window wasn't
          // maximized/minimized; otherwise keep whatever was remembered before.
          const keep = snapshot && plugin.settings.rememberBounds ? snapshot : prior;
          app.saveLocalStorage(key, keep || null);
        }
      } catch (e) { /* ignore */ }
      return result;
    };

    this.register(() => {
      base.open = origOpen;
      base.close = origClose;
      const s = app.setting;
      if (s && isOurKey(s.popoutStorageKey)) s.popoutStorageKey = null;
    });

    this.addCommand({
      id: 'reset-saved-popout-bounds',
      name: 'Reset saved pop-out window sizes/positions',
      callback: () => {
        NAMES.forEach((n) => {
          app.saveLocalStorage(PREFIX + n, null);
          app.saveLocalStorage(FIT_PREFIX + n, null);
        });
        new Notice('Pop-out window sizes reset. Close and reopen Settings to apply.');
      },
    });
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
};
