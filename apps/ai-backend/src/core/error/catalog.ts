/**
 * A catalog lookup named something that is not there.
 *
 * - `unknown-document`: no document has this slug
 * - `unknown-section`: the document has no section with this heading
 */
export type CatalogErrorCode = 'unknown-document' | 'unknown-section'

export class CatalogError extends Error {
    override readonly name = 'CatalogError'

    constructor(readonly code: CatalogErrorCode, message: string = code) {
        super(message)
    }
}
