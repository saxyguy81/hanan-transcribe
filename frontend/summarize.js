/**
 * summarize.js — Summarization orchestration
 * Primary: Mac Mini ChatGPT automation (heavy mode)
 * Fallback: Groq Llama API
 */

const Summarize = (() => {
  const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
  const LLAMA_MODEL = 'llama-3.3-70b-versatile';

  const PROMPTS = {
    light: `Summarize the following transcript concisely. Focus on key points, decisions, and action items. Keep it brief — bullet points preferred.`,
    medium: `Provide a thorough summary of the following transcript. Include:
- Key topics discussed
- Decisions made
- Action items with owners (if identifiable)
- Notable quotes or statements
- Timeline of discussion

Format with clear headers and bullet points.`,
    heavy: `Provide a comprehensive, detailed summary of the following transcript. Include:

## Overview
Brief 2-3 sentence overview of the entire conversation.

## Key Topics
Detailed breakdown of each major topic discussed, with context and nuance.

## Decisions & Outcomes
Every decision made, with reasoning discussed.

## Action Items
- Each action item with owner, deadline (if mentioned), and context
- Priority indicators where possible

## Notable Quotes
Direct quotes that capture important sentiments or commitments.

## Participants & Roles
Who was involved and their apparent roles/perspectives.

## Follow-up Questions
Any unresolved questions or topics that need further discussion.

Be thorough but well-organized. Use markdown formatting.`,
  };

  /**
   * Summarize via Mac Mini ChatGPT automation (heavy mode)
   */
  async function summarizeViaChatGPT(transcript, refDocs, effort, onLog) {
    const summarizerUrl = Settings.get('summarizerUrl');
    if (!summarizerUrl) throw new Error('Summarizer URL not configured');

    onLog('Sending to Mac Mini ChatGPT summarizer...');

    const response = await fetch(`${summarizerUrl}/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript,
        referenceDocs: refDocs,
        effort,
        prompt: PROMPTS[effort],
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Summarizer error (${response.status}): ${err}`);
    }

    const result = await response.json();
    onLog('✅ ChatGPT summarization complete');
    return result.summary;
  }

  /**
   * Summarize via Groq Llama API (fallback)
   */
  async function summarizeViaGroq(transcript, refDocs, effort, onLog) {
    const apiKey = Settings.get('groqKey');
    if (!apiKey) throw new Error('Groq API key not configured');

    onLog('Using Groq Llama for summarization (fallback)...');

    let systemPrompt = PROMPTS[effort];

    if (refDocs && refDocs.length > 0) {
      systemPrompt += `\n\nReference documents for context (use for correct spelling of names, terminology, etc.):\n`;
      for (const doc of refDocs) {
        systemPrompt += `\n--- ${doc.name} ---\n${doc.text}\n`;
      }
    }

    // Truncate transcript if too long for context window
    const maxChars = 120000; // ~30k tokens
    const truncatedTranscript = transcript.length > maxChars
      ? transcript.slice(0, maxChars) + '\n\n[... transcript truncated due to length ...]'
      : transcript;

    const response = await fetch(GROQ_CHAT_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: LLAMA_MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Here is the transcript to summarize:\n\n${truncatedTranscript}` },
        ],
        temperature: 0.3,
        max_tokens: 4096,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Groq chat error (${response.status}): ${err}`);
    }

    const result = await response.json();
    onLog('✅ Groq Llama summarization complete');
    return result.choices[0].message.content;
  }

  /**
   * Main summarization entry point
   * Tries ChatGPT first (for heavy mode), falls back to Groq
   */
  async function summarize(transcript, refDocs, effort = 'heavy', onLog = () => {}) {
    // For light effort, always use Groq (faster)
    if (effort === 'light') {
      return summarizeViaGroq(transcript, refDocs, effort, onLog);
    }

    // For medium/heavy, try ChatGPT first
    try {
      return await summarizeViaChatGPT(transcript, refDocs, effort, onLog);
    } catch (error) {
      onLog(`⚠️ ChatGPT summarizer unavailable: ${error.message}`, 'error');
      onLog('Falling back to Groq Llama...', 'error');

      // Check if we have OpenAI API key as secondary fallback
      const openaiKey = Settings.get('openaiKey');
      if (openaiKey) {
        try {
          return await summarizeViaOpenAI(transcript, refDocs, effort, onLog);
        } catch (oaiError) {
          onLog(`⚠️ OpenAI fallback also failed: ${oaiError.message}`, 'error');
        }
      }

      return summarizeViaGroq(transcript, refDocs, effort, onLog);
    }
  }

  /**
   * Summarize via OpenAI API (secondary fallback)
   */
  async function summarizeViaOpenAI(transcript, refDocs, effort, onLog) {
    const apiKey = Settings.get('openaiKey');
    if (!apiKey) throw new Error('OpenAI API key not configured');

    onLog('Trying OpenAI API fallback...');

    let systemPrompt = PROMPTS[effort];
    if (refDocs?.length > 0) {
      systemPrompt += `\n\nReference documents:\n`;
      for (const doc of refDocs) {
        systemPrompt += `\n--- ${doc.name} ---\n${doc.text}\n`;
      }
    }

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Transcript:\n\n${transcript}` },
        ],
        temperature: 0.3,
        max_tokens: 4096,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`OpenAI error (${response.status}): ${err}`);
    }

    const result = await response.json();
    onLog('✅ OpenAI summarization complete');
    return result.choices[0].message.content;
  }

  return {
    summarize,
    summarizeViaGroq,
    summarizeViaChatGPT,
    PROMPTS,
  };
})();
