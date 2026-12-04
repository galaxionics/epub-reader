import { useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useAiStore } from '../../stores/useAiStore';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import styles from './AiSettingsModal.module.css';

interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'deepseek-flash',
    label: 'DeepSeek Flash (Recommended)',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
  },
  {
    id: 'deepseek-chat',
    label: 'DeepSeek Chat',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
  },
  {
    id: 'ollama',
    label: 'Ollama Local',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
  },
];

export function AiSettingsModal() {
  const open = useAiStore((s) => s.settingsOpen);
  const config = useAiStore((s) => s.config);
  const usage = useAiStore((s) => s.usage);
  const balance = useAiStore((s) => s.balance);
  const checkingBalance = useAiStore((s) => s.checkingBalance);

  const setSettingsOpen = useAiStore((s) => s.setSettingsOpen);
  const updateAiConfig = useAiStore((s) => s.updateAiConfig);
  const checkBalance = useAiStore((s) => s.checkBalance);
  const clearAiCache = useAiStore((s) => s.clearAiCache);
  const resetAiUsage = useAiStore((s) => s.resetAiUsage);

  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [apiKey, setApiKey] = useState(config.apiKey);
  const [model, setModel] = useState(config.model);
  const [targetLang, setTargetLang] = useState(config.targetLang);
  const [thinkingMode, setThinkingMode] = useState(config.thinkingMode);
  const [autoTranslate, setAutoTranslate] = useState(config.autoTranslate);
  const [showKey, setShowKey] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBaseUrl(config.baseUrl);
    setApiKey(config.apiKey);
    setModel(config.model);
    setTargetLang(config.targetLang);
    setThinkingMode(config.thinkingMode);
    setAutoTranslate(config.autoTranslate);
    setSavedFeedback(false);
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, setSettingsOpen]);

  const handleSave = async () => {
    await updateAiConfig({
      baseUrl: baseUrl.trim() || 'https://api.deepseek.com',
      apiKey: apiKey.trim(),
      model: model.trim() || 'deepseek-flash',
      targetLang,
      thinkingMode,
      autoTranslate,
    });
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 1800);
  };

  const handleTestAndCheck = async () => {
    await handleSave();
    await checkBalance();
  };

  const applyPreset = (preset: ProviderPreset) => {
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
    if (preset.id === 'deepseek-flash') {
      setThinkingMode(false);
    }
  };

  const totalTokens = usage.promptTokens + usage.completionTokens;
  const cacheHitRate =
    usage.promptTokens > 0
      ? Math.round((usage.promptCacheHitTokens / usage.promptTokens) * 100)
      : 0;

  return (
    <AnimatePresence>
      {open && (
        <m.div
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.16 } }}
          exit={{ opacity: 0, transition: { duration: 0.14 } }}
          onClick={() => setSettingsOpen(false)}
        >
          <m.div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-label="AI Translation Settings"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, y: 8, scale: 0.97, transition: TWEEN_EXIT }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.header}>
              <div className={styles.titleRow}>
                <Sparkles size={16} className={styles.titleIcon} aria-hidden="true" />
                <h2 className={styles.title}>AI Context Translation & Ask Book</h2>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setSettingsOpen(false)}
                aria-label="Close AI settings"
              >
                <X size={16} />
              </button>
            </div>

            <div className={styles.content}>
              <div className={styles.presetsRow}>
                {PROVIDER_PRESETS.map((p) => {
                  const active = baseUrl.trim() === p.baseUrl && model.trim() === p.model;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`${styles.presetPill} ${active ? styles.presetPillActive : ''}`}
                      onClick={() => applyPreset(p)}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.label} htmlFor="ai-api-key">
                  API Key
                  <span className={styles.labelHint}>Stored locally in SQLite only</span>
                </label>
                <div className={styles.keyInputWrap}>
                  <input
                    id="ai-api-key"
                    type={showKey ? 'text' : 'password'}
                    className={styles.input}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-xxxxxxxxxxxxxxxxxxxxxxxx"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className={styles.eyeBtn}
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Hide API Key' : 'Show API Key'}
                  >
                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              <div className={styles.twoCol}>
                <div className={styles.fieldGroup}>
                  <label className={styles.label} htmlFor="ai-base-url">
                    Base URL
                  </label>
                  <input
                    id="ai-base-url"
                    type="text"
                    className={styles.input}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.deepseek.com"
                    spellCheck={false}
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.label} htmlFor="ai-model">
                    Model
                  </label>
                  <input
                    id="ai-model"
                    type="text"
                    className={styles.input}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="deepseek-flash"
                    spellCheck={false}
                  />
                </div>
              </div>

              <div className={styles.twoCol}>
                <div className={styles.fieldGroup}>
                  <label className={styles.label} htmlFor="ai-target-lang">
                    Target Language
                  </label>
                  <select
                    id="ai-target-lang"
                    className={styles.select}
                    value={targetLang}
                    onChange={(e) => setTargetLang(e.target.value)}
                  >
                    <option value="zh-CN">简体中文</option>
                    <option value="en">English</option>
                    <option value="ja">日本語</option>
                  </select>
                </div>

                <div className={styles.togglesCol}>
                  <label className={styles.toggleRow}>
                    <input
                      type="checkbox"
                      checked={autoTranslate}
                      onChange={(e) => setAutoTranslate(e.target.checked)}
                    />
                    <span>
                      <strong>Auto-translate on select</strong>
                      <small>Trigger contextual translation immediately after highlighting</small>
                    </span>
                  </label>
                  <label className={styles.toggleRow}>
                    <input
                      type="checkbox"
                      checked={thinkingMode}
                      onChange={(e) => setThinkingMode(e.target.checked)}
                    />
                    <span>
                      <strong>DeepSeek Thinking Mode</strong>
                      <small>Off = instant & low cost (recommended for reading)</small>
                    </span>
                  </label>
                </div>
              </div>

              <div className={styles.actionRow}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={checkingBalance}
                  onClick={() => void handleTestAndCheck()}
                >
                  {checkingBalance ? (
                    <Loader2 size={14} className={styles.spin} />
                  ) : (
                    <Wallet size={14} />
                  )}
                  <span>Test & Check Balance (0 token)</span>
                </button>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => void handleSave()}
                >
                  {savedFeedback ? 'Saved' : 'Save Settings'}
                </button>
              </div>

              {balance && (
                <div
                  className={`${styles.balanceBanner} ${
                    balance.ok ? styles.balanceOk : styles.balanceErr
                  }`}
                >
                  {balance.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                  <span>{balance.message}</span>
                </div>
              )}

              <div className={styles.statsCard}>
                <div className={styles.statsHeader}>
                  <span className={styles.statsTitle}>Local Usage & Cost Tracker</span>
                  <div className={styles.statsButtons}>
                    <button
                      type="button"
                      className={styles.microBtn}
                      onClick={() => void clearAiCache()}
                      title="Clear local translation cache"
                    >
                      <Trash2 size={12} />
                      <span>Clear Cache ({usage.cachedEntries})</span>
                    </button>
                    <button
                      type="button"
                      className={styles.microBtn}
                      onClick={() => void resetAiUsage()}
                      title="Reset usage counters"
                    >
                      <RotateCcw size={12} />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>
                <div className={styles.statsGrid}>
                  <div className={styles.statBox}>
                    <span className={styles.statValue}>{usage.requestCount}</span>
                    <span className={styles.statLabel}>API Calls</span>
                  </div>
                  <div className={styles.statBox}>
                    <span className={styles.statValue}>{usage.cacheHitCount}</span>
                    <span className={styles.statLabel}>Local Hits (¥0)</span>
                  </div>
                  <div className={styles.statBox}>
                    <span className={styles.statValue}>
                      {totalTokens >= 1000
                        ? `${(totalTokens / 1000).toFixed(1)}k`
                        : String(totalTokens)}
                    </span>
                    <span className={styles.statLabel}>
                      Tokens {cacheHitRate > 0 ? `(${cacheHitRate}% hit)` : ''}
                    </span>
                  </div>
                  <div className={styles.statBox}>
                    <span className={styles.statValue}>¥{usage.estimatedCostCny.toFixed(4)}</span>
                    <span className={styles.statLabel}>Est. Cost</span>
                  </div>
                </div>
              </div>
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
