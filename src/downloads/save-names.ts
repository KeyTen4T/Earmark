// Names for the files "Save files to a folder" writes. Pure (test/save-names.test.ts).

const MAX = 120;
/** File systems count bytes, up to 255, and a Japanese character takes three. Leaves room for " (2)" and an ending. */
const MAX_BYTES = 240;
const bytes = (ch: string) => { const c = ch.codePointAt(0)!; return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; };
const cut = (chars: string[]) => { let n = 0; return chars.slice(0, MAX).filter((ch) => (n += bytes(ch)) <= MAX_BYTES); };

/** A name every phone, computer and SD card takes: no slashes or reserved characters, not too long. */
export function safeName(raw: string, fallback = 'Book'): string {
  const clean = cut(Array.from(raw.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()))
    .join('').replace(/^[. ]+|[. ]+$/g, '');
  return clean || fallback;
}

export const folderName = (title: string, author?: string): string => safeName(author ? `${author} - ${title}` : title);

/** The file's own name, without the folders TorBox puts before it. The ending survives a cut. */
export function fileName(path: string, fallback = 'Book'): string {
  const last = path.split('/').pop() ?? path;
  const ext = /\.[a-z0-9]{1,8}$/i.exec(last)?.[0] ?? '';
  return safeName(last.slice(0, last.length - ext.length), fallback) + ext;
}

/** The same names with " (2)", " (3)" where two are alike: a second one would replace the first. */
export function distinct(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const ext = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? '';
    const base = name.slice(0, name.length - ext.length);
    let out = name;
    for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${base} (${n})${ext}`;
    taken.add(out.toLowerCase());
    return out;
  });
}
