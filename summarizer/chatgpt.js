/**
 * chatgpt.js — Playwright automation for ChatGPT summarization
 * Connects to chatgpt.com, pastes transcript + reference docs, gets response
 */

import { chromium } from 'playwright';

const CHATGPT_URL = 'https://chatgpt.com';
const BROWSER_DATA_DIR = process.env.BROWSER_DATA_DIR || './browser-data';

// Persistent browser context for staying logged in
let browserContext = null;
let page = null;

/**
 * Get or create browser context with persistent login
 */
async function getBrowser() {
  if (browserContext && page) {
    try {
      await page.evaluate(() => true); // Check if page is still alive
      return { context: browserContext, page };
    } catch {
      // Page died, recreate
      browserContext = null;
      page = null;
    }
  }

  // Launch with persistent context to keep login session
  browserContext = await chromium.launchPersistentContext(BROWSER_DATA_DIR, {
    headless: true,
    viewport: { width: 1280, height: 900 },
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });

  page = browserContext.pages()[0] || await browserContext.newPage();
  return { context: browserContext, page };
}

/**
 * Summarize transcript using ChatGPT via browser automation
 */
export async function summarizeWithChatGPT({ transcript, referenceDocs, effort, prompt }) {
  const { page } = await getBrowser();

  // Navigate to ChatGPT
  await page.goto(CHATGPT_URL, { waitUntil: 'networkidle', timeout: 30000 });

  // Wait for the chat interface to load
  // Check if we're logged in by looking for the input area
  const inputSelector = '#prompt-textarea, [data-testid="send-button"]';
  try {
    await page.waitForSelector(inputSelector, { timeout: 10000 });
  } catch {
    throw new Error(
      'ChatGPT not logged in. Please open a browser on the Mac Mini, ' +
      'navigate to chatgpt.com, and log in. The session will persist.'
    );
  }

  // Build the message
  let message = '';

  if (prompt) {
    message += prompt + '\n\n';
  }

  // Add reference docs
  if (referenceDocs && referenceDocs.length > 0) {
    message += '## Reference Documents (for context, spelling, terminology)\n\n';
    for (const doc of referenceDocs) {
      message += `### ${doc.name}\n${doc.text}\n\n`;
    }
    message += '---\n\n';
  }

  // Add transcript
  message += '## Transcript\n\n' + transcript;

  // Truncate if way too long (ChatGPT has limits)
  const MAX_MESSAGE_LENGTH = 100000;
  if (message.length > MAX_MESSAGE_LENGTH) {
    message = message.slice(0, MAX_MESSAGE_LENGTH) + '\n\n[... truncated due to length ...]';
  }

  // Click "New chat" if there's an existing conversation
  try {
    const newChatBtn = page.locator('a[href="/"]').first();
    if (await newChatBtn.isVisible({ timeout: 2000 })) {
      await newChatBtn.click();
      await page.waitForTimeout(1000);
    }
  } catch {
    // No new chat button, that's fine
  }

  // Select model/effort level if possible
  if (effort === 'heavy') {
    try {
      // Try to select GPT-4 / heavy mode
      const modelSelector = page.locator('[data-testid="model-switcher"]');
      if (await modelSelector.isVisible({ timeout: 2000 })) {
        await modelSelector.click();
        await page.waitForTimeout(500);
        // Look for GPT-4 option
        const gpt4Option = page.locator('text=GPT-4').first();
        if (await gpt4Option.isVisible({ timeout: 2000 })) {
          await gpt4Option.click();
          await page.waitForTimeout(500);
        }
      }
    } catch {
      // Model selection failed, proceed with default
    }
  }

  // Type the message into the textarea
  const textarea = page.locator('#prompt-textarea');
  await textarea.waitFor({ state: 'visible', timeout: 10000 });

  // Use clipboard paste for large messages (much faster than typing)
  await page.evaluate((text) => {
    const textarea = document.querySelector('#prompt-textarea');
    if (textarea) {
      // Set value via innerHTML for contenteditable divs
      if (textarea.contentEditable === 'true') {
        textarea.innerHTML = `<p>${text.replace(/\n/g, '</p><p>')}</p>`;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        textarea.value = text;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }, message);

  await page.waitForTimeout(500);

  // Click send
  const sendButton = page.locator('[data-testid="send-button"]');
  await sendButton.waitFor({ state: 'visible', timeout: 5000 });
  await sendButton.click();

  // Wait for response to complete
  // ChatGPT shows a "stop generating" button while processing
  const maxWait = effort === 'heavy' ? 180000 : 60000; // 3 min for heavy, 1 min otherwise

  // Wait for the response to start
  await page.waitForTimeout(3000);

  // Wait for generation to complete (stop button disappears)
  try {
    await page.waitForSelector('[data-testid="stop-button"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="stop-button"]', { state: 'hidden', timeout: maxWait });
  } catch {
    // If no stop button found, wait a bit and check for response
    await page.waitForTimeout(5000);
  }

  // Extra wait for rendering
  await page.waitForTimeout(2000);

  // Extract the last response
  const responses = await page.locator('[data-message-author-role="assistant"]').all();
  if (responses.length === 0) {
    throw new Error('No response from ChatGPT');
  }

  const lastResponse = responses[responses.length - 1];
  const summary = await lastResponse.innerText();

  if (!summary || summary.trim().length === 0) {
    throw new Error('Empty response from ChatGPT');
  }

  return summary.trim();
}

/**
 * Cleanup: close browser
 */
export async function closeBrowser() {
  if (browserContext) {
    await browserContext.close();
    browserContext = null;
    page = null;
  }
}

// Handle process exit
process.on('SIGINT', async () => {
  await closeBrowser();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await closeBrowser();
  process.exit(0);
});
