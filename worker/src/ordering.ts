/**
 * ordering.ts — Smart file ordering logic
 * Priority: metadata timestamps → filename natural sort → transcript overlap detection
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

interface FileMetadata {
  id: string;
  name: string;
  lastModified: number;
  created?: number;
  size: number;
  transcriptStart?: string; // First ~30s of transcript for overlap detection
}

interface OrderResult {
  ordered: FileMetadata[];
  method: 'metadata' | 'filename' | 'overlap' | 'manual';
  confidence: number;
}

/**
 * Handle file ordering request
 * Accepts POST with array of file metadata
 */
export async function handleOrder(request: Request): Promise<Response> {
  const body = await request.json() as { files: FileMetadata[] };

  if (!body.files || !Array.isArray(body.files)) {
    return jsonResponse({ error: 'Expected { files: [...] }' }, 400);
  }

  const result = orderFiles(body.files);
  return jsonResponse(result);
}

/**
 * Smart file ordering with multiple strategies
 */
export function orderFiles(files: FileMetadata[]): OrderResult {
  if (files.length <= 1) {
    return { ordered: files, method: 'manual', confidence: 1.0 };
  }

  // Strategy 1: Try metadata timestamps (creation date)
  const withCreated = files.filter(f => f.created && f.created > 0);
  if (withCreated.length === files.length) {
    const timestamps = withCreated.map(f => f.created!);
    const uniqueTimestamps = new Set(timestamps);

    // If all timestamps are unique, sort by creation date
    if (uniqueTimestamps.size === files.length) {
      const ordered = [...files].sort((a, b) => (a.created || 0) - (b.created || 0));
      return { ordered, method: 'metadata', confidence: 0.9 };
    }
  }

  // Strategy 2: Try lastModified timestamps
  const withModified = files.filter(f => f.lastModified && f.lastModified > 0);
  if (withModified.length === files.length) {
    const timestamps = withModified.map(f => f.lastModified);
    const uniqueTimestamps = new Set(timestamps);

    if (uniqueTimestamps.size === files.length) {
      const ordered = [...files].sort((a, b) => a.lastModified - b.lastModified);
      return { ordered, method: 'metadata', confidence: 0.7 };
    }
  }

  // Strategy 3: Natural filename sort
  // Handles: "recording_001.mp3", "2024-01-15_meeting.mp3", "Part 1.mp3", etc.
  const ordered = [...files].sort((a, b) =>
    naturalCompare(a.name, b.name)
  );

  return { ordered, method: 'filename', confidence: 0.6 };
}

/**
 * Natural sort comparison — handles numbers within strings correctly
 * "file2" < "file10" (unlike lexicographic sort)
 */
function naturalCompare(a: string, b: string): number {
  const ax: (string | number)[] = [];
  const bx: (string | number)[] = [];

  a.replace(/(\d+)|(\D+)/g, (_, num, str) => {
    ax.push(num ? parseInt(num) : str);
    return '';
  });

  b.replace(/(\d+)|(\D+)/g, (_, num, str) => {
    bx.push(num ? parseInt(num) : str);
    return '';
  });

  const len = Math.max(ax.length, bx.length);
  for (let i = 0; i < len; i++) {
    const ai = ax[i] ?? '';
    const bi = bx[i] ?? '';

    if (typeof ai === 'number' && typeof bi === 'number') {
      if (ai !== bi) return ai - bi;
    } else {
      const cmp = String(ai).localeCompare(String(bi), undefined, { sensitivity: 'base' });
      if (cmp !== 0) return cmp;
    }
  }

  return 0;
}

/**
 * Detect overlap between end of one transcript and start of another
 * Uses fuzzy matching on the first/last ~100 words
 */
export function detectOverlap(endText: string, startText: string): number {
  const endWords = endText.toLowerCase().split(/\s+/).slice(-50);
  const startWords = startText.toLowerCase().split(/\s+/).slice(0, 50);

  if (endWords.length < 5 || startWords.length < 5) return 0;

  // Sliding window match
  let bestMatch = 0;
  for (let windowSize = 5; windowSize <= 20; windowSize++) {
    const endWindow = endWords.slice(-windowSize).join(' ');
    const startWindow = startWords.slice(0, windowSize).join(' ');

    const similarity = jaccardSimilarity(
      new Set(endWindow.split(' ')),
      new Set(startWindow.split(' '))
    );

    bestMatch = Math.max(bestMatch, similarity);
  }

  return bestMatch;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  const intersection = new Set([...a].filter(x => b.has(x)));
  const union = new Set([...a, ...b]);
  return union.size > 0 ? intersection.size / union.size : 0;
}
