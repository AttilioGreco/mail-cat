/** What the mails on screen show for a link to `address`: the webview reports
 *  the address alone, and a text that names another site is how phishing works. */
export function linkTexts(address: string): string[] {
  const frames = [...document.querySelectorAll('iframe')].map((frame) => frame.contentDocument);
  return [document, ...frames].flatMap((doc) =>
    [...(doc?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])]
      .filter((link) => link.href === address)
      .map((link) => link.textContent ?? ''),
  );
}
