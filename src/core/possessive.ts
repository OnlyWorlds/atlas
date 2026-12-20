/**
 * A name's possessive, as Atlas writes it in "See <name>'s world" and a lens's
 * name: a name ending in a lowercase s takes the apostrophe alone ("The Sikels'
 * world", "Ares' world"), every other name takes 's ("Ada's world"). Atlas
 * cannot tell a people from a person by its name, and the apostrophe alone
 * reads right for both.
 */
export function possessive(name: string): string {
  return /s$/.test(name) ? `${name}'` : `${name}'s`;
}
