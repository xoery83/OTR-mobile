const key = (value: string) => value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

export function searchClaimPeople<T extends { displayName: string }>(people: readonly T[], query: string): T[] {
  const term = key(query);
  return people.filter(person => key(person.displayName).includes(term));
}

export function suggestClaimPeople<T extends { displayName: string }>(people: readonly T[], accountName?: string): T[] {
  const name = key(accountName ?? "");
  return name ? people.filter(person => key(person.displayName) === name) : [];
}
