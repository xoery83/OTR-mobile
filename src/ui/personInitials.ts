export function personInitials(name?: string | null): string | undefined {
  const [first, second] = name?.trim().normalize("NFC").split(/\s+/)
    .map(word => word.match(/\p{L}\p{M}*/gu) ?? [])
    .filter(letters => letters.length) ?? [];
  if (!first) return undefined;

  const initials = second ? [first[0], second[0]] : first.slice(0, 2);
  return initials.map(letter => letter.toUpperCase().match(/\p{L}\p{M}*/u)?.[0]).join("");
}
