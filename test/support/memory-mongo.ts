import { MongoRepository, ObjectId } from 'nanosaas/db'
import { vi } from 'vitest'

type Document = Record<string, unknown>

interface Query {
    where?: Document
    set?: Document
    payload?: Document | Document[]
    scope?: { userId?: string }
}

type AsyncFake = (query: Query) => Promise<unknown>

export class MemoryMongo {
    private readonly collections = new Map<string, Document[]>()

    install(): void {
        const documents = (repository: unknown): Document[] => {
            const { collection } = repository as { collection: string }
            const existing = this.collections.get(collection) ?? []
            this.collections.set(collection, existing)
            return existing
        }
        const find = (repository: unknown, { where = {}, scope }: Query): Document[] =>
            documents(repository).filter(
                (document) =>
                    matches(document, where) &&
                    (!scope?.userId || comparable(document.ownerId) === scope.userId),
            )
        const create = (repository: unknown, payload: Document, scope: Query['scope']) => {
            const document = {
                _id: new ObjectId(),
                ...defined(payload),
                ...(scope?.userId && { ownerId: new ObjectId(scope.userId) }),
                createdAt: new Date(),
            }
            documents(repository).push(document)
            return document
        }
        const patch = (repository: unknown, query: Query) => {
            const [found] = find(repository, query)
            return found ? Object.assign(found, defined(query.set ?? {})) : null
        }
        const fakes: Record<string, (this: unknown, query: Query) => unknown> = {
            findOne(query) {
                return find(this, query)[0] ?? null
            },
            findAll(query) {
                return find(this, query)
            },
            findManyPaginated(query) {
                return { items: find(this, query), hasMore: false }
            },
            createOne(query) {
                return create(this, query.payload as Document, query.scope)
            },
            createMany(query) {
                return (query.payload as Document[]).map(
                    (item) => create(this, item, query.scope)._id,
                )
            },
            patchOne(query) {
                return patch(this, query)
            },
        }

        const prototype = MongoRepository.prototype as unknown as Record<string, AsyncFake>

        for (const [name, fake] of Object.entries(fakes)) {
            vi.spyOn(prototype, name).mockImplementation(function (this: unknown, query: Query) {
                return Promise.resolve(fake.call(this, query))
            })
        }
    }
}

function matches(document: Document, where: Document): boolean {
    return Object.entries(where).every(
        ([key, value]) => value === undefined || comparable(document[key]) === comparable(value),
    )
}

function comparable(value: unknown): unknown {
    return value instanceof ObjectId ? value.toHexString() : value
}

function defined(document: Document): Document {
    return Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined))
}
