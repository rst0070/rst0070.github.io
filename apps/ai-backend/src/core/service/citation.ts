import { Citation } from '../entity/chat'
import { Section } from '../entity/content'

/** One citation per document whose sections the model received, in first-seen order. */
export class CitationLog {
    private readonly bySlug = new Map<string, Citation>()

    add(sections: Section[]): void {
        for (const { slug, title, url } of sections) {
            if (!this.bySlug.has(slug)) this.bySlug.set(slug, { slug, title, url })
        }
    }

    list(): Citation[] {
        return [...this.bySlug.values()]
    }
}
