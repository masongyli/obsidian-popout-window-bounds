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

// Same units/format Obsidian itself uses when it saves popout bounds.
function boundsOf(win) {
  if (!win || win.closed) return null;
  const ew = win.electronWindow;
  try {
    if (ew && (ew.isMaximized() || ew.isFullScreen() || ew.isMinimized())) return null;
  } catch (e) { /* ignore */ }
  return { x: win.screenX, y: win.screenY, width: win.outerWidth, height: win.outerHeight };
}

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
          if (plugin.settings.rememberBounds) {
            key = PREFIX + name;
            if (!app.loadLocalStorage(key)) app.saveLocalStorage(key, fittedBounds(this));
          } else {
            key = FIT_PREFIX + name;
            app.saveLocalStorage(key, fittedBounds(this));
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
