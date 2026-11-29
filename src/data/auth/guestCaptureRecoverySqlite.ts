const superJournalMagic = [0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7];

type SnapshotFiles = {
  listSource(): string[];
  sourceFingerprint(name: string): string;
  copy(name: string): Promise<void>;
  copyFingerprint(name: string): string;
  readCopiedJournalTail(name: string): Uint8Array;
};

// Call while the original publication marker and Guest write freeze are held.
// The OS copies files; SQLite never opens the original path. SHM is a derived
// WAL index and is rebuilt on the private copy.
export async function copyFrozenGuestSqlite(name: string, files: SnapshotFiles) {
  const journal = name + "-journal";
  const possible = [name, name + "-wal", journal];
  const roster = () => {
    const names = files.listSource();
    if (!names.includes(name)) throw Error("GUEST_CAPTURE_SOURCE_DATABASE_MISSING");
    return possible.filter(file => names.includes(file));
  };
  const originals = roster().map(file => ({ file, fingerprint: files.sourceFingerprint(file) }));
  for (const { file, fingerprint } of originals) {
    await files.copy(file);
    if (files.copyFingerprint(file) !== fingerprint)
      throw Error("GUEST_CAPTURE_SOURCE_SQLITE_CHANGED");
  }
  if (roster().join() !== originals.map(({ file }) => file).join() ||
      originals.some(({ file, fingerprint }) => files.sourceFingerprint(file) !== fingerprint))
    throw Error("GUEST_CAPTURE_SOURCE_SQLITE_CHANGED");
  // A multi-database rollback journal can refer to a super-journal outside
  // the copy. Guest uses one database; never let SQLite follow that reference.
  if (originals.some(({ file }) => file === journal)) {
    const tail = files.readCopiedJournalTail(journal);
    if (superJournalMagic.every((byte, index) => tail[index] === byte))
      throw Error("GUEST_CAPTURE_SOURCE_SQLITE_SUPER_JOURNAL");
  }
}
