const referenceKeyPattern = /^(image|video|audio|file|video-reference|audio-reference):.+$/;

/** Find media keys without interpreting prompt text or URLs as references. */
export function collectMediaStorageKeys(value: unknown): Set<string> {
    const keys = new Set<string>();
    const seen = new WeakSet<object>();
    const visit = (item: unknown) => {
        if (!item || typeof item !== "object" || seen.has(item)) return;
        seen.add(item);
        if ("storageKey" in item && typeof item.storageKey === "string" && item.storageKey.includes(":")) keys.add(item.storageKey);
        if ("references" in item && Array.isArray(item.references)) {
            for (const reference of item.references) {
                if (typeof reference === "string" && referenceKeyPattern.test(reference)) keys.add(reference);
            }
        }
        for (const child of Object.values(item)) visit(child);
    };
    visit(value);
    return keys;
}
