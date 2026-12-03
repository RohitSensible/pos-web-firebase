export function sameLoginEmail(storedEmail: unknown, enteredEmail: string): boolean {
  return typeof storedEmail === "string" && storedEmail.toLowerCase() === enteredEmail.toLowerCase();
}
