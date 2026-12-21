import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FileCode2,
  RotateCcw,
  Sparkles,
  Volume2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import {
  DEFAULT_APPRECIATION_LABELS,
  type AppSettingsData,
  type AppreciationLabels,
  type GenerationMode,
} from "../types/api";
import { DEFAULT_GEMINI_PROMPT_TEMPLATE } from "../utils/geminiPrompt";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onApplied?: (saved: AppSettingsData) => void;
}

export function SettingsModal({ open, onClose, onApplied }: SettingsModalProps) {
  const setTtsState = useReaderStore((s) => s.setTtsState);
  const setGeminiPromptTemplate = useReaderStore((s) => s.setGeminiPromptTemplate);
  const setAppreciationLabels = useReaderStore((s) => s.setAppreciationLabels);
  const dataSourceMode = useReaderStore((s) => s.dataSourceMode);
  const setDataSourceMode = useReaderStore((s) => s.setDataSourceMode);

  const [tab, setTab] = useState<"gemini_prompt" | "dict" | "labels" | "tts" | "llm" | "system">("gemini_prompt");
  const [data, setData] = useState<AppSettingsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [promptTemplate, setPromptTemplate] = useState(DEFAULT_GEMINI_PROMPT_TEMPLATE);

  // Online EN->ZH dictionary settings (no local offline dictionary database)
  const [dictProvider, setDictProvider] = useState<"auto" | "oxford" | "wiktionary" | "free_only" | "custom">("auto");
  const [oxfordAppId, setOxfordAppId] = useState("");
  const [oxfordAppKeyInput, setOxfordAppKeyInput] = useState("");
  const [customDictUrl, setCustomDictUrl] = useState("");
  const [customDictKeyInput, setCustomDictKeyInput] = useState("");
  const [matchForms, setMatchForms] = useState(true);
  const [dictAiFallback, setDictAiFallback] = useState(false);

  // Global appreciation section labels
  const [labels, setLabels] = useState<AppreciationLabels>(DEFAULT_APPRECIATION_LABELS);

  const [llmProvider, setLlmProvider] = useState<"mock" | "gemini" | "openai" | "anthropic">("mock");
  const [geminiModel, setGeminiModel] = useState("gemini-4-hydrogen");
  const [geminiKeyInput, setGeminiKeyInput] = useState("");
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState("https://api.openai.com/v1");
  const [openaiModel, setOpenaiModel] = useState("gpt-4o-mini");
  const [openaiKeyInput, setOpenaiKeyInput] = useState("");
  const [anthropicModel, setAnthropicModel] = useState("claude-3-5-sonnet-latest");
  const [anthropicKeyInput, setAnthropicKeyInput] = useState("");

  const [ttsEngine, setTtsEngine] = useState<"edge" | "gemini" | "openai" | "browser" | "mock">("edge");
  const [edgeVoice, setEdgeVoice] = useState("en-US-AvaMultilingualNeural");
  const [geminiTtsModel, setGeminiTtsModel] = useState("gemini-3.8-flash-lite-tts");
  const [geminiTtsVoice, setGeminiTtsVoice] = useState("Kore");
  const [openaiTtsBaseUrl, setOpenaiTtsBaseUrl] = useState("");
  const [openaiTtsModel, setOpenaiTtsModel] = useState("kokoro");
  const [openaiTtsVoice, setOpenaiTtsVoice] = useState("af_bella");
  const [openaiTtsKeyInput, setOpenaiTtsKeyInput] = useState("");

  const [pdfEngine, setPdfEngine] = useState<"pymupdf4llm" | "docling">("pymupdf4llm");
  const [defaultMode, setDefaultMode] = useState<GenerationMode>("article");

  const [diagResult, setDiagResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [notice, setNotice] = useState("");

  const hydrate = (s: AppSettingsData) => {
    setData(s);
    setPromptTemplate(s.gemini_prompt_template || DEFAULT_GEMINI_PROMPT_TEMPLATE);
    setGeminiPromptTemplate(s.gemini_prompt_template || DEFAULT_GEMINI_PROMPT_TEMPLATE);
    setLlmProvider(s.llm_provider);
    setGeminiModel(s.gemini_model);
    setGeminiKeyInput("");
    setOpenaiBaseUrl(s.openai_base_url);
    setOpenaiModel(s.openai_model);
    setOpenaiKeyInput("");
    setAnthropicModel(s.anthropic_model);
    setAnthropicKeyInput("");
    setTtsEngine(s.tts_default_engine);
    setEdgeVoice(s.edge_tts_voice);
    setGeminiTtsModel(s.gemini_tts_model);
    setGeminiTtsVoice(s.gemini_tts_voice);
    setOpenaiTtsBaseUrl(s.openai_tts_base_url);
    setOpenaiTtsModel(s.openai_tts_model);
    setOpenaiTtsVoice(s.openai_tts_voice);
    setOpenaiTtsKeyInput("");
    setPdfEngine(s.pdf_engine);
    setDefaultMode(s.default_generation_mode);
    setDictProvider(s.dict_provider || "auto");
    setOxfordAppId(s.oxford_app_id || "");
    setOxfordAppKeyInput("");
    setCustomDictUrl(s.dict_custom_api_url || "");
    setCustomDictKeyInput("");
    setMatchForms(s.match_word_forms ?? true);
    setDictAiFallback(Boolean(s.dict_ai_fallback_enabled));
    if (s.appreciation_labels) {
      setAppreciationLabels(s.appreciation_labels);
      try {
        setLabels({ ...DEFAULT_APPRECIATION_LABELS, ...JSON.parse(s.appreciation_labels) });
      } catch {
        setLabels(DEFAULT_APPRECIATION_LABELS);
      }
    }
  };

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setDiagResult(null);
    setNotice("");
    api
      .getSettings()
      .then(hydrate)
      .catch((err) => setNotice(err instanceof Error ? err.message : "读取设置失败"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setNotice("");
    try {
      const payload: Record<string, unknown> = {
        gemini_prompt_template: promptTemplate,
        llm_provider: llmProvider,
        gemini_model: geminiModel,
        openai_base_url: openaiBaseUrl,
        openai_model: openaiModel,
        anthropic_model: anthropicModel,
        tts_default_engine: ttsEngine,
        edge_tts_voice: edgeVoice,
        gemini_tts_model: geminiTtsModel,
        gemini_tts_voice: geminiTtsVoice,
        openai_tts_base_url: openaiTtsBaseUrl,
        openai_tts_model: openaiTtsModel,
        openai_tts_voice: openaiTtsVoice,
        pdf_engine: pdfEngine,
        default_generation_mode: defaultMode,
        dict_provider: dictProvider,
        oxford_app_id: oxfordAppId,
        dict_custom_api_url: customDictUrl,
        match_word_forms: matchForms ? "true" : "false",
        dict_ai_fallback_enabled: dictAiFallback ? "true" : "false",
        appreciation_labels: JSON.stringify(labels),
      };
      if (oxfordAppKeyInput.trim()) payload.oxford_app_key = oxfordAppKeyInput.trim();
      if (customDictKeyInput.trim()) payload.dict_custom_api_key = customDictKeyInput.trim();
      if (geminiKeyInput.trim()) payload.gemini_api_key = geminiKeyInput.trim();
      if (openaiKeyInput.trim()) payload.openai_api_key = openaiKeyInput.trim();
      if (anthropicKeyInput.trim()) payload.anthropic_api_key = anthropicKeyInput.trim();
      if (openaiTtsKeyInput.trim()) payload.openai_tts_api_key = openaiTtsKeyInput.trim();

      const saved = await api.patchSettings(payload);
      hydrate(saved);
      if (saved.match_word_forms !== data?.match_word_forms) void useReaderStore.getState().refreshSavedVocabMap(true);
      if (
        saved.tts_default_engine === "edge" ||
        saved.tts_default_engine === "gemini" ||
        saved.tts_default_engine === "openai" ||
        saved.tts_default_engine === "browser"
      ) {
        setTtsState({ ttsEngine: saved.tts_default_engine });
      }
      onApplied?.(saved);
      setNotice("设置已保存至 PostgreSQL 并立即生效。");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleTestLlm = async () => {
    setDiagResult(null);
    const res = await api.testLlm({
      llm_provider: llmProvider,
      gemini_model: geminiModel,
      ...(geminiKeyInput.trim() ? { gemini_api_key: geminiKeyInput.trim() } : {}),
      openai_base_url: openaiBaseUrl,
      openai_model: openaiModel,
      ...(openaiKeyInput.trim() ? { openai_api_key: openaiKeyInput.trim() } : {}),
      anthropic_model: anthropicModel,
      ...(anthropicKeyInput.trim() ? { anthropic_api_key: anthropicKeyInput.trim() } : {}),
    });
    setDiagResult({ ok: res.ok, msg: `${res.message}${res.latency_ms ? ` (${res.latency_ms}ms)` : ""}` });
  };

  const handleTestTts = async () => {
    setDiagResult(null);
    const voice =
      ttsEngine === "gemini" ? geminiTtsVoice : ttsEngine === "openai" ? openaiTtsVoice : edgeVoice;
    const res = await api.testTts({ engine: ttsEngine, voice });
    setDiagResult({ ok: res.ok, msg: res.message });
    if (res.ok && res.audio_url) {
      const audio = new Audio(res.audio_url);
      audio.play().catch(() => undefined);
    }
  };

  const handleReset = async () => {
    const resetData = await api.resetSettings();
    hydrate(resetData);
    void useReaderStore.getState().refreshSavedVocabMap(true);
    onApplied?.(resetData);
    setDiagResult(null);
    setNotice("已恢复为默认配置。");
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog" role="dialog" aria-modal="true" aria-label="系统设置中心">
        <div className="modal-header">
          <div className="modal-title">
            <Wrench size={16} />
            <span>系统配置中心</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`pill-btn sm ${tab === "gemini_prompt" ? "primary" : ""}`}
            onClick={() => { setTab("gemini_prompt"); setDiagResult(null); }}
          >
            <FileCode2 size={12} /> Gemini 精读模板
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "dict" ? "primary" : ""}`}
            onClick={() => { setTab("dict"); setDiagResult(null); }}
          >
            词典与标记
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "labels" ? "primary" : ""}`}
            onClick={() => { setTab("labels"); setDiagResult(null); }}
          >
            赏析栏目标题
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "tts" ? "primary" : ""}`}
            onClick={() => { setTab("tts"); setDiagResult(null); }}
          >
            <Volume2 size={12} /> 美式朗读 (TTS)
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "llm" ? "primary" : ""}`}
            onClick={() => { setTab("llm"); setDiagResult(null); }}
          >
            <Sparkles size={12} /> 导入预标注引擎
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "system" ? "primary" : ""}`}
            onClick={() => { setTab("system"); setDiagResult(null); }}
          >
            文档与系统状态
          </button>
        </div>

        <div className="modal-body">
          {loading ? (
            <p className="muted-text">正在读取配置…</p>
          ) : tab === "gemini_prompt" ? (
            <>
              <div className="field-group">
                <label className="field-label">
                  「一键复制给 Gemini 网页版精读」Prompt 模板（不消耗 API 额度）
                </label>
                <textarea
                  className="textarea-ctrl"
                  rows={9}
                  value={promptTemplate}
                  onChange={(e) => setPromptTemplate(e.target.value)}
                />
              </div>
              <div className="field-inline">
                <span className="muted-text">支持变量：</span>
                <code className="kbd-chip">{"{book_title}"}</code>
                <code className="kbd-chip">{"{selection}"}</code>
                <code className="kbd-chip">{"{context}"}</code>
                <button
                  type="button"
                  className="pill-btn sm"
                  onClick={() => setPromptTemplate(DEFAULT_GEMINI_PROMPT_TEMPLATE)}
                >
                  <RotateCcw size={11} /> 恢复默认模板
                </button>
              </div>
            </>
          ) : tab === "dict" ? (
            <>
              <div className="field-group">
                <label className="check-item">
                  <input type="checkbox" checked={matchForms} onChange={(e) => setMatchForms(e.target.checked)} />
                  关联单词的不同词形
                </label>
                <span className="muted-text">开启后，标记 run 也会提示 runs、ran 和 running。词组和句子始终按完整文本匹配。</span>
              </div>
              <div className="field-group">
                <label className="field-label">在线英汉查词来源</label>
                <select
                  className="select-ctrl"
                  value={dictProvider}
                  onChange={(e) => setDictProvider(e.target.value as typeof dictProvider)}
                >
                  <option value="auto">自动优选（免费免 Key：Wiktionary 英/中 + MyMemory 兜底 + Free Dictionary API）</option>
                  <option value="wiktionary">Wiktionary（英/中）+ MyMemory 兜底 + Free Dictionary API</option>
                  <option value="oxford">Oxford Dictionaries API（需填写官方授权 App ID &amp; Key）</option>
                  <option value="custom">自定义兼容英汉 API 接口</option>
                  <option value="free_only">仅 Free Dictionary API（英文释义与音标，不查中文）</option>
                </select>
              </div>

              {(dictProvider === "oxford" || dictProvider === "auto") && (
                <div className="field-row-2">
                  <div className="field-group">
                    <label className="field-label">Oxford App ID（可选）</label>
                    <input
                      className="input-ctrl"
                      value={oxfordAppId}
                      onChange={(e) => setOxfordAppId(e.target.value)}
                      placeholder="留空则使用 Wiktionary / 外查"
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">
                      Oxford App Key{" "}
                      {data?.has_oxford_app_key ? `（已保存：${data.oxford_app_key_masked}）` : "（未配置）"}
                    </label>
                    <input
                      type="password"
                      className="input-ctrl"
                      value={oxfordAppKeyInput}
                      onChange={(e) => setOxfordAppKeyInput(e.target.value)}
                      placeholder={data?.has_oxford_app_key ? "输入新 Key 覆盖" : "留空不启用"}
                    />
                  </div>
                </div>
              )}

              {dictProvider === "custom" && (
                <div className="field-row-2">
                  <div className="field-group">
                    <label className="field-label">自定义查词 API URL</label>
                    <input
                      className="input-ctrl"
                      value={customDictUrl}
                      onChange={(e) => setCustomDictUrl(e.target.value)}
                      placeholder="https://your-dict-api.example/lookup"
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">
                      API Key{" "}
                      {data?.has_dict_custom_api_key ? `（已保存：${data.dict_custom_api_key_masked}）` : ""}
                    </label>
                    <input
                      type="password"
                      className="input-ctrl"
                      value={customDictKeyInput}
                      onChange={(e) => setCustomDictKeyInput(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <label className="check-item">
                <input
                  type="checkbox"
                  checked={dictAiFallback}
                  onChange={(e) => setDictAiFallback(e.target.checked)}
                />
                <span>允许读者手动点击「AI 解释」补充多义词/造词（结果会明确标注为 AI 解释，不冒充词典原文）</span>
              </label>

              <div>
                <button
                  type="button"
                  className="pill-btn sm"
                  onClick={async () => {
                    setDiagResult(null);
                    const res = await api.testDictionary({
                      word: "impenetrable",
                      provider: dictProvider,
                      oxford_app_id: oxfordAppId || undefined,
                      ...(oxfordAppKeyInput.trim() ? { oxford_app_key: oxfordAppKeyInput.trim() } : {}),
                      dict_custom_api_url: customDictUrl || undefined,
                      ...(customDictKeyInput.trim() ? { dict_custom_api_key: customDictKeyInput.trim() } : {}),
                    });
                    setDiagResult({ ok: res.ok, msg: res.message });
                  }}
                >
                  测试在线查词（impenetrable）
                </button>
              </div>
            </>
          ) : tab === "labels" ? (
            <>
              <p className="muted-text">
                统一修改赏析卡片的显示栏目标题（仅改变界面文案，底层数据字段与导出格式不变）。
              </p>
              <div className="field-group">
                <label className="field-label">卡片总标题</label>
                <input
                  className="input-ctrl"
                  value={labels.section_title}
                  onChange={(e) => setLabels((p) => ({ ...p, section_title: e.target.value }))}
                />
              </div>
              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label">平淡对比标题</label>
                  <input
                    className="input-ctrl"
                    value={labels.plain_rewrite}
                    onChange={(e) => setLabels((p) => ({ ...p, plain_rewrite: e.target.value }))}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">作者原句标题</label>
                  <input
                    className="input-ctrl"
                    value={labels.original_sentence}
                    onChange={(e) => setLabels((p) => ({ ...p, original_sentence: e.target.value }))}
                  />
                </div>
              </div>
              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label">妙处拆解标题</label>
                  <input
                    className="input-ctrl"
                    value={labels.why_it_works}
                    onChange={(e) => setLabels((p) => ({ ...p, why_it_works: e.target.value }))}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">可借鉴笔法标题</label>
                  <input
                    className="input-ctrl"
                    value={labels.takeaway}
                    onChange={(e) => setLabels((p) => ({ ...p, takeaway: e.target.value }))}
                  />
                </div>
              </div>
              <div>
                <button
                  type="button"
                  className="pill-btn sm"
                  onClick={() => setLabels(DEFAULT_APPRECIATION_LABELS)}
                >
                  <RotateCcw size={11} /> 恢复默认名称
                </button>
              </div>
            </>
          ) : tab === "llm" ? (
            <>
              <div className="field-group">
                <label className="field-label">导入时预生成模型提供商（可选）</label>
                <select
                  className="select-ctrl"
                  value={llmProvider}
                  onChange={(e) => setLlmProvider(e.target.value as typeof llmProvider)}
                >
                  <option value="mock">内置 Mock 样例引擎（免费免 Key · 开箱即用）</option>
                  <option value="gemini">Google Gemini（Interactions API）</option>
                  <option value="openai">OpenAI 兼容接口（OpenAI / DeepSeek / Ollama / vLLM）</option>
                  <option value="anthropic">Anthropic Claude</option>
                </select>
              </div>

              {llmProvider === "gemini" && (
                <>
                  <div className="field-group">
                    <label className="field-label">
                      Gemini API Key{" "}
                      {data?.has_gemini_api_key ? `（已配置：${data.gemini_api_key_masked}）` : "（未配置）"}
                    </label>
                    <div className="field-inline">
                      <input
                        type="password"
                        className="input-ctrl"
                        placeholder={data?.has_gemini_api_key ? "已保存，输入新 Key 可覆盖" : "AIza..."}
                        value={geminiKeyInput}
                        onChange={(e) => setGeminiKeyInput(e.target.value)}
                      />
                      {data?.has_gemini_api_key && (
                        <button
                          type="button"
                          className="pill-btn sm"
                          onClick={async () => {
                            const updated = await api.patchSettings({ clear_gemini_api_key: true });
                            hydrate(updated);
                          }}
                        >
                          清除
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label">Gemini 模型</label>
                    <input
                      className="input-ctrl"
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                    />
                  </div>
                </>
              )}

              {llmProvider === "openai" && (
                <>
                  <div className="field-inline">
                    <button
                      type="button"
                      className="pill-btn sm"
                      onClick={() => {
                        setOpenaiBaseUrl("https://api.openai.com/v1");
                        setOpenaiModel("gpt-4o-mini");
                      }}
                    >
                      OpenAI
                    </button>
                    <button
                      type="button"
                      className="pill-btn sm"
                      onClick={() => {
                        setOpenaiBaseUrl("https://api.deepseek.com/v1");
                        setOpenaiModel("deepseek-chat");
                      }}
                    >
                      DeepSeek
                    </button>
                    <button
                      type="button"
                      className="pill-btn sm"
                      onClick={() => {
                        setOpenaiBaseUrl("http://host.docker.internal:11434/v1");
                        setOpenaiModel("qwen2.5:14b");
                      }}
                    >
                      本地 Ollama
                    </button>
                  </div>
                  <div className="field-group">
                    <label className="field-label">API Base URL</label>
                    <input
                      className="input-ctrl"
                      value={openaiBaseUrl}
                      onChange={(e) => setOpenaiBaseUrl(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">模型名称</label>
                    <input
                      className="input-ctrl"
                      value={openaiModel}
                      onChange={(e) => setOpenaiModel(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">
                      API Key{" "}
                      {data?.has_openai_api_key ? `（已配置：${data.openai_api_key_masked}）` : "（本地 Ollama 可留空）"}
                    </label>
                    <div className="field-inline">
                      <input
                        type="password"
                        className="input-ctrl"
                        placeholder={data?.has_openai_api_key ? "已保存，输入新 Key 可覆盖" : "sk-..."}
                        value={openaiKeyInput}
                        onChange={(e) => setOpenaiKeyInput(e.target.value)}
                      />
                      {data?.has_openai_api_key && (
                        <button
                          type="button"
                          className="pill-btn sm"
                          onClick={async () => {
                            const updated = await api.patchSettings({ clear_openai_api_key: true });
                            hydrate(updated);
                          }}
                        >
                          清除
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}

              {llmProvider === "anthropic" && (
                <>
                  <div className="field-group">
                    <label className="field-label">
                      Anthropic API Key{" "}
                      {data?.has_anthropic_api_key ? `（已配置：${data.anthropic_api_key_masked}）` : "（未配置）"}
                    </label>
                    <input
                      type="password"
                      className="input-ctrl"
                      placeholder="sk-ant-..."
                      value={anthropicKeyInput}
                      onChange={(e) => setAnthropicKeyInput(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">Claude 模型</label>
                    <input
                      className="input-ctrl"
                      value={anthropicModel}
                      onChange={(e) => setAnthropicModel(e.target.value)}
                    />
                  </div>
                </>
              )}

              <div>
                <button type="button" className="pill-btn sm" onClick={handleTestLlm}>
                  测试连接
                </button>
              </div>
            </>
          ) : tab === "tts" ? (
            <>
              <div className="field-group">
                <label className="field-label">默认美式朗读引擎（共享服务端缓存）</label>
                <select
                  className="select-ctrl"
                  value={ttsEngine}
                  onChange={(e) => setTtsEngine(e.target.value as typeof ttsEngine)}
                >
                  <option value="edge">Edge-TTS 美式神经音色（免费 · 原生逐词时间轴）</option>
                  <option value="gemini">Gemini 3.8 TTS（高表现力点读 · 需 Gemini Key）</option>
                  <option value="openai">OpenAI 兼容 TTS（如本地 Kokoro-82M）</option>
                  <option value="browser">浏览器原生 Web Speech API（离线兜底）</option>
                </select>
              </div>

              {ttsEngine === "edge" && (
                <div className="field-group">
                  <label className="field-label">Edge-TTS 美式音色</label>
                  <select
                    className="select-ctrl"
                    value={edgeVoice}
                    onChange={(e) => setEdgeVoice(e.target.value)}
                  >
                    <option value="en-US-AvaMultilingualNeural">Ava (US Female · 自然温润)</option>
                    <option value="en-US-AndrewMultilingualNeural">Andrew (US Male · 沉稳磁性)</option>
                    <option value="en-US-JennyNeural">Jenny (US Female · 清晰标准)</option>
                    <option value="en-US-GuyNeural">Guy (US Male · 新闻播报)</option>
                  </select>
                </div>
              )}

              {ttsEngine === "gemini" && (
                <div className="field-row-2">
                  <div className="field-group">
                    <label className="field-label">Gemini TTS 模型</label>
                    <select
                      className="select-ctrl"
                      value={geminiTtsModel}
                      onChange={(e) => setGeminiTtsModel(e.target.value)}
                    >
                      <option value="gemini-3.8-flash-lite-tts">gemini-3.8-flash-lite-tts</option>
                      <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts</option>
                    </select>
                  </div>
                  <div className="field-group">
                    <label className="field-label">音色</label>
                    <select
                      className="select-ctrl"
                      value={geminiTtsVoice}
                      onChange={(e) => setGeminiTtsVoice(e.target.value)}
                    >
                      <option value="Kore">Kore</option>
                      <option value="Puck">Puck</option>
                      <option value="Aoede">Aoede</option>
                      <option value="Charon">Charon</option>
                    </select>
                  </div>
                </div>
              )}

              {ttsEngine === "openai" && (
                <>
                  <div className="field-group">
                    <label className="field-label">TTS Base URL</label>
                    <input
                      className="input-ctrl"
                      value={openaiTtsBaseUrl}
                      onChange={(e) => setOpenaiTtsBaseUrl(e.target.value)}
                    />
                  </div>
                  <div className="field-row-2">
                    <div className="field-group">
                      <label className="field-label">模型</label>
                      <input
                        className="input-ctrl"
                        value={openaiTtsModel}
                        onChange={(e) => setOpenaiTtsModel(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label">音色</label>
                      <input
                        className="input-ctrl"
                        value={openaiTtsVoice}
                        onChange={(e) => setOpenaiTtsVoice(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <button type="button" className="pill-btn sm" onClick={handleTestTts}>
                  <Volume2 size={13} /> 试听美式发音
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label">默认导入体裁</label>
                  <select
                    className="select-ctrl"
                    value={defaultMode}
                    onChange={(e) => setDefaultMode(e.target.value as GenerationMode)}
                  >
                    <option value="article">外刊精读模式</option>
                    <option value="novel">小说沉浸模式</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label">默认 PDF 解析引擎</label>
                  <select
                    className="select-ctrl"
                    value={pdfEngine}
                    onChange={(e) => setPdfEngine(e.target.value as typeof pdfEngine)}
                  >
                    <option value="pymupdf4llm">pymupdf4llm（极速）</option>
                    <option value="docling">docling（深度版面）</option>
                  </select>
                </div>
              </div>

              <div className="field-group">
                <label className="field-label">批注数据源（兼容回退开关）</label>
                <select
                  className="select-ctrl"
                  value={dataSourceMode}
                  onChange={(e) => setDataSourceMode(e.target.value as "chapter" | "full")}
                >
                  <option value="chapter">按章加载（推荐，体积减少 90%+）</option>
                  <option value="full">整书加载（兼容回退，重新开书生效）</option>
                </select>
              </div>

              {data && (
                <div className="panel-card">
                  <div className="field-group">
                    <div>
                      <strong>PostgreSQL：</strong>
                      <span className="muted-text">{data.system.database_masked}</span>
                    </div>
                    <div>
                      <strong>持久化目录：</strong>
                      <span className="muted-text">{data.system.data_dir}</span>
                    </div>
                    <div>
                      <strong>统计：</strong>
                      <span className="muted-text">
                        书目 {data.system.books_count} 本 · 美音缓存 {data.system.tts_cache_count} 条 · 配置项{" "}
                        {data.system.overrides_count} 个
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <button type="button" className="pill-btn sm" onClick={handleReset}>
                  <RotateCcw size={12} /> 恢复默认配置
                </button>
              </div>
            </>
          )}

          {diagResult && (
            <div className={`diag-box ${diagResult.ok ? "ok" : "err"}`}>
              {diagResult.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
              <span>{diagResult.msg}</span>
            </div>
          )}

          {notice && <div className="notice-text">{notice}</div>}
        </div>

        <div className="modal-footer">
          <span className="muted-text">配置持久化存储于服务端数据库</span>
          <div className="field-inline">
            <button type="button" className="pill-btn" onClick={onClose}>
              关闭
            </button>
            <button type="button" className="pill-btn primary" disabled={saving} onClick={handleSave}>
              {saving ? "保存中…" : "保存并生效"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
