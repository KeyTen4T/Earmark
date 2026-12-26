// API keys on the desktop: one small file, encrypted with the system keyring where there is one.
// "Couldn't read" is not "empty": a file or key that can't be read is an error, never a missing key, and a damaged file
// is set aside rather than written over.
const fs = require('node:fs');

function createSecrets({ file, safeStorage }) {
  const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  /** What is stored; `damaged` when the file is there but makes no sense. Any other failure to read it throws. */
  function load() {
    let text;
    try { text = fs.readFileSync(file(), 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return { all: {}, damaged: false };
      throw e;
    }
    try {
      const all = JSON.parse(text);
      if (isRecord(all)) return { all, damaged: false };
    } catch { /* damaged, below */ }
    return { all: {}, damaged: true };
  }

  /** Written beside the file and put in its place in one step, so being cut off leaves the old file whole. */
  function save({ all, damaged }) {
    const target = file(), next = `${target}.new`;
    try {
      fs.rmSync(next, { force: true });
      const fd = fs.openSync(next, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(all)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      if (damaged) fs.copyFileSync(target, `${target}.damaged`);
      fs.renameSync(next, target);
    } catch (e) {
      try { fs.rmSync(next, { force: true }); } catch { /* removed before the next save */ }
      throw e;
    }
  }

  return {
    get(key) {
      const { all, damaged } = load();
      if (damaged) throw new Error('The saved keys can’t be read');
      const v = all[key];
      if (!v) return null;
      return v.enc ? safeStorage.decryptString(Buffer.from(v.data, 'base64')) : v.data;
    },
    set(key, value) {
      const enc = safeStorage.isEncryptionAvailable();
      const data = enc ? safeStorage.encryptString(String(value)).toString('base64') : String(value);
      const { all, damaged } = load();
      save({ all: { ...all, [key]: { enc, data } }, damaged });
    },
    delete(key) {
      const { all, damaged } = load();
      if (!damaged && !(key in all)) return;
      delete all[key];
      save({ all, damaged });
    },
  };
}

module.exports = { createSecrets };
