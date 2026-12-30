// The real page in a real browser, with every upstream stubbed and the first-visit guide already seen.
import { launch } from '../golden/lib/browser.mjs';
import { startSite } from '../golden/lib/site.mjs';
import { installUpstream } from '../golden/lib/upstream.mjs';

export async function openPage(context, options) {
  installUpstream();
  const site = await startSite(options);
  context.after(() => site.close());
  const page = await launch();
  context.after(() => page.close());
  await page.addInitScript("localStorage.setItem('live-map-onboarded-v1','1')");
  return { site, page };
}
