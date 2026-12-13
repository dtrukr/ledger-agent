import type { LanguageModel } from 'ai'

// The model objects the providers return (not a model id string).
export type ProviderModel = Exclude<LanguageModel, string>

export type FailoverCandidate = {
    model: ProviderModel
    modelId: string
    providerName: string
}

export type FailoverEvent = { from: string; to: string; error: unknown }

function errorStatus(error: unknown): number | undefined {
    const status = (error as { statusCode?: unknown } | null)?.statusCode
    return typeof status === 'number' ? status : undefined
}

function isAbort(error: unknown) {
    return error instanceof Error && (error.name === 'AbortError' || error.name === 'ResponseAborted')
}

// A request the next provider could answer: no credit, bad or expired key,
// rate limit, provider outage, or no response at all. A 400 (our request is
// wrong) is not retried: the next provider would refuse it too.
export function isFailoverError(error: unknown) {
    if (isAbort(error)) return false
    const status = errorStatus(error)
    if (status === undefined) return true
    return status === 401 || status === 402 || status === 403 || status === 404 || status === 408 || status === 429 || status >= 500
}

export function describeFailoverError(error: unknown) {
    const status = errorStatus(error)
    const message = error instanceof Error ? error.message : String(error)
    return `${status ? `HTTP ${status}: ` : ''}${message}`.slice(0, 300)
}

// One model that tries each provider in turn. It switches only before the
// answer starts, so the person never sees half an answer from one model and
// the rest from another. `servedBy()` names the provider that answered.
export function createFailoverModel(candidates: FailoverCandidate[], onFailover?: (event: FailoverEvent) => void) {
    if (candidates.length === 0) throw new Error('No AI provider configured for the assistant')
    const [first] = candidates
    let served: FailoverCandidate = first
    // Once a provider has refused, later steps of the same answer start with
    // the one that worked, instead of asking the refusing one again.
    let start = 0

    async function attempt<T>(call: (model: ProviderModel) => PromiseLike<T>): Promise<T> {
        let lastError: unknown
        for (let index = start; index < candidates.length; index += 1) {
            const candidate = candidates[index]
            try {
                const result = await call(candidate.model)
                served = candidate
                start = index
                return result
            } catch (error) {
                lastError = error
                const next = candidates[index + 1]
                if (!next || !isFailoverError(error)) throw error
                onFailover?.({ from: candidate.providerName, to: next.providerName, error })
            }
        }
        throw lastError
    }

    const model = {
        specificationVersion: first.model.specificationVersion,
        provider: `failover(${candidates.map((candidate) => candidate.providerName).join(',')})`,
        modelId: first.modelId,
        supportedUrls: first.model.supportedUrls,
        doGenerate: (options: unknown) =>
            attempt<unknown>((candidate) => (candidate.doGenerate as (o: unknown) => PromiseLike<unknown>).call(candidate, options)),
        doStream: (options: unknown) =>
            attempt<unknown>((candidate) => (candidate.doStream as (o: unknown) => PromiseLike<unknown>).call(candidate, options)),
    } as unknown as ProviderModel

    return { model, servedBy: () => ({ providerName: served.providerName, modelId: served.modelId }) }
}
