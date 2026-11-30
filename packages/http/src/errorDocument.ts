/**
 * Non-JSON error bodies for `errors.shapes`.
 *
 * A DAV plane answers a guard rejection with `DAV:error` XML, not the JSON envelope. A shape returns an
 * {@link errorDocument} from `toBody` to say so. The media type is restricted to an allow-list of inert
 * types (never `text/html`, `image/svg+xml` or anything a browser would execute), and everything that
 * is not the body stays the kit's: status, `Allow`, `Retry-After`, the security headers (`nosniff`) and redaction.
 */

/**
 * The media types a shape may answer with. All are inert in a browser: none renders HTML or runs script.
 */
const ERROR_DOCUMENT_TYPES = ['application/xml', 'text/xml', 'application/problem+json', 'application/problem+xml', 'text/plain'] as const;

type ErrorDocumentType = (typeof ERROR_DOCUMENT_TYPES)[number];

/**
 * A non-JSON error body, built only through {@link errorDocument}.
 */
class ErrorDocument {
  readonly body: string;
  readonly contentType: ErrorDocumentType;
  constructor(body: string, contentType: ErrorDocumentType) {
    this.body = body;
    this.contentType = contentType;
  }
}

/**
 * Wrap a string body and its media type for a shape's `toBody`. Throws on a body that is not a string or a
 * media type outside {@link ERROR_DOCUMENT_TYPES}; the error boundary then falls back to the default JSON
 * envelope, so a broken dialect never becomes a second failure. A `; charset=utf-8` is always appended.
 *
 * **Escape every value you interpolate** into an XML body with {@link escapeXml}.
 */
function errorDocument(body: string, contentType: ErrorDocumentType): ErrorDocument {
  if (typeof body !== 'string') throw new TypeError('errorDocument: body must be a string.');
  if (!ERROR_DOCUMENT_TYPES.includes(contentType)) {
    throw new TypeError(`errorDocument: contentType must be one of ${ERROR_DOCUMENT_TYPES.join(', ')}.`);
  }
  return new ErrorDocument(body, contentType);
}

const XML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/**
 * True for a code point XML 1.0 allows in a document.
 */
function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7_ff) ||
    (code >= 0xe0_00 && code <= 0xff_fd) ||
    code >= 0x1_00_00
  );
}

/**
 * Escape a value for an XML text node or attribute: `& < > " '` become entities, and a character XML 1.0 cannot
 * carry at all (control characters, lone surrogates, U+FFFE/U+FFFF) is dropped, so the result is always
 * well-formed. Use it on every interpolated value, including the kit-provided `message`.
 */
function escapeXml(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (!isXmlChar(code)) continue;
    out += XML_ESCAPES[char] ?? char;
  }
  return out;
}

export { ERROR_DOCUMENT_TYPES, ErrorDocument, errorDocument, escapeXml };
export type { ErrorDocumentType };
