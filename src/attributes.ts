export const ATTR = {
    operationName: 'gen_ai.operation.name',
    providerName: 'gen_ai.provider.name',
    agentName: 'gen_ai.agent.name',
    conversationId: 'gen_ai.conversation.id',
    requestModel: 'gen_ai.request.model',
    responseModel: 'gen_ai.response.model',
    responseId: 'gen_ai.response.id',
    finishReasons: 'gen_ai.response.finish_reasons',
    inputTokens: 'gen_ai.usage.input_tokens',
    outputTokens: 'gen_ai.usage.output_tokens',
    cacheReadTokens: 'gen_ai.usage.cache_read.input_tokens',
    cacheWriteTokens: 'gen_ai.usage.cache_write.input_tokens',
    reasoningTokens: 'gen_ai.usage.reasoning.output_tokens',
    tokenModality: 'gen_ai.token.modality',
    toolName: 'gen_ai.tool.name',
    toolCallId: 'gen_ai.tool.call.id',
    toolArguments: 'gen_ai.tool.call.arguments',
    toolResult: 'gen_ai.tool.call.result',
    errorType: 'error.type',
    chatStatus: 'openloops.chat.status',
    callOrigin: 'openloops.call.origin',
    costUsd: 'openloops.usage.cost_usd',
} as const

export const OPERATION = {
    invokeAgent: 'invoke_agent',
    chat: 'chat',
    executeTool: 'execute_tool',
} as const

export const UNKNOWN_ERROR = '_OTHER'

const PROVIDER_NAMES = new Map([
    ['amazon-bedrock', 'aws.bedrock'],
    ['azure', 'azure.ai.openai'],
    ['google', 'gcp.gemini'],
    ['google-vertex', 'gcp.vertex_ai'],
    ['moonshotai', 'moonshot_ai'],
    ['xai', 'x_ai'],
])

export function toProviderName(provider: string): string {
    return PROVIDER_NAMES.get(provider) ?? provider
}
