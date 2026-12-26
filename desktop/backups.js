// Automatic backups as plain files in one folder. The page only names a day, never a path.
const fs = require('fs/promises');
const path = require('path');

const MAX_CHARS = 200 * 1024 * 1024;

module.exports = function backups(folder) {
  const fileFor = (day) => {
    if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error('Not a day');
    return path.join(folder(), `earmark-auto-${day}.json`);
  };
  return {
    /** Written beside the file and swapped in, so an interrupted save can't leave half a backup. */
    async save(day, text) {
      const file = fileFor(day);
      if (typeof text !== 'string' || !text || text.length > MAX_CHARS) throw new Error('Not a backup');
      await fs.mkdir(folder(), { recursive: true });
      const next = `${file}.tmp`;
      const handle = await fs.open(next, 'w', 0o600);
      try { await handle.writeFile(text, 'utf8'); await handle.sync(); } finally { await handle.close(); }
      await fs.rename(next, file);
      return file;
    },
    remove: (day) => fs.rm(fileFor(day), { force: true }),
  };
};
