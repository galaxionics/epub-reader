import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { BookFormat } from '../../types/library';
import type { ReaderSettings, ThemePreset, WidthMode } from '../../types/reader';
import {
  DEFAULT_LINE_HEIGHT,
  MAX_FONT_SCALE,
  MAX_LINE_HEIGHT,
  MAX_MAX_WIDTH_PX,
  MIN_FONT_SCALE,
  MIN_LINE_HEIGHT,
  MIN_MAX_WIDTH_PX,
} from '../../stores/useSettingsStore';
import styles from './AppearancePopover.module.css';

const THEME_PRESETS: Array<{ id: ThemePreset; label: string; swatch: string }> = [
  { id: 'default', label: 'Default', swatch: '#FFFFFF' },
  { id: 'sepia', label: 'Sepia', swatch: '#F4ECD8' },
  { id: 'soft-gray', label: 'Gray', swatch: '#E8EAED' },
  { id: 'dark', label: 'Dark', swatch: '#1C1E24' },
];

const PARAGRAPH_GAP_PRESETS: Array<{ label: string; value: number }> = [
  { label: 'Tight', value: 0 },
  { label: 'Cozy', value: 0.45 },
  { label: 'Relaxed', value: 0.75 },
  { label: 'Wide', value: 1.1 },
];

const HEX_COLOR_RE = /^#[0-9A-F]{6}$/;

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
  onReset,
}: AppearancePopoverProps) {
  const [hexDraft, setHexDraft] = useState(settings.customBgColor);

  useEffect(() => {
    setHexDraft(settings.customBgColor);
  }, [settings.customBgColor]);

  if (!open) return null;

  const isEpub = bookFormat === 'epub';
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
    <aside className={styles.popover} role="dialog" aria-label="Appearance Settings">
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
                <span className={styles.swatch} style={{ backgroundColor: preset.swatch }} />
                <span>{preset.label}</span>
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
      </div>

      <hr className={styles.divider} />

      {/* Section 2: Typography */}
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <span>Typography</span>
        </div>

        <div className={styles.controlBlock}>
          <div className={styles.subHeader}>
            <span>Font Scale</span>
            <span className={styles.valueText}>{settings.fontScale}%</span>
          </div>
          <div className={styles.scaleRow}>
            <button
              type="button"
              className={styles.stepBtn}
              disabled={settings.fontScale <= MIN_FONT_SCALE}
              onClick={() => onStepFontScale(-5)}
              title="Decrease font size (Ctrl -)"
            >
              A-
            </button>
            <input
              type="range"
              className={styles.slider}
              min={MIN_FONT_SCALE}
              max={MAX_FONT_SCALE}
              step={5}
              value={settings.fontScale}
              aria-label="Proportional font scale"
              onChange={(e) => onSetFontScale(Number(e.target.value))}
            />
            <button
              type="button"
              className={styles.stepBtn}
              disabled={settings.fontScale >= MAX_FONT_SCALE}
              onClick={() => onStepFontScale(5)}
              title="Increase font size (Ctrl +)"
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
              <div className={styles.gapGrid} role="group" aria-label="Paragraph spacing">
                {PARAGRAPH_GAP_PRESETS.map((preset) => {
                  const active = Math.abs(settings.paragraphSpacingEm - preset.value) < 0.03;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`${styles.gapBtn} ${active ? styles.segmentActive : ''}`}
                      onClick={() => onSetParagraphSpacing(preset.value)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      <hr className={styles.divider} />

      {/* Section 3: Layout */}
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <span>{isEpub ? 'EPUB Width' : 'PDF Width'}</span>
          <span className={styles.valueText}>
            {activeWidthMode === 'fit-width' ? 'Fit Screen' : `${settings.maxWidthPx}px`}
          </span>
        </div>

        <div className={styles.segmented} role="group" aria-label="Reading width mode">
          <button
            type="button"
            className={`${styles.segmentBtn} ${
              activeWidthMode === 'fixed' ? styles.segmentActive : ''
            }`}
            onClick={() => onSetWidthMode('fixed')}
          >
            Fixed
          </button>
          <button
            type="button"
            className={`${styles.segmentBtn} ${
              activeWidthMode === 'fit-width' ? styles.segmentActive : ''
            }`}
            onClick={() => onSetWidthMode('fit-width')}
          >
            Fit Width
          </button>
        </div>

        <input
          type="range"
          className={styles.slider}
          min={MIN_MAX_WIDTH_PX}
          max={MAX_MAX_WIDTH_PX}
          step={20}
          disabled={activeWidthMode === 'fit-width'}
          value={settings.maxWidthPx}
          aria-label="Maximum reading width"
          onChange={(e) => onSetMaxWidth(Number(e.target.value))}
        />
      </div>

      <p className={styles.note}>
        Publisher fonts and hierarchy are preserved. Images are never inverted in dark mode.
      </p>

      <button type="button" className={styles.resetBtn} onClick={onReset}>
        <RotateCcw size={13} />
        Reset to Publisher Default
      </button>
    </aside>
  );
}
