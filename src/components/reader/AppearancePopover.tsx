import type { CSSProperties } from 'react';
import { useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { RotateCcw } from 'lucide-react';
import type { BookFormat } from '../../types/library';
import type {
  EpubColumnMode,
  EpubFlowMode,
  FontWeightBoost,
  PdfDarkStyle,
  PdfViewMode,
  ProseAlign,
  ProseFontFamily,
  ReaderSettings,
  RunningChromeMode,
  ThemePreset,
  WidthMode,
} from '../../types/reader';
import { isDarkBackground } from '../../engine/darkModeAdapter';
import {
  DEFAULT_LINE_HEIGHT,
  MAX_FONT_SCALE,
  MAX_LINE_HEIGHT,
  MAX_MAX_WIDTH_PX,
  MIN_FONT_SCALE,
  MIN_LINE_HEIGHT,
  MIN_MAX_WIDTH_PX,
} from '../../stores/useSettingsStore';
import { SPRING_SMOOTH, SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './AppearancePopover.module.css';

const THEME_PRESETS: Array<{ id: ThemePreset; label: string; swatch: string }> = [
  { id: 'default', label: 'Default', swatch: '#FFFFFF' },
  { id: 'sepia', label: 'Sepia', swatch: '#F4ECD8' },
  { id: 'solarized-light', label: 'Solar', swatch: '#FDF6E3' },
  { id: 'soft-gray', label: 'Gray', swatch: '#E8EAED' },
  { id: 'forest', label: 'Forest', swatch: '#ECF3EE' },
  { id: 'dark', label: 'Dark', swatch: '#1C1E24' },
  { id: 'nord', label: 'Nord', swatch: '#242933' },
  { id: 'solarized-dark', label: 'Teal', swatch: '#002B36' },
  { id: 'oled', label: 'OLED', swatch: '#090A0D' },
];

const PARAGRAPH_GAP_PRESETS: Array<{ label: string; value: number }> = [
  { label: 'Tight', value: 0 },
  { label: 'Cozy', value: 0.45 },
  { label: 'Relaxed', value: 0.75 },
  { label: 'Wide', value: 1.1 },
];

const HEX_COLOR_RE = /^#[0-9A-F]{6}$/;

function sliderStyle(value: number, min: number, max: number): CSSProperties {
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return { '--slider-pct': `${pct.toFixed(1)}%` } as CSSProperties;
}

interface AppearancePopoverProps {
  open: boolean;
  bookFormat: BookFormat;
  settings: ReaderSettings;
  onSelectTheme: (theme: ThemePreset) => void;
  onSelectCustomBg: (hex: string) => void;
  onSetFontScale: (scale: number) => void;
  onStepFontScale: (delta: number) => void;
  onSetLineHeight: (lineHeight: number) => void;
  onSetParagraphSpacing: (spacingEm: number) => void;
  onSetMaxWidth: (maxWidthPx: number) => void;
  onSetWidthMode: (mode: WidthMode) => void;
  onSetPdfTrimMargins?: (enabled: boolean) => void;
  onSetPdfDarkStyle?: (style: PdfDarkStyle) => void;
  onSetEpubFlowMode?: (mode: EpubFlowMode) => void;
  onSetEpubColumnMode?: (mode: EpubColumnMode) => void;
  onSetProseFontFamily?: (family: ProseFontFamily) => void;
  onSetFontWeightBoost?: (boost: FontWeightBoost) => void;
  onSetProseAlign?: (align: ProseAlign) => void;
  onSetRunningChromeMode?: (mode: RunningChromeMode) => void;
  onSetPdfViewMode?: (mode: PdfViewMode) => void;
  onSetPdfCoverAlone?: (alone: boolean) => void;
  onRotatePdfBook?: (deltaDeg: -90 | 90) => void;
  onResetPdfPageRotations?: () => void;
  onReset: () => void;
}

export function AppearancePopover({
  open,
  bookFormat,
  settings,
  onSelectTheme,
  onSelectCustomBg,
  onSetFontScale,
  onStepFontScale,
  onSetLineHeight,
  onSetParagraphSpacing,
  onSetMaxWidth,
  onSetWidthMode,
  onSetPdfTrimMargins,
  onSetPdfDarkStyle,
  onSetEpubFlowMode,
  onSetEpubColumnMode,
  onSetProseFontFamily,
  onSetFontWeightBoost,
  onSetProseAlign,
  onSetRunningChromeMode,
  onSetPdfViewMode,
  onSetPdfCoverAlone,
  onRotatePdfBook,
  onResetPdfPageRotations,
  onReset,
}: AppearancePopoverProps) {
  const [hexDraft, setHexDraft] = useState(settings.customBgColor);

  useEffect(() => {
    setHexDraft(settings.customBgColor);
  }, [settings.customBgColor]);

  const isEpub = bookFormat === 'epub';
  const isPdf = !isEpub;
  const isDarkTheme =
    settings.theme === 'dark' ||
    settings.theme === 'nord' ||
    settings.theme === 'solarized-dark' ||
    settings.theme === 'oled' ||
    (settings.theme === 'custom' && isDarkBackground(settings.customBgColor));
  const activeWidthMode: WidthMode = isEpub ? settings.epubWidthMode : settings.pdfWidthMode;
  const isDefaultLineHeight = Math.abs(settings.lineHeight - DEFAULT_LINE_HEIGHT) < 0.005;

  const commitHexDraft = (raw: string) => {
    const normalized = raw.trim().toUpperCase();
    const withHash = normalized.startsWith('#') ? normalized : `#${normalized}`;
    if (HEX_COLOR_RE.test(withHash)) {
      setHexDraft(withHash);
      onSelectCustomBg(withHash);
    } else {
      setHexDraft(settings.customBgColor);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <m.aside
          className={styles.popover}
          role="dialog"
          aria-label="Appearance Settings"
          initial={{ opacity: 0, scale: 0.94, y: -8 }}
          animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
          exit={{ opacity: 0, scale: 0.95, y: -6, transition: TWEEN_EXIT }}
        >
          {/* Section 1: Theme */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span>Theme</span>
              <span className={styles.valueText}>
                {settings.theme === 'custom' ? 'Custom' : settings.theme}
              </span>
            </div>

            <div className={styles.presetGrid}>
              {THEME_PRESETS.map((preset) => {
                const selected = settings.theme === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`${styles.presetBtn} ${selected ? styles.presetSelected : ''}`}
                    onClick={() => onSelectTheme(preset.id)}
                  >
                    {selected && (
                      <m.span
                        layoutId="appearance-theme-card"
                        className={styles.presetHighlight}
                        transition={SPRING_SNAPPY}
                      />
                    )}
                    <span className={styles.swatchWrap}>
                      {selected && (
                        <m.span
                          layoutId="appearance-theme-ring"
                          className={styles.swatchRing}
                          transition={SPRING_SNAPPY}
                        />
                      )}
                      <span
                        className={styles.swatch}
                        style={{ backgroundColor: preset.swatch }}
                      />
                    </span>
                    <span className={styles.presetLabel}>{preset.label}</span>
                  </button>
                );
              })}
            </div>

            <div className={styles.customRow}>
              <span className={styles.customLabel}>Custom background</span>
              <div className={styles.customControls}>
                <input
                  type="text"
                  className={styles.hexInput}
                  value={hexDraft}
                  maxLength={7}
                  aria-label="Custom background hex color"
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setHexDraft(val);
                    if (HEX_COLOR_RE.test(val)) {
                      onSelectCustomBg(val);
                    }
                  }}
                  onBlur={() => commitHexDraft(hexDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitHexDraft(hexDraft);
                    }
                  }}
                />
                <input
                  type="color"
                  className={styles.colorPicker}
                  value={settings.customBgColor}
                  aria-label="Pick custom background color"
                  onChange={(e) => onSelectCustomBg(e.target.value.toUpperCase())}
                />
              </div>
            </div>

            {isPdf && isDarkTheme && onSetPdfDarkStyle && (
              <div className={styles.controlBlock}>
                <div className={styles.subHeader}>
                  <span>Night Page Style</span>
                  <span className={styles.valueText}>
                    {settings.pdfDarkStyle === 'ink' ? 'Midnight Ink' : 'Soft Paper'}
                  </span>
                </div>
                <div className={styles.segmentedTrack} role="group" aria-label="PDF night page style">
                  {(['soft', 'ink'] as const).map((styleId) => {
                    const active = settings.pdfDarkStyle === styleId;
                    return (
                      <button
                        key={styleId}
                        type="button"
                        className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                        onClick={() => onSetPdfDarkStyle(styleId)}
                      >
                        {active && (
                          <m.span
                            layoutId="appearance-pdf-dark-pill"
                            className={styles.segmentPill}
                            transition={SPRING_SNAPPY}
                          />
                        )}
                        <span className={styles.segmentLabel}>
                          {styleId === 'soft' ? 'Soft Paper' : 'Midnight Ink'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <hr className={styles.divider} />

          {/* Section 2: Typography */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span>Typography</span>
            </div>

            <div className={styles.controlBlock}>
              <div className={styles.subHeader}>
                <span>{isPdf ? 'Page Zoom' : 'Font Scale'}</span>
                <span className={styles.valueText}>{settings.fontScale}%</span>
              </div>
              <div className={styles.scaleRow}>
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={settings.fontScale <= MIN_FONT_SCALE}
                  onClick={() => onStepFontScale(-5)}
                  title={isPdf ? 'Zoom out (Ctrl -)' : 'Decrease font size (Ctrl -)'}
                >
                  A-
                </button>
                <input
                  type="range"
                  className={styles.slider}
                  style={sliderStyle(settings.fontScale, MIN_FONT_SCALE, MAX_FONT_SCALE)}
                  min={MIN_FONT_SCALE}
                  max={MAX_FONT_SCALE}
                  step={5}
                  value={settings.fontScale}
                  aria-label={isPdf ? 'PDF page zoom' : 'Proportional font scale'}
                  onChange={(e) => onSetFontScale(Number(e.target.value))}
                />
                <button
                  type="button"
                  className={styles.stepBtn}
                  disabled={settings.fontScale >= MAX_FONT_SCALE}
                  onClick={() => onStepFontScale(5)}
                  title={isPdf ? 'Zoom in (Ctrl +)' : 'Increase font size (Ctrl +)'}
                >
                  A+
                </button>
              </div>
            </div>

            {isEpub && (
              <>
                <div className={styles.controlBlock}>
                  <div className={styles.subHeader}>
                    <span>Line Height</span>
                    <span className={styles.valueText}>
                      {isDefaultLineHeight
                        ? `Default ${settings.lineHeight.toFixed(2)}`
                        : settings.lineHeight.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    className={styles.slider}
                    style={sliderStyle(settings.lineHeight, MIN_LINE_HEIGHT, MAX_LINE_HEIGHT)}
                    min={MIN_LINE_HEIGHT}
                    max={MAX_LINE_HEIGHT}
                    step={0.05}
                    value={settings.lineHeight}
                    aria-label="Line height"
                    onChange={(e) => onSetLineHeight(Number(e.target.value))}
                  />
                </div>

                <div className={styles.controlBlock}>
                  <div className={styles.subHeader}>
                    <span>Paragraph Gap</span>
                    <span className={styles.valueText}>
                      {settings.paragraphSpacingEm <= 0.001
                        ? '0em'
                        : `${settings.paragraphSpacingEm.toFixed(2)}em`}
                    </span>
                  </div>
                  <div className={styles.gapTrack} role="group" aria-label="Paragraph spacing">
                    {PARAGRAPH_GAP_PRESETS.map((preset) => {
                      const active = Math.abs(settings.paragraphSpacingEm - preset.value) < 0.03;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          className={`${styles.segmentBtn} ${
                            active ? styles.segmentBtnActive : ''
                          }`}
                          onClick={() => onSetParagraphSpacing(preset.value)}
                        >
                          {active && (
                            <m.span
                              layoutId="appearance-gap-pill"
                              className={styles.segmentPill}
                              transition={SPRING_SNAPPY}
                            />
                          )}
                          <span className={styles.segmentLabel}>{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {onSetProseFontFamily && (
                  <div className={styles.controlBlock}>
                    <div className={styles.subHeader}>
                      <span>Prose Font</span>
                      <span className={styles.valueText}>
                        {(settings.proseFontFamily ?? 'original') === 'original'
                          ? 'Original'
                          : settings.proseFontFamily}
                      </span>
                    </div>
                    <div className={styles.gapTrack} role="group" aria-label="Prose font preference">
                      {(
                        [
                          { id: 'original', label: 'Orig' },
                          { id: 'serif', label: 'Serif' },
                          { id: 'sans', label: 'Sans' },
                          { id: 'humanist', label: 'Human' },
                        ] as const
                      ).map((opt) => {
                        const active = (settings.proseFontFamily ?? 'original') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                            onClick={() => onSetProseFontFamily(opt.id)}
                          >
                            {active && (
                              <m.span
                                layoutId="appearance-font-pill"
                                className={styles.segmentPill}
                                transition={SPRING_SNAPPY}
                              />
                            )}
                            <span className={styles.segmentLabel}>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {onSetFontWeightBoost && (
                  <div className={styles.controlBlock}>
                    <div className={styles.subHeader}>
                      <span>Text Weight</span>
                      <span className={styles.valueText}>
                        {(settings.fontWeightBoost ?? 0) === 0
                          ? 'Original'
                          : settings.fontWeightBoost === 100
                            ? 'Crisp'
                            : 'Bold'}
                      </span>
                    </div>
                    <div
                      className={`${styles.segmentedTrack} ${styles.segmentedTrackThree}`}
                      role="group"
                      aria-label="Optical text weight boost"
                    >
                      {(
                        [
                          { id: 0, label: 'Orig' },
                          { id: 100, label: 'Crisp' },
                          { id: 200, label: 'Bold' },
                        ] as const
                      ).map((opt) => {
                        const active = (settings.fontWeightBoost ?? 0) === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                            onClick={() => onSetFontWeightBoost(opt.id)}
                          >
                            {active && (
                              <m.span
                                layoutId="appearance-weight-pill"
                                className={styles.segmentPill}
                                transition={SPRING_SNAPPY}
                              />
                            )}
                            <span className={styles.segmentLabel}>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {onSetProseAlign && (
                  <div className={styles.controlBlock}>
                    <div className={styles.subHeader}>
                      <span>Alignment</span>
                      <span className={styles.valueText}>
                        {(settings.proseAlign ?? 'original') === 'original'
                          ? 'Publisher'
                          : settings.proseAlign}
                      </span>
                    </div>
                    <div
                      className={`${styles.segmentedTrack} ${styles.segmentedTrackThree}`}
                      role="group"
                      aria-label="Prose alignment"
                    >
                      {(
                        [
                          { id: 'original', label: 'Orig' },
                          { id: 'justify', label: 'Justify' },
                          { id: 'left', label: 'Left' },
                        ] as const
                      ).map((opt) => {
                        const active = (settings.proseAlign ?? 'original') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                            onClick={() => onSetProseAlign(opt.id)}
                          >
                            {active && (
                              <m.span
                                layoutId="appearance-align-pill"
                                className={styles.segmentPill}
                                transition={SPRING_SNAPPY}
                              />
                            )}
                            <span className={styles.segmentLabel}>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <hr className={styles.divider} />

          {/* Section 3: Layout */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span>{isEpub ? 'EPUB Width' : 'PDF Width'}</span>
              <span className={styles.valueText}>
                {activeWidthMode === 'auto'
                  ? 'Auto (900px)'
                  : activeWidthMode === 'fit-width'
                    ? 'Fit Screen'
                    : `${settings.maxWidthPx}px`}
              </span>
            </div>

            <div
              className={`${styles.segmentedTrack} ${isPdf ? styles.segmentedTrackThree : ''}`}
              role="group"
              aria-label="Reading width mode"
            >
              {(isPdf
                ? (['auto', 'fit-width', 'fixed'] as const)
                : (['fixed', 'fit-width'] as const)
              ).map((mode) => {
                const active = activeWidthMode === mode;
                const label =
                  mode === 'auto' ? 'Auto' : mode === 'fit-width' ? 'Fit Width' : 'Fixed';
                return (
                  <button
                    key={mode}
                    type="button"
                    className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                    onClick={() => onSetWidthMode(mode)}
                  >
                    {active && (
                      <m.span
                        layoutId="appearance-width-pill"
                        className={styles.segmentPill}
                        transition={SPRING_SNAPPY}
                      />
                    )}
                    <span className={styles.segmentLabel}>{label}</span>
                  </button>
                );
              })}
            </div>

            <input
              type="range"
              className={styles.slider}
              style={sliderStyle(settings.maxWidthPx, MIN_MAX_WIDTH_PX, MAX_MAX_WIDTH_PX)}
              min={MIN_MAX_WIDTH_PX}
              max={MAX_MAX_WIDTH_PX}
              step={20}
              disabled={activeWidthMode !== 'fixed'}
              value={settings.maxWidthPx}
              aria-label="Maximum reading width"
              onChange={(e) => onSetMaxWidth(Number(e.target.value))}
            />

            {isEpub && onSetEpubFlowMode && (
              <div className={styles.controlBlock}>
                <div className={styles.subHeader}>
                  <span>Reading Flow</span>
                  <span className={styles.valueText}>
                    {settings.epubFlowMode === 'paginated' ? 'Paginated' : 'Scroll'}
                  </span>
                </div>
                <div className={styles.segmentedTrack} role="group" aria-label="EPUB reading flow">
                  {(['scrolled', 'paginated'] as const).map((flowId) => {
                    const active = settings.epubFlowMode === flowId;
                    return (
                      <button
                        key={flowId}
                        type="button"
                        className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                        onClick={() => onSetEpubFlowMode(flowId)}
                      >
                        {active && (
                          <m.span
                            layoutId="appearance-epub-flow-pill"
                            className={styles.segmentPill}
                            transition={SPRING_SNAPPY}
                          />
                        )}
                        <span className={styles.segmentLabel}>
                          {flowId === 'scrolled' ? 'Continuous' : 'Paginated'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isEpub && settings.epubFlowMode === 'paginated' && onSetEpubColumnMode && (
              <div className={styles.controlBlock}>
                <div className={styles.subHeader}>
                  <span>Page Columns</span>
                  <span className={styles.valueText}>
                    {settings.epubColumnMode === 'single'
                      ? '1 Column'
                      : settings.epubColumnMode === 'double'
                        ? '2 Columns'
                        : 'Auto 2-Col'}
                  </span>
                </div>
                <div
                  className={`${styles.segmentedTrack} ${styles.segmentedTrackThree}`}
                  role="group"
                  aria-label="EPUB page columns"
                >
                  {(['auto', 'single', 'double'] as const).map((colId) => {
                    const active = settings.epubColumnMode === colId;
                    return (
                      <button
                        key={colId}
                        type="button"
                        className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                        onClick={() => onSetEpubColumnMode(colId)}
                      >
                        {active && (
                          <m.span
                            layoutId="appearance-epub-col-pill"
                            className={styles.segmentPill}
                            transition={SPRING_SNAPPY}
                          />
                        )}
                        <span className={styles.segmentLabel}>
                          {colId === 'auto' ? 'Auto' : colId === 'single' ? '1 Col' : '2 Col'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isPdf && onSetPdfViewMode && (
              <div className={styles.controlBlock}>
                <div className={styles.subHeader}>
                  <span>Page Layout</span>
                  <span className={styles.valueText}>
                    {settings.pdfViewMode === 'scroll-spread'
                      ? '2-Page Scroll'
                      : settings.pdfViewMode === 'paginated-single'
                        ? 'Page Flip'
                        : settings.pdfViewMode === 'paginated-spread'
                          ? '2-Page Flip'
                          : 'Single Scroll'}
                  </span>
                </div>
                <div className={styles.gapTrack} role="group" aria-label="PDF page layout">
                  {(
                    [
                      { id: 'scroll-single', label: '1 Col' },
                      { id: 'scroll-spread', label: '2 Col' },
                      { id: 'paginated-single', label: 'Flip 1' },
                      { id: 'paginated-spread', label: 'Flip 2' },
                    ] as const
                  ).map((opt) => {
                    const active = (settings.pdfViewMode ?? 'scroll-single') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                        onClick={() => onSetPdfViewMode(opt.id)}
                      >
                        {active && (
                          <m.span
                            layoutId="appearance-pdf-view-pill"
                            className={styles.segmentPill}
                            transition={SPRING_SNAPPY}
                          />
                        )}
                        <span className={styles.segmentLabel}>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isPdf &&
              (settings.pdfViewMode === 'scroll-spread' ||
                settings.pdfViewMode === 'paginated-spread') &&
              onSetPdfCoverAlone && (
                <div className={styles.toggleRow}>
                  <div className={styles.toggleMeta}>
                    <span className={styles.toggleTitle}>Cover Page Alone</span>
                    <span className={styles.toggleDesc}>Display page 1 centered before spreads</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.pdfCoverAlone ?? true}
                    aria-label="Cover Page Alone"
                    className={`${styles.switchBtn} ${
                      (settings.pdfCoverAlone ?? true) ? styles.switchBtnOn : ''
                    }`}
                    onClick={() => onSetPdfCoverAlone(!(settings.pdfCoverAlone ?? true))}
                  >
                    <span className={styles.switchThumb} />
                  </button>
                </div>
              )}

            {isPdf && onRotatePdfBook && (
              <div className={styles.controlBlock}>
                <div className={styles.subHeader}>
                  <span>Book Rotation</span>
                  <span className={styles.valueText}>{settings.pdfRotationDeg ?? 0}°</span>
                </div>
                <div
                  className={`${styles.segmentedTrack} ${styles.segmentedTrackThree}`}
                  role="group"
                  aria-label="Rotate PDF book"
                >
                  <button
                    type="button"
                    className={styles.segmentBtn}
                    onClick={() => onRotatePdfBook(-90)}
                  >
                    <span className={styles.segmentLabel}>⟲ -90°</span>
                  </button>
                  <button
                    type="button"
                    className={styles.segmentBtn}
                    onClick={() => onRotatePdfBook(90)}
                  >
                    <span className={styles.segmentLabel}>⟳ +90°</span>
                  </button>
                  {onResetPdfPageRotations && (
                    <button
                      type="button"
                      className={styles.segmentBtn}
                      onClick={onResetPdfPageRotations}
                    >
                      <span className={styles.segmentLabel}>Reset</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {isPdf && onSetPdfTrimMargins && (
              <div className={styles.toggleRow}>
                <div className={styles.toggleMeta}>
                  <span className={styles.toggleTitle}>Auto Trim Margins</span>
                  <span className={styles.toggleDesc}>Crop blank print borders for larger text</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.pdfTrimMargins}
                  aria-label="Auto Trim Margins"
                  className={`${styles.switchBtn} ${
                    settings.pdfTrimMargins ? styles.switchBtnOn : ''
                  }`}
                  onClick={() => onSetPdfTrimMargins(!settings.pdfTrimMargins)}
                >
                  <span className={styles.switchThumb} />
                </button>
              </div>
            )}

            {onSetRunningChromeMode && (
              <div className={styles.controlBlock}>
                <div className={styles.subHeader}>
                  <span>Margins Chrome</span>
                  <span className={styles.valueText}>
                    {(settings.runningChromeMode ?? 'minimal') === 'book'
                      ? 'Book'
                      : (settings.runningChromeMode ?? 'minimal') === 'off'
                        ? 'Off'
                        : 'Minimal'}
                  </span>
                </div>
                <div
                  className={`${styles.segmentedTrack} ${styles.segmentedTrackThree}`}
                  role="group"
                  aria-label="Running header and footer style"
                >
                  {(
                    [
                      { id: 'off', label: 'Off' },
                      { id: 'minimal', label: 'Minimal' },
                      { id: 'book', label: 'Book' },
                    ] as const
                  ).map((opt) => {
                    const active = (settings.runningChromeMode ?? 'minimal') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                        onClick={() => onSetRunningChromeMode(opt.id)}
                      >
                        {active && (
                          <m.span
                            layoutId="appearance-chrome-pill"
                            className={styles.segmentPill}
                            transition={SPRING_SNAPPY}
                          />
                        )}
                        <span className={styles.segmentLabel}>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <p className={styles.note}>
            {isPdf
              ? 'Zoom, width, and margin settings are remembered independently for each PDF.'
              : 'Flow, columns, and typography are remembered per EPUB. Publisher fonts are preserved and images are never inverted.'}
          </p>

          <button type="button" className={styles.resetBtn} onClick={onReset}>
            <RotateCcw size={13} />
            Reset to Publisher Default
          </button>
        </m.aside>
      )}
    </AnimatePresence>
  );
}
