/**
 * The dev-server proxy entry of `defineWebViteConfig`: the option shape, and its compilation to Vite's.
 */

/**
 * One dev-server proxy entry, as Vite's `server.proxy` accepts it.
 */
export interface ProxyEntry {
  readonly target: string;
  readonly changeOrigin?: boolean;
  readonly bypass?: (request: { headers: Record<string, string | string[] | undefined> }) => string | undefined;
  /**
   * Proxy WebSocket upgrades on this path.
   *
   * Vite's `server.proxy` needs `ws: true` for an entry that carries a
   * WebSocket, and the entry has no other way to say so: without it the
   * handshake is proxied as an ordinary request and the socket never opens.
   * A consumer with a live-update or realtime endpoint therefore could not
   * express its dev proxy through this table at all.
   */
  readonly ws?: boolean;
  /**
   * Headers added to every request this entry proxies (Vite's / http-proxy's `headers`).
   *
   * Names and values must be free of control characters (checked when the config is built). `Origin` and `Referer`
   * belong to {@link ProxyEntry.origin}, which rewrites them consistently; naming either here is refused.
   */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Present the proxied worker's origin to the worker: rewrite `Origin` to the target's origin and `Referer` to the
   * same origin with its path kept.
   *
   * The worker's origin guard compares the request's `Origin` with its own, and the dev server's
   * (`http://localhost:5173`) is not it, so every `/user` mutation is rejected locally. This is the one sanctioned
   * way to pass it. **Development only** (a build has no proxy), and refused unless the target is a loopback host
   * (`localhost`, `127.0.0.1`, `[::1]`): a dev proxy that forges the Origin of a deployed worker would walk straight
   * past that worker's CSRF guard.
   */
  readonly origin?: boolean;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const FORBIDDEN_WITH_ORIGIN = new Set(['origin', 'referer']);
// eslint-disable-next-line no-control-regex -- the point is to refuse control characters in a header name or value
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

interface ProxyRequestLike {
  getHeader(name: string): unknown;
  setHeader(name: string, value: string): void;
}

interface ProxyLike {
  on(event: 'proxyReq', listener: (proxyReq: ProxyRequestLike) => void): unknown;
}

/**
 * The entry as Vite takes it: `headers` validated, and `origin` compiled into a `proxyReq` hook. The hook runs on the
 * request to the worker, after Vite's own handling, so nothing the browser sent can reintroduce its own Origin.
 */
function toViteProxyEntry(prefix: string, entry: ProxyEntry): Record<string, unknown> {
  const { origin, headers, ...rest } = entry;
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (CONTROL_CHARACTERS.test(name) || CONTROL_CHARACTERS.test(value)) {
      throw new Error(`proxy ${prefix}: header ${JSON.stringify(name)} contains a control character.`);
    }
    if (origin === true && FORBIDDEN_WITH_ORIGIN.has(name.toLowerCase())) {
      throw new Error(`proxy ${prefix}: set the ${name} header through \`origin: true\`, not \`headers\`.`);
    }
  }
  if (origin !== true) return { ...rest, ...(headers !== undefined && { headers: { ...headers } }) };

  const target = new URL(entry.target);
  if (!LOOPBACK_HOSTS.has(target.hostname)) {
    throw new Error(
      `proxy ${prefix}: \`origin: true\` is refused for ${target.host}; it only rewrites Origin towards a loopback worker (localhost, 127.0.0.1, [::1]).`,
    );
  }
  return {
    ...rest,
    ...(headers !== undefined && { headers: { ...headers } }),
    configure(proxy: ProxyLike): void {
      proxy.on('proxyReq', (proxyReq) => {
        proxyReq.setHeader('Origin', target.origin);
        const referer = proxyReq.getHeader('referer');
        if (typeof referer === 'string') {
          try {
            const from = new URL(referer);
            proxyReq.setHeader('Referer', `${target.origin}${from.pathname}${from.search}`);
          } catch {
            proxyReq.setHeader('Referer', `${target.origin}/`);
          }
        }
      });
    },
  };
}

export { toViteProxyEntry };
