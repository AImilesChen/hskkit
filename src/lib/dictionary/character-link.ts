// The withdrawn sample remains 410. Offer related live words instead of a dead link.
export function characterLink(hanzi: string) {
  const value = encodeURIComponent(hanzi);
  return hanzi === "撤" ? `/dictionary?mode=words&level=all&q=${value}` : `/character/${value}`;
}
