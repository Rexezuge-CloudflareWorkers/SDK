/**
 * The OpenAPI documentation of a multipart body: its text fields plus one binary property per file, each with the
 * accepted media types and the size ceilings in its description. Documentation only: chanfana validates JSON bodies,
 * and `multipart.ts` validates these.
 */
import * as z from 'zod';
import { isFilePattern, patternPrefix } from '@rexezuge/contracts';
import type { JsonOrMultipartBody, MultipartBody, MultipartFileSpec } from '@rexezuge/contracts';

function fileProperties(files: Readonly<Record<string, MultipartFileSpec>>): Record<string, z.ZodType> {
  return Object.fromEntries(
    Object.entries(files).map(([name, spec]) => {
      const limits = isFilePattern(spec)
        ? `up to ${spec.maxCount} files named ${patternPrefix(spec.pattern)}[0] to ${patternPrefix(spec.pattern)}[${spec.maxCount - 1}], each up to ${spec.maxBytes} bytes and ${spec.maxTotalBytes ?? spec.maxBytes * spec.maxCount} bytes together`
        : `up to ${spec.maxBytes} bytes`;
      const part = z
        .string()
        .meta({ type: 'string', format: 'binary' })
        .describe(`${spec.optional === true ? 'Optional file' : 'File'}, ${limits}: ${spec.mediaTypes.join(', ')}`);
      return [isFilePattern(spec) ? `${patternPrefix(spec.pattern)}[n]` : name, spec.optional === true ? part.optional() : part];
    }),
  );
}

/**
The schema of a `multipart` body: its text fields plus the file properties.
*/
function multipartDocSchema(body: MultipartBody): z.ZodType {
  return (body.fields ?? z.object({})).extend(fileProperties(body.files));
}

/**
The multipart form of a `json-or-multipart` body: the JSON document in its `jsonField` part, plus the files.
*/
function jsonOrMultipartDocSchema(body: JsonOrMultipartBody): z.ZodType {
  const json = z.string().describe(`The JSON document of the application/json form, as text`);
  return z.object({ [body.multipart.jsonField]: json, ...fileProperties(body.multipart.files) });
}

export { jsonOrMultipartDocSchema, multipartDocSchema };
