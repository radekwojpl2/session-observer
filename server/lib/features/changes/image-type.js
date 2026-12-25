// The image types every browser shows, known by how the content starts: the name of a file can say anything. SVG is not
// one of them: it is text, so it has a diff.
'use strict';

/** @type {(content: Buffer, bytes: string, at?: number) => boolean} */
const startsWith = (content, bytes, at = 0) => content.subarray(at, at + bytes.length).equals(Buffer.from(bytes, 'latin1'));
/** @type {[type: string, isType: (content: Buffer) => boolean][]} */
const IMAGE_TYPES = [
  ['image/png', content => startsWith(content, '\x89PNG\r\n\x1a\n')],
  ['image/jpeg', content => startsWith(content, '\xff\xd8\xff')],
  ['image/gif', content => startsWith(content, 'GIF87a') || startsWith(content, 'GIF89a')],
  ['image/webp', content => startsWith(content, 'RIFF') && startsWith(content, 'WEBP', 8)],
  ['image/avif', content => startsWith(content, 'ftypavif', 4) || startsWith(content, 'ftypavis', 4)],
  ['image/bmp', content => startsWith(content, 'BM') && content.length > 26 && content.readUInt32LE(6) === 0],
  ['image/x-icon', content => startsWith(content, '\0\0\x01\0') && content.length > 22],
];

// the type of an image, or null: not an image
/** @type {(content: Buffer) => string | null} */
const imageTypeOf = content => IMAGE_TYPES.find(([, isType]) => isType(content))?.[0] ?? null;

module.exports = { imageTypeOf };
