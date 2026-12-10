// Citation markers the model writes, in the forms it is known to use.
const MARKER = /[ \t]*(?:\[\d+(?:\s*,\s*\d+)*\](?!\()|【\d+[^】]*】|\[Source \d+\])/g

// Fenced blocks and inline code; split() puts these at the odd indexes.
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/

/** The text without citation markers, and the space before each. Code is left as it is. */
export function stripCitationMarkers(content: string): string {
    return content.split(CODE).map((part, i) => i % 2 === 1 ? part : part.replace(MARKER, '')).join('')
}
