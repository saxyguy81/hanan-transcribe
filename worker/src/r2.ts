/**
 * r2.ts — R2 storage management for audio files and reference docs
 */

import type { Env } from './index';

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
 * Handle file upload to R2
 * Expects multipart/form-data with:
 * - file: the file blob
 * - type: 'audio' or 'reference'
 * - id: client-generated UUID
 */
export async function handleUpload(request: Request, env: Env): Promise<Response> {
  const maxSize = parseInt(env.MAX_UPLOAD_SIZE || '104857600');

  // Check content length
  const contentLength = parseInt(request.headers.get('Content-Length') || '0');
  if (contentLength > maxSize) {
    return jsonResponse({ error: `File too large. Max size: ${maxSize / 1024 / 1024}MB` }, 413);
  }

  const formData = await request.formData();
  const file = formData.get('file') as File | null;
  const type = (formData.get('type') as string) || 'audio';
  const id = (formData.get('id') as string) || crypto.randomUUID();

  if (!file) {
    return jsonResponse({ error: 'No file provided' }, 400);
  }

  // Validate file type
  const allowedAudio = ['.mp3', '.mp4', '.m4a', '.wav'];
  const allowedRef = ['.pdf', '.docx', '.txt', '.doc'];
  const ext = '.' + file.name.split('.').pop()?.toLowerCase();

  if (type === 'audio' && !allowedAudio.includes(ext)) {
    return jsonResponse({ error: `Invalid audio format. Allowed: ${allowedAudio.join(', ')}` }, 400);
  }

  if (type === 'reference' && !allowedRef.includes(ext)) {
    return jsonResponse({ error: `Invalid reference format. Allowed: ${allowedRef.join(', ')}` }, 400);
  }

  // Generate R2 key with type prefix and timestamp
  const timestamp = Date.now();
  const key = `${type}/${id}/${timestamp}_${file.name}`;

  // Upload to R2
  await env.AUDIO_BUCKET.put(key, file.stream(), {
    httpMetadata: {
      contentType: file.type || 'application/octet-stream',
    },
    customMetadata: {
      originalName: file.name,
      uploadedAt: new Date().toISOString(),
      fileType: type,
      clientId: id,
    },
  });

  return jsonResponse({
    key,
    name: file.name,
    size: file.size,
    type,
    id,
  });
}

/**
 * Delete a file from R2
 */
export async function handleDelete(key: string, env: Env): Promise<Response> {
  await env.AUDIO_BUCKET.delete(decodeURIComponent(key));
  return jsonResponse({ deleted: true, key });
}

/**
 * Clean up old files (files older than 24 hours)
 * Call this from a cron trigger or periodically
 */
export async function cleanupOldFiles(env: Env): Promise<number> {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000; // 24 hours ago
  const listed = await env.AUDIO_BUCKET.list({ limit: 1000 });
  let deleted = 0;

  for (const obj of listed.objects) {
    const uploadedAt = obj.customMetadata?.uploadedAt;
    if (uploadedAt && new Date(uploadedAt).getTime() < cutoff) {
      await env.AUDIO_BUCKET.delete(obj.key);
      deleted++;
    }
  }

  return deleted;
}
