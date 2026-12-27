// Lets one test run src/sync/index.ts as several devices: a module imported with `?dev=name` is a copy of its own, and so
// is everything it imports, with storage in globalThis.__devices[name] instead of the phone's.
const stubs = {
  '@react-native-async-storage/async-storage': (d) => `const m = globalThis.__devices[${d}].items;
    export default { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, String(v)); }, removeItem: async (k) => { m.delete(k); },
      getAllKeys: async () => [...m.keys()], multiGet: async (ks) => ks.map((k) => [k, m.get(k) ?? null]) };`,
  'expo-secure-store': (d) => `const m = globalThis.__devices[${d}].secrets;
    export const getItemAsync = async (k) => m.get(k) ?? null, setItemAsync = async (k, v) => { m.set(k, v); }, deleteItemAsync = async (k) => { m.delete(k); };`,
  'react-native': () => `export const Platform = { OS: 'android' };`,
};
export async function resolve(spec, ctx, next) {
  const dev = /[?&]dev=(\w+)/.exec(ctx.parentURL ?? '')?.[1];
  if (!dev) return next(spec, ctx);
  if (stubs[spec]) return { url: `data:text/javascript,${encodeURIComponent(stubs[spec](JSON.stringify(dev)))}`, shortCircuit: true };
  const found = await next(spec, { ...ctx, parentURL: ctx.parentURL.replace(/\?.*$/, '') });
  return found.url.startsWith('file:') && !found.url.includes('/node_modules/') ? { ...found, url: `${found.url}?dev=${dev}` } : found;
}
