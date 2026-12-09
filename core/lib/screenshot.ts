/*
 * Bounded visual frame capture for the local Node host.
 *
 * Renders a frame from the board's own loopback HTTP `viewUrl` so relative assets, declared fonts, compiled utilities and CSS
 * pseudo-elements paint identically to the browser board. Uses optional `playwright-core`/`playwright` when present, falling
 * back to a local headless Chromium/Chrome binary; refuses honestly with `CAPTURE_UNAVAILABLE` when neither is available.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { DivletError } from './model.ts';

const execFileAsync = promisify(execFile);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_DIMENSION = 4096;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;

export interface ScreenshotOptions {
  url: string;
  width: number;
  height: number;
  fullPage?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface ScreenshotResult {
  buffer: Buffer;
  mimeType: 'image/png';
  width: number;
  height: number;
  fullPage: boolean;
}

function clampDim(value: number, fallback: number): number {
  const n = Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(MAX_DIMENSION, Math.max(1, n));
}

function assertLoopbackUrl(raw: string): string {
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new DivletError('CAPTURE_UNAVAILABLE', 'Invalid preview URL for screenshot capture.'); }
  if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')) {
    throw new DivletError('CAPTURE_UNAVAILABLE', 'Screenshot capture only loads loopback board URLs.');
  }
  return parsed.href;
}

async function loadPlaywright(): Promise<any | null> {
  for (const name of ['playwright-core', 'playwright']) {
    try {
      const mod = await import(name);
      if (mod?.chromium) return mod;
    } catch {}
  }
  return null;
}

async function captureWithPlaywright(playwright: any, { url, width, height, fullPage, timeoutMs }: { url: string; width: number; height: number; fullPage: boolean; timeoutMs: number }): Promise<Buffer> {
  const launch: Record<string, unknown> = { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  if (process.env.PI_DIVLET_CHROMIUM_EXECUTABLE) launch.executablePath = process.env.PI_DIVLET_CHROMIUM_EXECUTABLE;
  const browser = await playwright.chromium.launch(launch);
  try {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
    await page.evaluate('document.fonts ? document.fonts.ready : undefined').catch(() => {});
    const raw = await page.screenshot({ type: 'png', fullPage, timeout: timeoutMs });
    return Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  } finally {
    await browser.close().catch(() => {});
  }
}

async function captureWithBinary({ url, width, height, timeoutMs }: { url: string; width: number; height: number; timeoutMs: number }): Promise<Buffer> {
  const candidates = [process.env.PI_DIVLET_CHROMIUM_EXECUTABLE, 'chromium', 'chromium-browser', 'google-chrome'].filter((item): item is string => typeof item === 'string' && item.length > 0);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'divlet-shot-'));
  const file = path.join(dir, 'frame.png');
  try {
    let lastError: unknown = null;
    for (const bin of candidates) {
      try {
        await execFileAsync(bin, ['--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${width},${height}`, `--screenshot=${file}`, url], { timeout: timeoutMs });
        return await fs.readFile(file);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError ?? new Error('No Chromium binary found.');
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Capture one frame URL as a bounded PNG buffer using Playwright or a local headless Chromium binary. */
export async function capturePageScreenshot(options: ScreenshotOptions): Promise<ScreenshotResult> {
  const url = assertLoopbackUrl(options.url);
  const width = clampDim(options.width, 1280);
  const height = clampDim(options.height, 800);
  const fullPage = !!options.fullPage;
  const timeoutMs = Math.min(30_000, Math.max(1000, Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS));
  const maxBytes = Math.min(8 * 1024 * 1024, Math.max(64 * 1024, Number(options.maxBytes) || DEFAULT_MAX_BYTES));

  let buffer: Buffer | null = null;
  let lastError: unknown = null;
  const playwright = await loadPlaywright();
  if (playwright) {
    try { buffer = await captureWithPlaywright(playwright, { url, width, height, fullPage, timeoutMs }); }
    catch (error) { lastError = error; }
  }
  if (!buffer) {
    try { buffer = await captureWithBinary({ url, width, height, timeoutMs }); }
    catch (error) { lastError = lastError ?? error; }
  }
  if (!buffer || buffer.byteLength < PNG_MAGIC.byteLength || !buffer.subarray(0, PNG_MAGIC.byteLength).equals(PNG_MAGIC)) {
    const detail = lastError instanceof Error ? ` (${lastError.message})` : '';
    throw new DivletError('CAPTURE_UNAVAILABLE', `Visual screenshot capture requires playwright-core or a local Chromium/Chrome binary on the Node host${detail}.`);
  }
  if (buffer.byteLength > maxBytes) {
    throw new DivletError('TOO_LARGE', `Captured screenshot exceeds the ${Math.round(maxBytes / 1048576)} MiB limit.`);
  }
  return { buffer, mimeType: 'image/png', width, height, fullPage };
}
