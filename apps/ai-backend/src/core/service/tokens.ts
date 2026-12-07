/**
 * Rough token count without a tokenizer: about four ASCII characters per
 * token, and about one token per other character (Hangul, CJK, symbols).
 */
export function estimateTokens(text: string): number {
    let tokens = 0
    for (const char of text) tokens += tokenWeight(char)
    return Math.ceil(tokens)
}

function tokenWeight(char: string): number {
    return char.codePointAt(0)! < 0x80 ? 0.25 : 1
}
