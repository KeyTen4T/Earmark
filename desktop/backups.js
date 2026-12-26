// Automatic backups as plain files in one folder. The page only names a day, never a path.
const fs = require('fs/promises');
const path = require('path');

const MAX_CHARS = 200 * 1024 * 1024;

/**
 * The documents folder, or an error when what is written there would not last: inside a Flatpak a home folder without
 * one is temporary, and a backup saved to it would be gone at the next start.
 */
function documentsFolder({ documents, home, flatpak, exists }) {
  if (flatpak && (path.resolve(documents) === path.resolve(home) || !exists(documents))) {
    throw new Error('There is no Documents folder to save backups in. Make one, run xdg-user-dirs-update, and start Earmark again.');
  }
  return documents;
}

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
    remove: async (day) => fs.rm(fileFor(day), { force: true }),
  };
};
module.exports.documentsFolder = documentsFolder;
