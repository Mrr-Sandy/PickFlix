/* Redirects the two browser-only imports to the stubs above.

   js/config.js is gitignored, and js/firebase-service.js pulls the
   Firebase SDK from https: URLs that only a browser resolves. Both are
   irrelevant to the logic under test, so the resolve hook swaps them
   out. The cache-busting query string on the firebase-service import
   means the specifier is matched rather than compared. */

const STUBS = {
  "config.js": new URL("./stubs/config.mjs", import.meta.url).href,
  "firebase-service.js": new URL("./stubs/firebase-service.mjs", import.meta.url).href,
};

export function resolve(specifier, context, next) {
  for (const [name, url] of Object.entries(STUBS)) {
    if (specifier.startsWith("./") && specifier.split("?")[0].endsWith(name)) {
      return { url, format: "module", shortCircuit: true };
    }
  }
  return next(specifier, context);
}
