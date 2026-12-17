// Default product short name: the first letter or digit of each word, in capitals.
// A unit word right after a number ("12 Pcs", "500 ml") is part of the quantity and is skipped,
// so "Chicken Tikka 12 Pcs" becomes "CT1".
const QUANTITY_UNITS = new Set(['pc', 'pcs', 'piece', 'pieces', 'nos', 'no', 'kg', 'kgs', 'g', 'gm', 'gms', 'gram', 'grams',
    'ml', 'l', 'lt', 'ltr', 'litre', 'liter', 'litres', 'liters', 'plate', 'plates', 'pack', 'packs', 'inch', 'inches']);
export function defaultProductShortName(name) {
    const words = name.normalize('NFC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
    let initials = '';
    words.forEach((word, index) => {
        if (index > 0 && /^\p{N}+$/u.test(words[index - 1]) && QUANTITY_UNITS.has(word.toLowerCase()))
            return;
        initials += Array.from(word)[0];
    });
    return initials.toUpperCase();
}
//# sourceMappingURL=productShortName.js.map