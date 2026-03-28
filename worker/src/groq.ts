/**
 * groq.ts — Groq API client for Whisper transcription
 * Proxies requests to avoid CORS issues on the frontend
 */

import type { Env } from './index';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MODEL = 'whisper-large-v3-turbo';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

/**
 * Proxy transcription request to Groq API
 * Expects:
 * - Header: X-Groq-Key (API key from client)
 * - Body: multipart/form-data with audio file
 *   OR JSON with { r2Key } to transcribe from R2
 */
export async function handleTranscribe(request: Request, env: Env): Promise<Response> {
  const groqKey = request.headers.get('X-Groq-Key') || env.GROQ_API_KEY;
  if (!groqKey) {
    return jsonResponse({ error: 'Missing X-Groq-Key header and no server default configured' }, 401);
  }

  const contentType = request.headers.get('Content-Type') || '';

  let formData: FormData;

  if (contentType.includes('application/json')) {
    // Transcribe from R2 storage
    const body = await request.json() as { r2Key: string; language?: string };
    const object = await env.AUDIO_BUCKET.get(body.r2Key);

    if (!object) {
      return jsonResponse({ error: 'File not found in R2' }, 404);
    }

    const filename = object.customMetadata?.originalName || 'audio.mp3';
    const blob = await object.arrayBuffer();

    formData = new FormData();
    formData.append('file', new File([blob], filename, {
      type: object.httpMetadata?.contentType || 'audio/mpeg',
    }));
    formData.append('model', MODEL);
    formData.append('response_format', 'verbose_json');
    formData.append('timestamp_granularities[]', 'segment');

    if (body.language) {
      formData.append('language', body.language);
    }
  } else {
    // Direct file upload — pass through to Groq
    formData = await request.formData();
    if (!formData.has('model')) {
      formData.append('model', MODEL);
    }
    if (!formData.has('response_format')) {
      formData.append('response_format', 'verbose_json');
      formData.append('timestamp_granularities[]', 'segment');
    }
  }

  // Forward to Groq
  const groqResponse = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${groqKey}`,
    },
    body: formData,
  });

  if (!groqResponse.ok) {
    const errorText = await groqResponse.text();
    return jsonResponse(
      { error: `Groq API error: ${errorText}` },
      groqResponse.status
    );
  }

  const result = await groqResponse.json();
  return jsonResponse(result);
}
