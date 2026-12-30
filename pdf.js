// Mencari isi aktif di PDF: skrip, perintah membuka program, dan file yang ditempelkan.

import { inflate, toText } from './common.js';

const MAX_PDF = 200 * 1024 * 1024;
const MAX_OBJECTS = 50 * 1024 * 1024;

export async function readPdf(blob) {
  const found = { script: false, launch: false, attachment: false, program: false, locked: false, unreadable: false };
  if (blob.size > MAX_PDF) return { ...found, unreadable: true };
  const file = toText(await blob.arrayBuffer());

  // Data gambar dan huruf dilewati. Yang dibaca hanya susunan PDF-nya.
  const parts = [];
  let budget = MAX_OBJECTS;
  let from = 0;
  for (const match of file.matchAll(/\bstream\r?\n/g)) {
    if (match.index < from) continue;
    const head = file.slice(from, match.index);
    parts.push(head);
    const start = match.index + match[0].length;
    const close = file.indexOf('endstream', start);
    from = close < 0 ? file.length : close;

    const dictionary = plain(head.slice(-2000).split(/\bobj\b/).at(-1));
    if (!/\/Type\s*\/ObjStm\b/.test(dictionary)) continue;
    try {
      let bytes = blob.slice(start, from);
      const filters = dictionary.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/)?.[1].match(/\w+/g) ?? [];
      if (filters.length > 1 || (filters.length === 1 && !/^(?:FlateDecode|Fl)$/.test(filters[0]))) throw new RangeError('filter lain');
      if (filters.length) {
        // Beberapa PDF punya sisa byte di belakang data, jadi panjang aslinya dipakai kalau tercantum.
        const length = Number(dictionary.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/)?.[1]);
        if (length > 0 && length <= bytes.size) bytes = bytes.slice(0, length);
        bytes = await inflate(bytes, { format: 'deflate', max: budget });
        budget -= bytes.length;
        parts.push(toText(bytes));
      } else {
        parts.push(toText(await bytes.arrayBuffer()));
      }
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
      found.unreadable = true;
    }
  }
  parts.push(file.slice(from));

  const text = plain(parts.join('\n'));
  found.script = /\/(?:JavaScript|JS)\b/.test(text);
  found.launch = /\/S\s*\/Launch\b/.test(text);
  found.attachment = /\/EmbeddedFiles?\b/.test(text);
  found.program = found.attachment
    && /\/U?F\s*\([^)]*\.\0?(?:e\0?x\0?e|s\0?c\0?r|b\0?a\0?t|c\0?m\0?d|v\0?b\0?s|j\0?s|h\0?t\0?a|l\0?n\0?k|p\0?s\0?1|m\0?s\0?i|j\0?a\0?r|a\0?p\0?k)\)/i.test(text);
  found.locked = /\/Encrypt\s+(?:\d+\s+\d+\s+R|<<)/.test(text);
  return found;
}

/** Nama di PDF boleh disamarkan, misalnya "/J#61vaScript". */
const plain = (text) => text.replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
