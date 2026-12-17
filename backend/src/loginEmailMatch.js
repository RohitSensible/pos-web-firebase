export function sameLoginEmail(storedEmail, enteredEmail) {
    return typeof storedEmail === "string" && storedEmail.toLowerCase() === enteredEmail.toLowerCase();
}
//# sourceMappingURL=loginEmailMatch.js.map