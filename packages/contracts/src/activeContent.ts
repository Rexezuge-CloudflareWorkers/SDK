/**
 * Media types a browser can execute or render as a document. A wildcard family (`image/*`, `text/*`, ...) never
 * admits them, whatever the part declares or its bytes look like: a contract accepts such a type only by listing it
 * EXACTLY. One list, here, so the server adapter and the docs cannot drift.
 */
const ACTIVE_CONTENT_MEDIA_TYPES: readonly string[] = Object.freeze([
  'image/svg+xml',
  'text/html',
  'text/javascript',
  'text/ecmascript',
  'text/jscript',
  'text/livescript',
  'text/x-javascript',
  'text/x-ecmascript',
  'text/vbscript',
  'text/xml',
  'text/xsl',
  'text/xslt',
  'text/x-component',
  'text/hta',
  'application/xhtml+xml',
  'application/xml',
  'application/javascript',
  'application/ecmascript',
  'application/x-javascript',
]);

/**
 * Leading text (lower-case, after a BOM and whitespace) that marks a part as SVG, HTML or XML whatever it declares.
 */
const ACTIVE_CONTENT_SNIFF_PREFIXES: readonly string[] = Object.freeze([
  '<?xml',
  '<svg',
  '<!doctype html',
  '<html',
  '<head',
  '<body',
  '<script',
  '<iframe',
]);

/**
Whether a declared media type (lower-case, no parameters) is active content: on the list, or any `+xml` type.
*/
function isActiveContentType(mediaType: string): boolean {
  return ACTIVE_CONTENT_MEDIA_TYPES.includes(mediaType) || mediaType.endsWith('+xml');
}

/**
 * Whether the first bytes of a part read as SVG, HTML or XML: after an optional UTF-8 or UTF-16 BOM and whitespace,
 * one of {@link ACTIVE_CONTENT_SNIFF_PREFIXES}, case-insensitively.
 */
function looksLikeActiveContent(head: Uint8Array): boolean {
  let text: string;
  if (head[0] === 0xff && head[1] === 0xfe) text = new TextDecoder('utf-16le').decode(head.subarray(2));
  else if (head[0] === 0xfe && head[1] === 0xff) text = new TextDecoder('utf-16be').decode(head.subarray(2));
  else text = new TextDecoder('utf-8').decode(head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? head.subarray(3) : head);
  const start = text.replace(/^[\s\0]+/, '').toLowerCase();
  return ACTIVE_CONTENT_SNIFF_PREFIXES.some((prefix) => start.startsWith(prefix));
}

export { ACTIVE_CONTENT_MEDIA_TYPES, ACTIVE_CONTENT_SNIFF_PREFIXES, isActiveContentType, looksLikeActiveContent };
