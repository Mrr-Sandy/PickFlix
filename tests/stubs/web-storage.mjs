/* localStorage / sessionStorage, enough of them for the modules under
   test. A real Storage also exposes its entries as own enumerable
   properties -- js/api.js walks Object.keys(sessionStorage) to clear
   its cache -- so this is a proxy rather than a plain object. */

export function createWebStorage() {
  const map = new Map();
  const api = {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => void map.set(String(key), String(value)),
    removeItem: (key) => void map.delete(String(key)),
    clear: () => map.clear(),
  };

  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === "string" && map.has(prop) && !(prop in api)) return map.get(prop);
        return Reflect.get(api, prop, api);
      },
      set(_target, prop, value) {
        map.set(String(prop), String(value));
        return true;
      },
      has(_target, prop) {
        return prop in api || map.has(String(prop));
      },
      deleteProperty(_target, prop) {
        map.delete(String(prop));
        return true;
      },
      ownKeys: () => [...map.keys()],
      getOwnPropertyDescriptor(_target, prop) {
        if (typeof prop === "string" && map.has(prop)) {
          return { value: map.get(prop), writable: true, enumerable: true, configurable: true };
        }
        return undefined;
      },
    }
  );
}

export function installWebStorage() {
  globalThis.localStorage = createWebStorage();
  globalThis.sessionStorage = createWebStorage();
}
