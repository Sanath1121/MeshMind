import { GoogleGenAI } from '@google/genai';
import { getAllSettings } from './db.mjs';

/**
 * Unified structured JSON generation across:
 *  - Gemini (@google/genai Interactions API, e.g., gemini-4-hydrogen / gemini-4-neon)
 *  - OpenAI-compatible endpoints (OpenAI, Ollama, vLLM, Groq, OpenRouter, etc.)
 *  - Built-in engine (returns null so caller uses deterministic smart logic)
 */
export async function generateStructuredJSON({ systemInstruction, prompt, schema }) {
  const settings = getAllSettings();
  const provider = settings.llm_provider || 'builtin';
  const apiKey = settings.llm_api_key || '';
  const model = settings.llm_model || 'gemini-4-hydrogen';
  const baseUrl = (settings.llm_base_url || 'https://api.openai.com/v1').replace(/\/+$/, '');

  if (provider === 'builtin') {
    return null;
  }

  if (provider === 'gemini') {
    if (!apiKey) return null;
    try {
      const ai = new GoogleGenAI({ apiKey });
      const interaction = await ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema
        },
        store: false
      });
      const text = interaction.output_text;
      if (!text) return null;
      return JSON.parse(text);
    } catch (err) {
      console.error('[LLM:gemini] Falling back to built-in engine:', err.message);
      return null;
    }
  }

  if (provider === 'openai') {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `${systemInstruction}\n\nYou MUST return valid JSON strictly conforming to this JSON Schema:\n${JSON.stringify(schema)}`
            },
            { role: 'user', content: prompt }
          ]
        })
      });

      if (!res.ok) {
        const body = await res.text();
        throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = await res.json();
      const raw = data?.choices?.[0]?.message?.content;
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (err) {
      console.error('[LLM:openai] Falling back to built-in engine:', err.message);
      return null;
    }
  }

  return null;
}
