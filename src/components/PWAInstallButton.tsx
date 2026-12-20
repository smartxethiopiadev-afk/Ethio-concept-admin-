import React, {useState} from 'react';
import {Download, Monitor, Share, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  label?: string;
  showInstalledLabel?: boolean;
}

export const InstallGuideModal: React.FC<{
  open: boolean;
  onClose: () => void;
  isIOS: boolean;
}> = ({open, onClose, isIOS}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-guide-title"
    >
      <div
        className="w-full md:max-w-md rounded-t-2xl md:rounded-xl bg-white dark:bg-slate-900 border-t md:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4 md:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3
              id="install-guide-title"
              className="font-display text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Install Ethio Concept Admin App
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Launch fullscreen from your home screen with offline shell caching
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close installation guide"
            className="min-h-[40px] min-w-[40px] -mr-2 -mt-1 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3 text-sm text-slate-700 dark:text-slate-300">
          {isIOS ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100 text-xs">
                <Share className="w-4 h-4 text-emerald-600" />
                <span>iPhone / iPad (Safari)</span>
              </div>
              <ol className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                <li>1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
                <li>2. Scroll down and select <strong>Add to Home Screen</strong>.</li>
                <li>3. Tap <strong>Add</strong> to install EthioAdmin.</li>
              </ol>
            </div>
          ) : (
            <>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100 text-xs">
                  <Smartphone className="w-4 h-4 text-emerald-600" />
                  <span>Android (Chrome / Edge)</span>
                </div>
                <ol className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                  <li>1. Open this site in Chrome or Edge on your phone.</li>
                  <li>2. Tap the <strong>⋮ menu</strong> at top-right.</li>
                  <li>3. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                </ol>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100 text-xs">
                  <Monitor className="w-4 h-4 text-emerald-600" />
                  <span>Desktop (Chrome / Edge)</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Click the <strong>install icon</strong> on the right side of the browser
                  address bar to run EthioAdmin as a standalone desktop window.
                </p>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full min-h-[44px] rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 transition-opacity"
        >
          Got it
        </button>
      </div>
    </div>
  );
};

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  label,
  showInstalledLabel = false,
}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (!showInstalledLabel) return null;
    return (
      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
        Installed
      </span>
    );
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{label || (compact ? 'Install' : 'Install App')}</span>
      </button>

      <InstallGuideModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        isIOS={isIOS}
      />
    </>
  );
};
