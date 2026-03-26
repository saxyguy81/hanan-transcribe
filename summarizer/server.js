/**
 * server.js — Fastify server for the Mac Mini summarizer service
 * Exposes /summarize endpoint that uses ChatGPT via Playwright
 */

import Fastify from 'fastify';
import { summarizeWithChatGPT } from './chatgpt.js';

const fastify = Fastify({
  logger: true,
  bodyLimit: 10 * 1024 * 1024, // 10MB for large transcripts
});

const PORT = process.env.PORT || 3100;
const HOST = process.env.HOST || '0.0.0.0';

// Health check
fastify.get('/health', async () => {
  return { status: 'ok', service: 'hanan-transcribe-summarizer' };
});

// Main summarization endpoint
fastify.post('/summarize', {
  schema: {
    body: {
      type: 'object',
      required: ['transcript'],
      properties: {
        transcript: { type: 'string' },
        referenceDocs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              text: { type: 'string' },
            },
          },
        },
        effort: { type: 'string', enum: ['light', 'medium', 'heavy'], default: 'heavy' },
        prompt: { type: 'string' },
      },
    },
  },
}, async (request, reply) => {
  const { transcript, referenceDocs, effort, prompt } = request.body;

  try {
    fastify.log.info(`Summarizing ${transcript.length} chars, effort=${effort}`);

    const summary = await summarizeWithChatGPT({
      transcript,
      referenceDocs: referenceDocs || [],
      effort: effort || 'heavy',
      prompt: prompt || '',
    });

    return { summary, effort, charCount: transcript.length };
  } catch (error) {
    fastify.log.error(error, 'Summarization failed');
    reply.status(500).send({
      error: 'Summarization failed',
      message: error.message,
    });
  }
});

// CORS
fastify.addHook('onRequest', async (request, reply) => {
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  reply.header('Access-Control-Allow-Headers', 'Content-Type');

  if (request.method === 'OPTIONS') {
    reply.status(204).send();
  }
});

// Start
const start = async () => {
  try {
    await fastify.listen({ port: PORT, host: HOST });
    fastify.log.info(`Summarizer running on http://${HOST}:${PORT}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
