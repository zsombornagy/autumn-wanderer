// Shared by the image helpers: decodes images in a headless browser, so the tools need nothing beyond Playwright
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { chromium, type Page } from 'playwright';

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
export const dataUrl = (path: string) =>
  `data:${TYPES[extname(path).toLowerCase()] ?? 'image/png'};base64,${readFileSync(path).toString('base64')}`;

/** Runs f with a blank page, closing the browser afterwards */
export async function withPage<T>(f: (page: Page) => Promise<T>): Promise<T> {
  const browser = await chromium.launch();
  try {
    return await f(await browser.newPage());
  } finally {
    await browser.close();
  }
}
