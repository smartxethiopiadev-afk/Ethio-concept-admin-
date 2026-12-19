import React, {useState} from 'react';
import {Download, Monitor, Share, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallModalProps {
  open: boolean;
  onClose: () => void;
}

export const PWAInstallModal: React.FC<PWAInstallModalProps> = ({
  open,
  onClose,
}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showManualSteps, setShowManualSteps] = useState(false);

  if (!open || isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        onClose();
      }
      return;
    }
    setShowManualSteps(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-popup-title"
    >
      <div
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <img
              src="/pwa-192x192.png"
              alt="Ethio Concept Admin"
              className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-800 shrink-0"
            />
            <div>
              <h2
                id="pwa-popup-title"
                className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100"
              >
                Install EthioAdmin App
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add to your home screen for fast, fullscreen access
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install prompt"
            className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {(showManualSteps || (!isInstallable && isIOS)) && (
          <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
            {isIOS ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Share className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>iPhone / iPad (Safari)</span>
                </div>
                <p>1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.</p>
                <p>2. Scroll down and tap <strong>Add to Home Screen</strong>.</p>
                <p>3. Tap <strong>Add</strong> to install EthioAdmin.</p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Android Chrome / Edge</span>
                </div>
                <p>
                  Tap the <strong>⋮ menu</strong> at top-right, then select{' '}
                  <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                </p>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Monitor className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Desktop Chrome / Edge</span>
                </div>
                <p>
                  Click the <strong>Install icon</strong> in your browser address bar
                  (available when opened directly on your HTTPS domain or Vercel URL).
                </p>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-[46px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            Not Now
          </button>
          <button
            type="button"
            onClick={handleInstallClick}
            className="flex-1 min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>
              {isInstallable ? 'Install Now' : isIOS ? 'How to Install' : 'Install Guide'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
