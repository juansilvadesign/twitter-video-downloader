export function fakeResponse({ status = 200, url = 'https://video.twimg.com/fixture', headers = {}, body = '', json } = {}) {
  const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(String(body));
  const responseHeaders = new Headers(headers);
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: responseHeaders,
    async text() { return new TextDecoder().decode(bytes); },
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    async json() { return json === undefined ? JSON.parse(new TextDecoder().decode(bytes)) : json; },
  };
}

export function routeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    const key = `${method} ${url}`;
    calls.push({ url: String(url), method, options });
    const route = routes.get(key) ?? routes.get(String(url));
    if (route === undefined) throw new Error(`Unexpected request: ${key}`);
    const value = Array.isArray(route) ? route.shift() : route;
    if (value instanceof Error) throw value;
    return typeof value === 'function' ? value({ url: String(url), method, options, calls }) : value;
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

