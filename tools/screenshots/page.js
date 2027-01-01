// Helpers that run inside the page, for the steps in shots.mjs.
window.shot = {
  /** Polls until `find` returns something truthy, and returns it. */
  async until(find, what) {
    for (let i = 0; i < 200; i++) {
      const found = find();
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`timed out waiting for ${what}`);
  },
  $: (selector) => window.shot.until(() => document.querySelector(selector), selector),
  button: (label) =>
    window.shot.until(
      () => [...document.querySelectorAll('button')].find((b) => (b.ariaLabel ?? b.textContent.trim()).startsWith(label)),
      `the button "${label}"`,
    ),
  /** Opens the list row that contains `text`; rows select on mousedown. */
  async open(text) {
    const row = await this.until(
      () => [...document.querySelectorAll('[data-row]')].find((r) => r.textContent.includes(text)),
      `the row "${text}"`,
    );
    for (const type of ['mousedown', 'mouseup', 'click']) {
      row.firstElementChild.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    }
  },
  /** The mail body is in a frame of its own: waits for it to hold `text`. */
  body: (text) =>
    window.shot.until(
      () => [...document.querySelectorAll('iframe')].some((f) => f.contentDocument?.body?.textContent.includes(text)),
      `a mail saying "${text}"`,
    ),
};
