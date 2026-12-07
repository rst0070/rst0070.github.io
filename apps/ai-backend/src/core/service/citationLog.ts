import { Citation } from '../entity/chat'
import { Section } from '../entity/content'

export class CitationLog {
    private readonly bySlug = new Map<string, Citation>()

    add(sections: Section[]): void {
        for (const { slug, title, url } of sections) this.bySlug.set(slug, this.bySlug.get(slug) ?? { slug, title, url })
    }

    list(): Citation[] {
        return [...this.bySlug.values()]
    }
}
