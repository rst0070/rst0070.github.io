// Citation markers the model writes, in the forms it is known to use.
const MARKER = /[ \t]*(?:\[\d+(?:\s*,\s*\d+)*\](?!\()|【\d+[^】]*】|\[Source \d+\])/g

/** The text without citation markers, and the space before each. */
export function stripCitationMarkers(content: string): string {
    return content.replace(MARKER, '')
}
