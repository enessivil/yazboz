/**
 * Yazboz — PWA Lifecycle, Offline Detection, Install Guide, Wake Lock & Tactile Feedback
 */

export class PWAController {
  constructor({ onInstallReady, onUpdateAvailable, onOnlineChange, onWakeLockChange }) {
    this.deferredPrompt = null;
    this.swRegistration = null;
    this.wakeLockSentinel = null;
    this.audioCtx = null;
    this.onInstallReady = onInstallReady || (() => {});
    this.onUpdateAvailable = onUpdateAvailable || (() => {});
    this.onOnlineChange = onOnlineChange || (() => {});
    this.onWakeLockChange = onWakeLockChange || (() => {});
  }

  get isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  get isIOS() {
    const ua = window.navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  }

  get supportsWakeLock() {
    return 'wakeLock' in navigator;
  }

  init() {
    // Install prompt (Android / Chromium / Edge)
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e;
      this.onInstallReady({ mode: 'native' });
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.onInstallReady({ mode: 'installed' });
    });

    // If iOS Safari and not already installed, still surface install button with visual guide
    if (this.isIOS && !this.isStandalone) {
      this.onInstallReady({ mode: 'ios' });
    }

    // Online / Offline connectivity
    const emitOnline = () => this.onOnlineChange(navigator.onLine);
    window.addEventListener('online', emitOnline);
    window.addEventListener('offline', emitOnline);
    emitOnline();

    // Register Service Worker (relative path for GitHub Pages subpath compatibility!)
    if ('serviceWorker' in navigator) {
      if (document.readyState === 'complete') {
        this.registerSW();
      } else {
        window.addEventListener('load', () => this.registerSW(), { once: true });
      }
    }

    // Re-acquire wake lock when returning to tab
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this._wantWakeLock) {
        this.setWakeLock(true);
      }
    });
  }

  async registerSW() {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      this.swRegistration = reg;

      if (reg.waiting) {
        this.onUpdateAvailable(() => this.applyUpdate());
      }

      reg.addEventListener('updatefound', () => {
        const nextWorker = reg.installing;
        if (!nextWorker) return;
        nextWorker.addEventListener('statechange', () => {
          if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
            this.onUpdateAvailable(() => this.applyUpdate());
          }
        });
      });

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (this._reloading) return;
        this._reloading = true;
        window.location.reload();
      });
    } catch (err) {
      // Service worker might be skipped on file:// protocol — app still works cleanly
      console.warn('SW registration skipped:', err?.message || err);
    }
  }

  applyUpdate() {
    if (this.swRegistration && this.swRegistration.waiting) {
      this.swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  }

  async triggerInstall() {
    if (this.deferredPrompt) {
      this.deferredPrompt.prompt();
      const choice = await this.deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        this.deferredPrompt = null;
        return { status: 'accepted' };
      }
      return { status: 'dismissed' };
    }
    if (this.isIOS) {
      return { status: 'ios-guide' };
    }
    return { status: 'manual-guide' };
  }

  async setWakeLock(enabled) {
    this._wantWakeLock = Boolean(enabled);
    if (!this.supportsWakeLock) {
      this.onWakeLockChange(false);
      return false;
    }
    try {
      if (enabled) {
        if (!this.wakeLockSentinel) {
          this.wakeLockSentinel = await navigator.wakeLock.request('screen');
          this.wakeLockSentinel.addEventListener('release', () => {
            this.wakeLockSentinel = null;
            this.onWakeLockChange(false);
          });
        }
        this.onWakeLockChange(true);
        return true;
      } else {
        if (this.wakeLockSentinel) {
          await this.wakeLockSentinel.release();
          this.wakeLockSentinel = null;
        }
        this.onWakeLockChange(false);
        return false;
      }
    } catch {
      this.onWakeLockChange(false);
      return false;
    }
  }

  haptic(pattern = 10, enabled = true) {
    if (!enabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on unsupported browsers
      }
    }
  }

  clickSound(type = 'tap', enabled = false) {
    if (!enabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.audioCtx) this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();

      if (type === 'commit') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(760, now + 0.065);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(gain).connect(this.audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.095);
      } else if (type === 'undo') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(280, now + 0.07);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        osc.connect(gain).connect(this.audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.085);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(640, now);
        gain.gain.setValueAtTime(0.04, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
        osc.connect(gain).connect(this.audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.04);
      }
    } catch {
      // Ignore audio restrictions
    }
  }
}
