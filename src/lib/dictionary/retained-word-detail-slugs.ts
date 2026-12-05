/** The legacy detail routes share the validity ranges used by the Worker. */
export function retainedWordDetailSlugs(
  validity: Record<string, number[][]>,
  pairedSlugs: readonly string[],
): string[] {
  const paired = new Set(pairedSlugs);
  const details: string[] = [];
  for (const [key, ranges] of Object.entries(validity)) {
    const legacy = /^(hsk3\.word\.l[1-7])(\.v\d+):(\d+)$/.exec(key);
    if (!legacy) continue;
    const [, prefix, version, digits] = legacy;
    for (const [first, last] of ranges) {
      for (let sequence = first; sequence <= last; sequence++) {
        const slug = `${prefix}.${String(sequence).padStart(Number(digits), "0")}${version}`;
        if (!paired.has(slug)) details.push(slug);
      }
    }
  }
  return details;
}
