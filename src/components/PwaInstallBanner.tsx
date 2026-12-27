import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  Download,
  ExternalLink,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { useLanguage } from '../utils/i18n';
import {
  closePwaInstallGuide,
  dismissInstallBanner,
  getPwaSnapshot,
  openPwaInstallGuide,
  promptNativeInstall,
  subscribePwaState,
} from '../utils/pwa';

export interface PwaInstallBannerProps {
  /** Hide the automatic floating card (e.g. while a full-screen modal is open). Manual guide still works. */
  suppressed?: boolean;
  /** Optional extra bottom offset class when another floating bar sits at the bottom. */
  className?: string;
}

export const PwaInstallBanner: React.FC<PwaInstallBannerProps> = ({
  suppressed = false,
  className = '',
}) => {
  const { t } = useLanguage();
  const { site } = useArchiveConfig();
  const appName = t(site.shortTitleNl, site.shortTitleEn);
  const snapshot = useSyncExternalStore(subscribePwaState, getPwaSnapshot, getPwaSnapshot);

  useEffect(() => {
    if (!snapshot.guideOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closePwaInstallGuide();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [snapshot.guideOpen]);

  const handleNativeInstall = useCallback(() => {
    void promptNativeInstall();
  }, []);

  const showFloatingNative =
    !suppressed &&
    snapshot.isMobile &&
    !snapshot.standalone &&
    !snapshot.installed &&
    !snapshot.dismissed &&
    snapshot.canInstallNative &&
    !snapshot.guideOpen;

  const showFloatingIos =
    !suppressed &&
    !snapshot.standalone &&
    !snapshot.installed &&
    !snapshot.dismissed &&
    !snapshot.canInstallNative &&
    snapshot.isIos &&
    !snapshot.guideOpen;

  if (!showFloatingNative && !showFloatingIos && !snapshot.guideOpen) {
    return null;
  }

  return (
    <>
      {/* 1. Native install floating bottom card (Android / Chrome / Edge) */}
      {showFloatingNative && (
        <aside
          role="region"
          aria-label={t(`Installeer ${appName} als app`, `Install ${appName} as an app`)}
          className={`fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom,0px)+14px)] z-40 sm:inset-x-auto sm:left-5 sm:bottom-5 sm:w-[372px] ${className}`}
        >
          <div className="relative overflow-hidden rounded-2xl border border-[#DFD8C8] bg-[#FAF8F3]/96 p-3.5 text-[#1C1A17] shadow-[0_12px_36px_rgba(28,25,20,0.14),0_2px_6px_rgba(28,25,20,0.06)] backdrop-blur-md">
            <div className="flex items-start gap-3">
              <img
                src="/icons/icon-192.png"
                alt=""
                width={44}
                height={44}
                decoding="async"
                className="h-11 w-11 shrink-0 rounded-xl shadow-sm ring-1 ring-[#1B433B]/15"
              />
              <div className="min-w-0 flex-1 pr-6">
                <p className="font-serif-display text-[17px] font-semibold leading-tight text-[#1C1A17]">
                  {t(`Installeer ${appName} als app`, `Install ${appName} as an app`)}
                </p>
                <p className="mt-0.5 text-[12px] leading-snug text-[#5C5850]">
                  {t(
                    'Open direct vanaf je beginscherm, zonder adresbalk.',
                    'Open directly from your home screen, full-screen.',
                  )}
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleNativeInstall}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#1B433B] px-3.5 py-1.5 text-[12px] font-medium text-[#FAF7F0] shadow-sm transition-colors hover:bg-[#15352E] active:scale-[0.98]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t('Installeer', 'Install')}
                  </button>
                  <button
                    type="button"
                    onClick={dismissInstallBanner}
                    className="rounded-full px-2.5 py-1.5 text-[12px] font-medium text-[#6B665D] transition-colors hover:bg-[#ECE8DD] hover:text-[#1C1A17]"
                  >
                    {t('Later', 'Later')}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={dismissInstallBanner}
              aria-label={t('Sluit installatiemelding', 'Dismiss install prompt')}
              className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full text-[#7A746A] transition-colors hover:bg-[#ECE8DD] hover:text-[#1C1A17]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </aside>
      )}

      {/* 2. iPhone / iPad Safari floating 2-step card */}
      {showFloatingIos && (
        <aside
          role="region"
          aria-label={t(`Zet ${appName} op je beginscherm`, `Add ${appName} to your Home Screen`)}
          className={`fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom,0px)+14px)] z-40 sm:inset-x-auto sm:left-5 sm:bottom-5 sm:w-[384px] ${className}`}
        >
          <div className="relative overflow-hidden rounded-2xl border border-[#DFD8C8] bg-[#FAF8F3]/96 p-3.5 text-[#1C1A17] shadow-[0_12px_36px_rgba(28,25,20,0.14),0_2px_6px_rgba(28,25,20,0.06)] backdrop-blur-md">
            <div className="flex items-start gap-3">
              <img
                src="/icons/icon-192.png"
                alt=""
                width={42}
                height={42}
                decoding="async"
                className="h-[42px] w-[42px] shrink-0 rounded-xl shadow-sm ring-1 ring-[#1B433B]/15"
              />
              <div className="min-w-0 flex-1 pr-6">
                <p className="font-serif-display text-[17px] font-semibold leading-tight text-[#1C1A17]">
                  {t(`Zet ${appName} op je beginscherm`, `Add ${appName} to Home Screen`)}
                </p>

                {snapshot.isIosInApp ? (
                  <p className="mt-1 text-[12px] leading-snug text-[#5C5850]">
                    {t(
                      'Open deze pagina eerst in Safari en kies daarna ‘Zet op beginscherm’.',
                      'Open this page in Safari first, then choose ‘Add to Home Screen’.',
                    )}
                  </p>
                ) : (
                  <div className="mt-1.5 flex flex-col gap-1 text-[12px] leading-snug text-[#4E4A43]">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1B433B]/10 text-[#1B433B]">
                        <Share className="h-3 w-3" />
                      </span>
                      <span>
                        {t('1. Tik onderin op ', '1. Tap ')}
                        <strong className="font-semibold text-[#1C1A17]">
                          {t('Delen', 'Share')}
                        </strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#8C5E3C]/12 text-[#8C5E3C]">
                        <PlusSquare className="h-3 w-3" />
                      </span>
                      <span>
                        {t('2. Kies ', '2. Choose ')}
                        <strong className="font-semibold text-[#1C1A17]">
                          {t('‘Zet op beginscherm’', '‘Add to Home Screen’')}
                        </strong>
                      </span>
                    </div>
                  </div>
                )}

                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={openPwaInstallGuide}
                    className="rounded-full bg-[#EFECE3] px-3 py-1 text-[11.5px] font-medium text-[#1B433B] transition-colors hover:bg-[#E5E0D3]"
                  >
                    {t('Bekijk stappen', 'View steps')}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={dismissInstallBanner}
              aria-label={t('Sluit installatiemelding', 'Dismiss install prompt')}
              className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full text-[#7A746A] transition-colors hover:bg-[#ECE8DD] hover:text-[#1C1A17]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </aside>
      )}

      {/* 3. Visual Install Guide Modal (triggered from header/account menu or "View steps") */}
      {snapshot.guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-[75] flex items-end justify-center bg-[#1C1A17]/45 p-3 backdrop-blur-[2px] sm:items-center sm:p-5"
          onClick={closePwaInstallGuide}
        >
          <div
            className="relative w-full max-w-md overflow-hidden rounded-2xl border border-[#DFD8C8] bg-[#FAF8F3] p-5 text-[#1C1A17] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={closePwaInstallGuide}
              aria-label={t('Sluiten', 'Close')}
              className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full text-[#7A746A] transition-colors hover:bg-[#ECE8DD] hover:text-[#1C1A17]"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-3.5 pr-8">
              <img
                src="/icons/icon-192.png"
                alt=""
                width={52}
                height={52}
                decoding="async"
                className="h-[52px] w-[52px] shrink-0 rounded-2xl shadow-sm ring-1 ring-[#1B433B]/15"
              />
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#8C5E3C]">
                  {t('App op je apparaat', 'App on your device')}
                </p>
                <h2
                  id="pwa-install-guide-title"
                  className="font-serif-display text-[22px] font-semibold leading-tight text-[#1C1A17]"
                >
                  {t(`Installeer ${appName}`, `Install ${appName}`)}
                </h2>
              </div>
            </div>

            <p className="mt-3 text-[13px] leading-relaxed text-[#5C5850]">
              {t(
                'Open het familiearchief met één tik vanaf je beginscherm, beeldvullend en zonder adresbalk. Je familiegegevens blijven altijd veilig achter je eigen login.',
                'Open the family archive in one tap from your home screen, full-screen and without the address bar. Your family records always stay safely behind your own login.',
              )}
            </p>

            {snapshot.canInstallNative ? (
              <div className="mt-4 rounded-xl border border-[#E6E0D2] bg-white p-4">
                <p className="text-[13px] text-[#3F3C36]">
                  {t(
                    'Je browser ondersteunt directe installatie met één klik.',
                    'Your browser supports direct one-click installation.',
                  )}
                </p>
                <button
                  type="button"
                  onClick={handleNativeInstall}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#1B433B] px-4 py-2.5 text-[13px] font-medium text-[#FAF7F0] shadow-sm transition-colors hover:bg-[#15352E]"
                >
                  <Download className="h-4 w-4" />
                  {t(`Installeer ${appName} nu`, `Install ${appName} now`)}
                </button>
              </div>
            ) : snapshot.isIos ? (
              <ol className="mt-4 space-y-2.5">
                {snapshot.isIosInApp && (
                  <li className="flex items-start gap-3 rounded-xl border border-[#E5D3B3] bg-[#FDF8EE] p-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#8C5E3C]/15 text-[#8C5E3C]">
                      <ExternalLink className="h-4 w-4" />
                    </span>
                    <div className="text-[12.5px] leading-snug text-[#4A4136]">
                      <p className="font-semibold text-[#1C1A17]">
                        {t('Eerst: open in Safari', 'First: open in Safari')}
                      </p>
                      <p className="mt-0.5">
                        {t(
                          'Tik op het Safari- of menu-icoon om de pagina buiten de app-browser te openen.',
                          'Tap the Safari or browser menu icon to leave the in-app browser.',
                        )}
                      </p>
                    </div>
                  </li>
                )}

                <li className="flex items-start gap-3 rounded-xl border border-[#E6E0D2] bg-white p-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1B433B]/10 text-[#1B433B]">
                    <Share className="h-4 w-4" />
                  </span>
                  <div className="text-[12.5px] leading-snug text-[#5C5850]">
                    <p className="font-semibold text-[#1C1A17]">
                      {t('1. Tik onderin op Delen', '1. Tap Share at the bottom')}
                    </p>
                    <p className="mt-0.5">
                      {t(
                        'Het vierkantje met het pijltje omhoog in de menubalk van Safari.',
                        'The square icon with the upward arrow in Safari’s toolbar.',
                      )}
                    </p>
                  </div>
                </li>

                <li className="flex items-start gap-3 rounded-xl border border-[#E6E0D2] bg-white p-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#8C5E3C]/12 text-[#8C5E3C]">
                    <PlusSquare className="h-4 w-4" />
                  </span>
                  <div className="text-[12.5px] leading-snug text-[#5C5850]">
                    <p className="font-semibold text-[#1C1A17]">
                      {t('2. Kies ‘Zet op beginscherm’', '2. Choose ‘Add to Home Screen’')}
                    </p>
                    <p className="mt-0.5">
                      {t(
                        'Scroll iets omlaag in het deelmenu en tik rechtsboven op ‘Voeg toe’.',
                        'Scroll slightly down in the share sheet, then tap ‘Add’ in the top right.',
                      )}
                    </p>
                  </div>
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-2.5 rounded-xl border border-[#E6E0D2] bg-white p-4 text-[12.5px] leading-relaxed text-[#5C5850]">
                <div className="flex items-start gap-2.5">
                  <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#1B433B]" />
                  <div>
                    <p className="font-semibold text-[#1C1A17]">
                      {t('Chrome / Edge / Android', 'Chrome / Edge / Android')}
                    </p>
                    <p className="mt-0.5">
                      {t(
                        'Open het browsermenu (⋮) of het installatie-icoon in de adresbalk en kies ‘App installeren’ of ‘Toevoegen aan startscherm’.',
                        'Open the browser menu (⋮) or the install icon in the address bar and choose ‘Install app’ or ‘Add to Home screen’.',
                      )}
                    </p>
                  </div>
                </div>
                <div className="border-t border-[#EFECE3] pt-2.5">
                  <p className="font-semibold text-[#1C1A17]">
                    {t('Safari op Mac of iPhone', 'Safari on Mac or iPhone')}
                  </p>
                  <p className="mt-0.5">
                    {t(
                      'Kies Delen → ‘Zet in Dock’ (Mac) of ‘Zet op beginscherm’ (iPhone/iPad).',
                      'Choose Share → ‘Add to Dock’ (Mac) or ‘Add to Home Screen’ (iPhone/iPad).',
                    )}
                  </p>
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={closePwaInstallGuide}
                className="rounded-full bg-[#EFECE3] px-4 py-2 text-[12.5px] font-medium text-[#1C1A17] transition-colors hover:bg-[#E4DFD1]"
              >
                {t('Begrepen', 'Got it')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default PwaInstallBanner;
