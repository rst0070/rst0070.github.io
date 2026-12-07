import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'

export type Reply = { delayMs?: number } & ({ tool: { name: string, args: unknown } } | { text: string[] })

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A fake llama-swap: a local server speaking the OpenAI streaming format, answering from `script`. */
export class LlmStub {
    readonly requests: unknown[] = []
    /** Resolves when a connection closed before its answer was complete. */
    readonly cutOff: Promise<void>
    private markCutOff: () => void = () => {}
    private readonly server: Server

    constructor(private readonly script: (index: number) => Reply) {
        this.cutOff = new Promise<void>((resolve) => { this.markCutOff = resolve })
        this.server = createServer((request, response) => void this.handle(request, response))
    }

    async listen(): Promise<number> {
        await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
        return (this.server.address() as AddressInfo).port
    }

    close(): Promise<void> {
        this.server.closeAllConnections()
        return new Promise((resolve) => this.server.close(() => resolve()))
    }

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        response.on('close', () => { if (!response.writableFinished) this.markCutOff() })
        let body = ''
        for await (const chunk of request) body += String(chunk)
        const reply = this.script(this.requests.push(JSON.parse(body)) - 1)
        await sleep(reply.delayMs ?? 0)
        if (response.destroyed) return
        const event = (data: unknown) => response.write(`data: ${JSON.stringify(data)}\n\n`)
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        if ('tool' in reply) {
            event({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) } }] } }] })
            event({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
        } else {
            for (const content of reply.text) event({ choices: [{ delta: { content } }] })
            event({ choices: [{ delta: {}, finish_reason: 'stop' }] })
        }
        response.end('data: [DONE]\n\n')
    }
}
