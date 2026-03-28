/**
 * Hanan Transcribe — Cloudflare Worker API
 * Orchestrates file upload to R2, proxies Groq API, manages temp storage
 */

import { handleUpload, handleDelete } from './r2';
import { handleTranscribe } from './groq';
import { handleOrder } from './ordering';

export interface Env {
  AUDIO_BUCKET: R2Bucket;
  ENVIRONMENT: string;
  MAX_UPLOAD_SIZE: string;
  GROQ_API_KEY: string;
}

// CORS headers for frontend
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Groq-Key',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders,
    },
  });
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Health check
      if (path === '/api/health' || path === '/health') {
        return jsonResponse({
          status: 'ok',
          service: 'hanan-transcribe',
          timestamp: new Date().toISOString(),
        });
      }

      // File upload to R2
      if (path === '/api/upload' && request.method === 'POST') {
        return handleUpload(request, env);
      }

      // Delete file from R2
      if (path.startsWith('/api/files/') && request.method === 'DELETE') {
        const key = path.slice('/api/files/'.length);
        return handleDelete(key, env);
      }

      // Proxy transcription to Groq (avoids CORS issues with Groq API)
      if (path === '/api/transcribe' && request.method === 'POST') {
        return handleTranscribe(request, env);
      }

      // Smart file ordering
      if (path === '/api/order' && request.method === 'POST') {
        return handleOrder(request);
      }

      // List uploaded files
      if (path === '/api/files' && request.method === 'GET') {
        const listed = await env.AUDIO_BUCKET.list({ limit: 100 });
        const files = listed.objects.map(obj => ({
          key: obj.key,
          size: obj.size,
          uploaded: obj.uploaded.toISOString(),
          httpMetadata: obj.httpMetadata,
          customMetadata: obj.customMetadata,
        }));
        return jsonResponse({ files });
      }

      // Download file from R2
      if (path.startsWith('/api/files/') && request.method === 'GET') {
        const key = path.slice('/api/files/'.length);
        const object = await env.AUDIO_BUCKET.get(key);
        if (!object) return errorResponse('File not found', 404);

        return new Response(object.body, {
          headers: {
            'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
            'Content-Length': object.size.toString(),
            ...corsHeaders,
          },
        });
      }

      return errorResponse('Not found', 404);
    } catch (error) {
      console.error('Worker error:', error);
      return errorResponse(
        error instanceof Error ? error.message : 'Internal server error',
        500
      );
    }
  },
};
